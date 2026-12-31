import { getSettingValue, invalidateSettingsCache } from './db';
import type { AuthUser, Env, UserRole, UserRow } from './types';

const COOKIE_NAME = 'dropsignal_session';
const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 90; // 90 days
const USERNAME_RE = /^[a-zA-Z0-9._-]+$/;
const RESERVED_USERNAMES = new Set(['__global__', 'system']);

function hexToBytes(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

export function timingSafeEqualString(a: string, b: string): boolean {
  const enc = new TextEncoder();
  return timingSafeEqual(enc.encode(a), enc.encode(b));
}

export function validateUsername(raw: string): { ok: true; username: string } | { ok: false; error: string } {
  const username = (raw || '').trim();
  if (username.length < 3 || username.length > 32) {
    return { ok: false, error: 'Username must be 3 to 32 characters' };
  }
  if (!USERNAME_RE.test(username)) {
    return { ok: false, error: 'Username may only contain letters, numbers, dots, underscores, or hyphens' };
  }
  if (RESERVED_USERNAMES.has(username.toLowerCase())) {
    return { ok: false, error: 'That username is reserved' };
  }
  return { ok: true, username };
}

export async function hashPassword(password: string): Promise<string> {
  const saltBytes = crypto.getRandomValues(new Uint8Array(16));
  const salt = bytesToHex(saltBytes);
  const iterations = 100000;
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const derivedBits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: enc.encode(salt), iterations, hash: 'SHA-256' },
    keyMaterial,
    256,
  );
  return `pbkdf2$${iterations}$${salt}$${bytesToHex(new Uint8Array(derivedBits))}`;
}

export async function verifyPassword(password: string, storedHash: string | undefined): Promise<boolean> {
  if (!storedHash || !storedHash.trim()) {
    return false;
  }
  const parts = storedHash.trim().split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2') return false;
  const iterations = Number(parts[1]);
  const salt = parts[2];
  const expectedHex = parts[3];
  if (!Number.isFinite(iterations) || iterations < 10000 || !salt || !expectedHex) return false;

  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const derivedBits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: enc.encode(salt),
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    256,
  );
  const actualBytes = new Uint8Array(derivedBits);
  const expectedBytes = hexToBytes(expectedHex);
  return timingSafeEqual(actualBytes, expectedBytes);
}

export async function verifyUserPassword(
  password: string,
  user: Pick<UserRow, 'id' | 'password_hash'>,
  env: Env,
): Promise<{ ok: boolean; usedEnvFallback: boolean }> {
  if (user.password_hash && user.password_hash.trim()) {
    const ok = await verifyPassword(password, user.password_hash);
    return { ok, usedEnvFallback: false };
  }
  if (user.id === 'admin' && env.APP_PASSWORD_HASH && env.APP_PASSWORD_HASH.trim()) {
    const ok = await verifyPassword(password, env.APP_PASSWORD_HASH.trim());
    return { ok, usedEnvFallback: ok };
  }
  return { ok: false, usedEnvFallback: false };
}

async function signPayload(payload: string, secret: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(payload));
  return bytesToHex(new Uint8Array(sig));
}

async function resolveSessionSecret(env: Env): Promise<string> {
  if (env.SESSION_SECRET && env.SESSION_SECRET.trim()) return env.SESSION_SECRET.trim();
  const cached = await getSettingValue(env.DB, 'session_secret');
  if (cached) return cached;
  const generated = bytesToHex(crypto.getRandomValues(new Uint8Array(32)));
  await env.DB.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('session_secret', ?)")
    .bind(generated)
    .run();
  invalidateSettingsCache(env.DB);
  const saved = await getSettingValue(env.DB, 'session_secret');
  return saved || generated;
}

export async function hasAnyUsers(db: D1Database): Promise<boolean> {
  const row = await db.prepare('SELECT 1 AS ok FROM users LIMIT 1').first<{ ok: number }>();
  return Boolean(row?.ok);
}

export async function createSessionCookie(
  env: Env,
  user: { id: string; role: UserRole },
  isSecure: boolean,
): Promise<string> {
  const secret = await resolveSessionSecret(env);
  const exp = Math.floor(Date.now() / 1000) + SESSION_MAX_AGE_SECONDS;
  const nonce = bytesToHex(crypto.getRandomValues(new Uint8Array(12)));
  const payload = `v4.${user.id}.${user.role}.${exp}.${nonce}`;
  const sig = await signPayload(payload, secret);
  const value = `${payload}.${sig}`;
  const attrs = [
    `${COOKIE_NAME}=${value}`,
    'Path=/',
    `Max-Age=${SESSION_MAX_AGE_SECONDS}`,
    'HttpOnly',
    'SameSite=Lax',
  ];
  if (isSecure) attrs.push('Secure');
  return attrs.join('; ');
}

export function clearSessionCookie(isSecure: boolean): string {
  const attrs = [`${COOKIE_NAME}=`, 'Path=/', 'Max-Age=0', 'HttpOnly', 'SameSite=Lax'];
  if (isSecure) attrs.push('Secure');
  return attrs.join('; ');
}

function readCookie(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key === name) return part.slice(idx + 1).trim();
  }
  return null;
}

export async function parseSessionToken(
  raw: string,
  env: Env,
): Promise<{ userId: string; role: UserRole } | null> {
  if (!raw) return null;
  const parts = raw.split('.');
  // Reject legacy v3 tokens cleanly; require v4.<userId>.<role>.<exp>.<nonce>.<sig>
  if (parts.length !== 6 || parts[0] !== 'v4') return null;
  const userId = parts[1];
  const role = parts[2];
  const exp = Number(parts[3]);
  const nonce = parts[4];
  const sig = parts[5];
  if (!userId || (role !== 'admin' && role !== 'user') || !nonce || !sig) return null;
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) return null;

  const payload = `v4.${userId}.${role}.${parts[3]}.${nonce}`;
  const secret = await resolveSessionSecret(env);
  const expected = await signPayload(payload, secret);
  if (!timingSafeEqualString(sig, expected)) return null;
  return { userId, role };
}

export async function getSessionUser(request: Request, env: Env): Promise<AuthUser | null> {
  const raw = readCookie(request.headers.get('Cookie'), COOKIE_NAME);
  if (!raw) return null;
  const parsed = await parseSessionToken(raw, env);
  if (!parsed) return null;
  const row = await env.DB.prepare('SELECT id, username, display_name, role FROM users WHERE id = ?')
    .bind(parsed.userId)
    .first<Pick<UserRow, 'id' | 'username' | 'display_name' | 'role'>>();
  if (!row) return null;
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    role: row.role,
  };
}

export async function isAuthenticated(request: Request, env: Env): Promise<boolean> {
  return Boolean(await getSessionUser(request, env));
}
