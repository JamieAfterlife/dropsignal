import { describe, expect, it } from 'vitest';
import {
  createSessionCookie,
  hashPassword,
  parseSessionToken,
  validateUsername,
  verifyUserPassword,
} from '../worker/auth';
import type { Env } from '../worker/types';

function makeMockEnv(overrides: Partial<Env> = {}): Env {
  const db = {
    prepare() {
      return {
        bind() {
          return this;
        },
        async all() {
          return { results: [{ key: 'session_secret', value: 'test-secret-0123456789abcdef' }] };
        },
        async first() {
          return null;
        },
        async run() {
          return { success: true };
        },
      };
    },
  } as unknown as D1Database;

  return {
    DB: db,
    ASSETS: {} as Fetcher,
    SESSION_SECRET: 'test-secret-0123456789abcdef',
    ...overrides,
  };
}

describe('validateUsername', () => {
  it('accepts valid usernames including Afterlife', () => {
    expect(validateUsername('Afterlife')).toEqual({ ok: true, username: 'Afterlife' });
    expect(validateUsername('dj.nova_99')).toEqual({ ok: true, username: 'dj.nova_99' });
  });

  it('rejects too-short, reserved, or invalid usernames', () => {
    expect(validateUsername('ab').ok).toBe(false);
    expect(validateUsername('__global__').ok).toBe(false);
    expect(validateUsername('bad name!').ok).toBe(false);
  });
});

describe('v4 session tokens', () => {
  it('round-trips a valid v4 cookie carrying userId and role', async () => {
    const env = makeMockEnv();
    const cookie = await createSessionCookie(env, { id: 'admin', role: 'admin' }, true);
    const value = cookie.split(';')[0].split('=')[1];
    expect(value.startsWith('v4.admin.admin.')).toBe(true);
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('Secure');

    const parsed = await parseSessionToken(value, env);
    expect(parsed).toEqual({ userId: 'admin', role: 'admin' });
  });

  it('rejects legacy v3 tokens and tampered signatures', async () => {
    const env = makeMockEnv();
    const exp = Math.floor(Date.now() / 1000) + 3600;
    expect(await parseSessionToken(`v3.${exp}.abcdef.1234`, env)).toBeNull();

    const cookie = await createSessionCookie(env, { id: 'u-1', role: 'user' }, false);
    const value = cookie.split(';')[0].split('=')[1];
    const tampered = value.replace('v4.u-1.user.', 'v4.u-1.admin.');
    expect(await parseSessionToken(tampered, env)).toBeNull();
  });

  it('rejects expired tokens', async () => {
    const env = makeMockEnv();
    const cookie = await createSessionCookie(env, { id: 'u-1', role: 'user' }, false);
    const value = cookie.split(';')[0].split('=')[1];
    const parts = value.split('.');
    parts[3] = String(Math.floor(Date.now() / 1000) - 60);
    expect(await parseSessionToken(parts.join('.'), env)).toBeNull();
  });
});

describe('verifyUserPassword', () => {
  it('falls back to env.APP_PASSWORD_HASH only for migrated admin with empty hash', async () => {
    const hashed = await hashPassword('supersecret');
    const env = makeMockEnv({ APP_PASSWORD_HASH: hashed });

    const adminFallback = await verifyUserPassword(
      'supersecret',
      { id: 'admin', password_hash: '' },
      env,
    );
    expect(adminFallback).toEqual({ ok: true, usedEnvFallback: true });

    const regularEmpty = await verifyUserPassword(
      'supersecret',
      { id: 'user-2', password_hash: '' },
      env,
    );
    expect(regularEmpty).toEqual({ ok: false, usedEnvFallback: false });

    const ownHash = await verifyUserPassword(
      'supersecret',
      { id: 'user-2', password_hash: hashed },
      env,
    );
    expect(ownHash).toEqual({ ok: true, usedEnvFallback: false });
  });
});
