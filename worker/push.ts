import { getRawSettingsMap, invalidateSettingsCache } from './db';
import type { Env } from './types';

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(str: string): Uint8Array {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (str.length % 4)) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function strToBase64Url(str: string): string {
  return bytesToBase64Url(new TextEncoder().encode(str));
}

/**
 * Ensure VAPID keys exist in D1 settings (auto-generated on first use — zero CLI setup!).
 */
export async function ensureVapidKeys(
  db: D1Database,
): Promise<{ publicKey: string; privateKeyJwk: JsonWebKey }> {
  const map = await getRawSettingsMap(db);

  const existingPub = map.get('vapid_public_key');
  const existingPriv = map.get('vapid_private_key_jwk');
  if (existingPub && existingPriv) {
    return { publicKey: existingPub, privateKeyJwk: JSON.parse(existingPriv) as JsonWebKey };
  }

  const keyPair = (await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair;

  const rawPub = new Uint8Array((await crypto.subtle.exportKey('raw', keyPair.publicKey)) as ArrayBuffer);
  const privJwk = (await crypto.subtle.exportKey('jwk', keyPair.privateKey)) as JsonWebKey;
  const publicKey = bytesToBase64Url(rawPub);

  await db.batch([
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('vapid_public_key', ?)").bind(publicKey),
    db
      .prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('vapid_private_key_jwk', ?)")
      .bind(JSON.stringify(privJwk)),
  ]);
  invalidateSettingsCache(db);

  return { publicKey, privateKeyJwk: privJwk };
}

async function createVapidAuthHeader(
  endpoint: string,
  subject: string,
  publicKey: string,
  privateKeyJwk: JsonWebKey,
): Promise<string> {
  const origin = new URL(endpoint).origin;
  const header = strToBase64Url(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const exp = Math.floor(Date.now() / 1000) + 12 * 60 * 60;
  const payload = strToBase64Url(JSON.stringify({ aud: origin, exp, sub: subject }));
  const unsigned = `${header}.${payload}`;

  const key = await crypto.subtle.importKey(
    'jwk',
    privateKeyJwk,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );

  const sigBuf = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    key,
    new TextEncoder().encode(unsigned),
  );
  const sig = bytesToBase64Url(new Uint8Array(sigBuf));
  return `vapid t=${unsigned}.${sig}, k=${publicKey}`;
}

/**
 * Send a Web Push tickle notification to all registered Android / desktop browsers.
 * The service worker wakes up, fetches /api/push/latest, and shows the rich notification.
 */
export async function sendDropPushNotifications(
  env: Env,
  summaryText: string,
): Promise<{ sent: number; removed: number }> {
  const { results: subs } = await env.DB.prepare('SELECT endpoint FROM push_subscriptions').all<{
    endpoint: string;
  }>();
  if (subs.length === 0) return { sent: 0, removed: 0 };

  // Store latest notification summary so sw.js can display it cleanly
  await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('latest_push_summary', ?)")
    .bind(JSON.stringify({ title: 'DropSignal', body: summaryText, at: new Date().toISOString() }))
    .run();
  invalidateSettingsCache(env.DB);

  const { publicKey, privateKeyJwk } = await ensureVapidKeys(env.DB);
  const subject = env.VAPID_SUBJECT || 'mailto:dropsignal@localhost.invalid';

  let sent = 0;
  let removed = 0;

  await Promise.allSettled(
    subs.map(async (sub) => {
      try {
        const auth = await createVapidAuthHeader(sub.endpoint, subject, publicKey, privateKeyJwk);
        const res = await fetch(sub.endpoint, {
          method: 'POST',
          headers: {
            TTL: '86400',
            Urgency: 'normal',
            Authorization: auth,
            'Content-Length': '0',
          },
        });
        if (res.status === 201 || res.status === 200 || res.status === 202) {
          sent++;
        } else if (res.status === 404 || res.status === 410) {
          removed++;
          await env.DB.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').bind(sub.endpoint).run();
        }
      } catch {
        // Ignore transient push gateway failures
      }
    }),
  );

  return { sent, removed };
}

export { base64UrlToBytes };
