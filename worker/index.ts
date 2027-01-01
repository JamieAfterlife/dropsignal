import { Hono } from 'hono';
import {
  clearSessionCookie,
  createSessionCookie,
  getSessionUser,
  hasAnyUsers,
  hashPassword,
  validateUsername,
  verifyUserPassword,
} from './auth';
import {
  addDaysIso,
  buildFallbackLinks,
  collapseSameDayAlbumSingles,
  comparableDate,
  displayReleaseType,
  fetchRowsByIds,
  fetchVideoBlacklistForIds,
  findUserIdByRssToken,
  generateRssToken,
  getBlacklistSets,
  getRegistrationMode,
  getSettingValue,
  getUserSettings,
  getUserSettingValue,
  invalidateSettingsCache,
  invalidateUserSettingsCache,
  isCompilationDemoAppearance,
  isMonthOnlyDate,
  isReleaseBlacklisted,
  isYearOnlyDate,
  localDateIso,
  recomputeAllCatalogActiveFlags,
  syncArtistActiveFlag,
  syncDjArtistActiveFlag,
} from './db';
import { generateDailyDigestRss, generateFullSetsRss, generateReleaseRss } from './rss';
import { ensureVapidKeys, sendDropPushNotificationsToUser } from './push';
import { fetchMusicBrainzArtistAliases, searchMusicBrainzArtists } from './sync/musicbrainz';
import {
  isCoverArtArchiveUrl,
  pickPreferredCover,
  releaseDedupeKeys,
  resolveReleaseCoverUrl,
} from './sync/deezer';
import { buildDiscoveryQueue, trackDiscoveredArtist } from './sync/discover';
import { DJ_GENRE_TAXONOMY, parentGenresFor } from './dj-genres';
import { inferConcertGenre } from './genres';
import {
  ALL_CONCERT_LOCK_FIELDS,
  concertDedupeId,
  concertTitleKey,
  extractFestivalInfo,
  inferAuState,
  inferNzCityFromText,
  inferNzRegion,
  matchTrackedArtistsForConcert,
  normalizeAuCity,
  normalizeNzCity,
  runConcertsSync,
} from './sync/concerts';
import { extractBestPosterFromHtml, isSafeExternalPosterUrl } from './poster';
import {
  backfillDjSetsForArtist,
  backfillDjSetsForChannel,
  formatDjSetRow,
  getYoutubeApiKey,
  inspectYoutubeInput,
  reclassifyAllDjSets,
  scanSpecificDjChannels,
  seedStarterDjChannels,
  STARTER_DJ_CHANNELS,
} from './sync/dj-sets';
import {
  addBandChannelFromInput,
  backfillBandSetsForArtist,
  backfillBandSetsForChannel,
  commitBandSmartAdd,
  formatBandSetRow,
  inspectBandYoutubeInput,
  seedStarterBandChannels,
  STARTER_BAND_CHANNELS,
} from './sync/band-sets';
import { runScheduledSync, syncSingleArtist } from './sync/runner';
import { backfillVideosForArtist, fetchChannelRssUploadsWithStatus } from './sync/youtube';
import { previewYoutubeChannels, resolveYoutubeChannelHandle } from './sync/youtube-discovery';
import type {
  ArtistRow,
  AuthUser,
  BandChannelRow,
  BandSetRow,
  DjArtistRow,
  DjChannelFilterMode,
  DjChannelRow,
  DjSetRow,
  Env,
  InviteCodeRow,
  RatingRow,
  RegistrationMode,
  ReleaseLinks,
  ReleaseRow,
  UserRole,
  UserRow,
  VideoRow,
  VideoSourceRow,
} from './types';

const app = new Hono<{ Bindings: Env; Variables: { user: AuthUser } }>();

function generateInviteCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += chars[bytes[i] % chars.length];
  }
  return out;
}

function isAdminUser(user: AuthUser): boolean {
  return user.role === 'admin';
}

// --- Public Auth & First-Run Setup Endpoints ---
app.get('/api/auth/me', async (c) => {
  const [user, anyUsers, registrationMode] = await Promise.all([
    getSessionUser(c.req.raw, c.env),
    hasAnyUsers(c.env.DB),
    getRegistrationMode(c.env.DB),
  ]);
  return c.json({
    authenticated: Boolean(user),
    needsSetup: !anyUsers,
    registrationMode,
    user: user || null,
  });
});

app.post('/api/auth/setup', async (c) => {
  const existingUsers = await hasAnyUsers(c.env.DB);
  if (existingUsers) return c.json({ error: 'Setup already completed' }, 400);
  const body = await c.req
    .json<{ username?: string; password?: string; youtubeApiKey?: string; listenbrainzUsername?: string }>()
    .catch(() => ({ username: '', password: '', youtubeApiKey: '', listenbrainzUsername: '' }));

  const usernameRes = validateUsername(body.username || 'Afterlife');
  if (!usernameRes.ok) return c.json({ error: usernameRes.error }, 400);

  const password = body.password || '';
  if (password.length < 6) {
    return c.json({ error: 'Choose a password of at least 6 characters' }, 400);
  }

  const hashed = await hashPassword(password);
  const rssToken = generateRssToken();
  const stmts: D1PreparedStatement[] = [
    c.env.DB.prepare(
      "INSERT INTO users (id, username, display_name, password_hash, role) VALUES ('admin', ?, ?, ?, 'admin')",
    ).bind(usernameRes.username, usernameRes.username, hashed),
    c.env.DB.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('registration_mode', 'invite')"),
    c.env.DB.prepare(
      "INSERT OR REPLACE INTO user_settings (user_id, key, value) VALUES ('admin', 'feed_title', ?)",
    ).bind(`${usernameRes.username}'s new music`),
    c.env.DB.prepare(
      "INSERT OR REPLACE INTO user_settings (user_id, key, value) VALUES ('admin', 'rss_token', ?)",
    ).bind(rssToken),
  ];
  if (body.youtubeApiKey?.trim()) {
    stmts.push(
      c.env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('youtube_api_key', ?)").bind(
        body.youtubeApiKey.trim(),
      ),
    );
  }
  if (body.listenbrainzUsername?.trim()) {
    stmts.push(
      c.env.DB.prepare(
        "INSERT OR REPLACE INTO user_settings (user_id, key, value) VALUES ('admin', 'listenbrainz_username', ?)",
      ).bind(body.listenbrainzUsername.trim()),
    );
  }
  await c.env.DB.batch(stmts);
  invalidateSettingsCache(c.env.DB);
  invalidateUserSettingsCache(c.env.DB, 'admin');

  const user: AuthUser = {
    id: 'admin',
    username: usernameRes.username,
    displayName: usernameRes.username,
    role: 'admin',
  };
  const isSecure = new URL(c.req.url).protocol === 'https:';
  c.header('Set-Cookie', await createSessionCookie(c.env, user, isSecure));
  return c.json({ authenticated: true, user });
});

app.post('/api/auth/login', async (c) => {
  const body = await c.req
    .json<{ username?: string; password?: string }>()
    .catch(() => ({ username: '', password: '' }));
  const anyUsers = await hasAnyUsers(c.env.DB);
  if (!anyUsers) {
    return c.json({ error: 'Setup required — please refresh the page to create your admin account' }, 401);
  }
  const username = (body.username || '').trim();
  const password = body.password || '';
  if (!username || !password) {
    return c.json({ error: 'Username and password are required' }, 400);
  }
  const row = await c.env.DB.prepare(
    'SELECT id, username, display_name, password_hash, role FROM users WHERE LOWER(username) = LOWER(?) LIMIT 1',
  )
    .bind(username)
    .first<Pick<UserRow, 'id' | 'username' | 'display_name' | 'password_hash' | 'role'>>();
  if (!row) {
    return c.json({ error: 'Invalid username or password' }, 401);
  }
  const verified = await verifyUserPassword(password, row, c.env);
  if (!verified.ok) {
    return c.json({ error: 'Invalid username or password' }, 401);
  }
  // Persist env.APP_PASSWORD_HASH into DB on first login after single-user migration
  if (verified.usedEnvFallback && !row.password_hash && c.env.APP_PASSWORD_HASH?.trim()) {
    await c.env.DB.prepare('UPDATE users SET password_hash = ? WHERE id = ?')
      .bind(c.env.APP_PASSWORD_HASH.trim(), row.id)
      .run();
  }
  const user: AuthUser = {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    role: row.role,
  };
  const isSecure = new URL(c.req.url).protocol === 'https:';
  c.header('Set-Cookie', await createSessionCookie(c.env, user, isSecure));
  return c.json({ authenticated: true, user });
});

app.post('/api/auth/register', async (c) => {
  const mode = await getRegistrationMode(c.env.DB);
  if (mode === 'closed') {
    return c.json({ error: 'Registration is currently closed' }, 403);
  }
  const body = await c.req
    .json<{ username?: string; displayName?: string; password?: string; inviteCode?: string }>()
    .catch(() => ({ username: '', displayName: '', password: '', inviteCode: '' }));

  const usernameRes = validateUsername(body.username || '');
  if (!usernameRes.ok) return c.json({ error: usernameRes.error }, 400);

  const password = body.password || '';
  if (password.length < 6) {
    return c.json({ error: 'Password must be at least 6 characters' }, 400);
  }

  const existing = await c.env.DB.prepare('SELECT id FROM users WHERE LOWER(username) = LOWER(?) LIMIT 1')
    .bind(usernameRes.username)
    .first<{ id: string }>();
  if (existing) {
    return c.json({ error: 'That username is already taken' }, 409);
  }

  if (mode === 'invite') {
    const code = (body.inviteCode || '').trim().toUpperCase();
    if (!code) {
      return c.json({ error: 'An invite code is required to register' }, 400);
    }
    const nowIso = new Date().toISOString();
    const updateRes = await c.env.DB.prepare(
      `UPDATE invite_codes
       SET uses = uses + 1
       WHERE code = ?
         AND revoked = 0
         AND uses < max_uses
         AND (expires_at IS NULL OR expires_at > ?)`,
    )
      .bind(code, nowIso)
      .run();
    if ((updateRes.meta?.changes ?? 0) !== 1) {
      return c.json({ error: 'Invite code is invalid, expired, or already used' }, 400);
    }
  }

  const userId = crypto.randomUUID();
  const displayName = (body.displayName || '').trim() || usernameRes.username;
  const hashed = await hashPassword(password);
  const rssToken = generateRssToken();

  await c.env.DB.batch([
    c.env.DB.prepare(
      "INSERT INTO users (id, username, display_name, password_hash, role) VALUES (?, ?, ?, ?, 'user')",
    ).bind(userId, usernameRes.username, displayName, hashed),
    c.env.DB.prepare(
      "INSERT INTO user_settings (user_id, key, value) VALUES (?, 'feed_title', ?)",
    ).bind(userId, `${displayName}'s new music`),
    c.env.DB.prepare(
      "INSERT INTO user_settings (user_id, key, value) VALUES (?, 'rss_token', ?)",
    ).bind(userId, rssToken),
  ]);
  invalidateUserSettingsCache(c.env.DB, userId);

  const user: AuthUser = { id: userId, username: usernameRes.username, displayName, role: 'user' };
  const isSecure = new URL(c.req.url).protocol === 'https:';
  c.header('Set-Cookie', await createSessionCookie(c.env, user, isSecure));
  return c.json({ authenticated: true, user });
});

app.post('/api/auth/logout', (c) => {
  const isSecure = new URL(c.req.url).protocol === 'https:';
  c.header('Set-Cookie', clearSessionCookie(isSecure));
  return c.json({ authenticated: false });
});

// --- Token-Protected Per-User Dynamic RSS Feeds ---
async function resolveRssUserId(req: Request, env: Env, tokenParam: string): Promise<string | null> {
  if (tokenParam.trim()) {
    return findUserIdByRssToken(env.DB, tokenParam.trim());
  }
  const sessionUser = await getSessionUser(req, env);
  return sessionUser?.id || null;
}

app.get('/feed.xml', async (c) => {
  const userId = await resolveRssUserId(c.req.raw, c.env, c.req.query('token') || '');
  if (!userId) {
    return c.text('Unauthorized — append ?token=<your-rss-token> from Manage -> Account', 401);
  }
  const xml = await generateReleaseRss(c.env.DB, c.env, new URL(c.req.url).origin, new Date(), userId);
  return c.body(xml, 200, { 'Content-Type': 'application/rss+xml; charset=utf-8' });
});

app.get('/digest.xml', async (c) => {
  const userId = await resolveRssUserId(c.req.raw, c.env, c.req.query('token') || '');
  if (!userId) {
    return c.text('Unauthorized — append ?token=<your-rss-token> from Manage -> Account', 401);
  }
  const xml = await generateDailyDigestRss(c.env.DB, c.env, new URL(c.req.url).origin, new Date(), userId);
  return c.body(xml, 200, { 'Content-Type': 'application/rss+xml; charset=utf-8' });
});

app.get('/sets.xml', async (c) => {
  const userId = await resolveRssUserId(c.req.raw, c.env, c.req.query('token') || '');
  if (!userId) {
    return c.text('Unauthorized — append ?token=<your-rss-token> from Manage -> Account', 401);
  }
  const xml = await generateFullSetsRss(c.env.DB, c.env, new URL(c.req.url).origin, new Date(), userId);
  return c.body(xml, 200, { 'Content-Type': 'application/rss+xml; charset=utf-8' });
});

// --- Public Service Worker Push Summary (scoped by session cookie or push endpoint) ---
app.get('/api/push/latest', async (c) => {
  let userId = (await getSessionUser(c.req.raw, c.env))?.id || null;
  if (!userId) {
    const endpoint = (c.req.query('endpoint') || '').trim();
    if (endpoint) {
      const sub = await c.env.DB.prepare('SELECT user_id FROM push_subscriptions WHERE endpoint = ? LIMIT 1')
        .bind(endpoint)
        .first<{ user_id: string }>();
      userId = sub?.user_id || null;
    }
  }
  if (!userId) {
    return c.json({ title: 'DropSignal', body: 'New music dropped on DropSignal!', url: '/' });
  }
  const val = await getUserSettingValue(c.env.DB, userId, 'latest_push_summary');
  if (!val) {
    return c.json({ title: 'DropSignal', body: 'New music dropped on DropSignal!', url: '/' });
  }
  try {
    const parsed = JSON.parse(val) as { title?: string; body?: string };
    return c.json({ title: parsed.title || 'DropSignal', body: parsed.body || 'New drops available', url: '/' });
  } catch {
    return c.json({ title: 'DropSignal', body: 'New music dropped on DropSignal!', url: '/' });
  }
});

// --- Auth Middleware for all other /api/* routes ---
app.use('/api/*', async (c, next) => {
  if (c.req.path.startsWith('/api/auth/') || c.req.path === '/api/push/latest') return next();
  const user = await getSessionUser(c.req.raw, c.env);
  if (!user) return c.json({ error: 'Authentication required' }, 401);
  c.set('user', user);
  return next();
});

// --- Account Self-Service Routes ---
app.patch('/api/account', async (c) => {
  const user = c.get('user');
  const body = await c.req
    .json<{ username?: string; displayName?: string; currentPassword?: string; newPassword?: string }>()
    .catch(() => ({} as { username?: string; displayName?: string; currentPassword?: string; newPassword?: string }));

  let nextUsername = user.username;
  if (body.username !== undefined && body.username.trim() !== user.username) {
    const v = validateUsername(body.username);
    if (!v.ok) return c.json({ error: v.error }, 400);
    const conflict = await c.env.DB.prepare(
      'SELECT id FROM users WHERE LOWER(username) = LOWER(?) AND id != ? LIMIT 1',
    )
      .bind(v.username, user.id)
      .first<{ id: string }>();
    if (conflict) return c.json({ error: 'That username is already taken' }, 409);
    nextUsername = v.username;
  }

  const nextDisplayName =
    body.displayName !== undefined ? body.displayName.trim() || nextUsername : user.displayName;

  let nextPasswordHash: string | null = null;
  if (body.newPassword) {
    if (body.newPassword.length < 6) {
      return c.json({ error: 'New password must be at least 6 characters' }, 400);
    }
    const row = await c.env.DB.prepare('SELECT id, password_hash FROM users WHERE id = ?')
      .bind(user.id)
      .first<Pick<UserRow, 'id' | 'password_hash'>>();
    if (!row) return c.json({ error: 'User not found' }, 404);
    const check = await verifyUserPassword(body.currentPassword || '', row, c.env);
    if (!check.ok) {
      return c.json({ error: 'Current password is incorrect' }, 400);
    }
    nextPasswordHash = await hashPassword(body.newPassword);
  }

  if (nextPasswordHash) {
    await c.env.DB.prepare('UPDATE users SET username = ?, display_name = ?, password_hash = ? WHERE id = ?')
      .bind(nextUsername, nextDisplayName, nextPasswordHash, user.id)
      .run();
  } else {
    await c.env.DB.prepare('UPDATE users SET username = ?, display_name = ? WHERE id = ?')
      .bind(nextUsername, nextDisplayName, user.id)
      .run();
  }

  const updated: AuthUser = {
    id: user.id,
    username: nextUsername,
    displayName: nextDisplayName,
    role: user.role,
  };
  return c.json({ ok: true, user: updated });
});

app.post('/api/account/rss-token', async (c) => {
  const user = c.get('user');
  const nextToken = generateRssToken();
  await c.env.DB.prepare(
    "INSERT OR REPLACE INTO user_settings (user_id, key, value) VALUES (?, 'rss_token', ?)",
  )
    .bind(user.id, nextToken)
    .run();
  invalidateUserSettingsCache(c.env.DB, user.id);
  return c.json({ ok: true, rssToken: nextToken });
});

// --- Admin User, Invite & Global Settings Routes ---
app.get('/api/admin/users', async (c) => {
  if (!isAdminUser(c.get('user'))) return c.json({ error: 'Admin access required' }, 403);
  const { results } = await c.env.DB.prepare(
    `SELECT u.id, u.username, u.display_name, u.role, u.created_at,
            (SELECT COUNT(*) FROM user_artists ua WHERE ua.user_id = u.id AND ua.active = 1) AS artist_count
     FROM users u
     ORDER BY u.created_at ASC`,
  ).all<{
    id: string;
    username: string;
    display_name: string | null;
    role: UserRole;
    created_at: string;
    artist_count: number;
  }>();
  return c.json({
    users: results.map((u) => ({
      id: u.id,
      username: u.username,
      displayName: u.display_name,
      role: u.role,
      createdAt: u.created_at,
      artistCount: Number(u.artist_count || 0),
    })),
  });
});

app.patch('/api/admin/users/:id', async (c) => {
  const actor = c.get('user');
  if (!isAdminUser(actor)) return c.json({ error: 'Admin access required' }, 403);
  const targetId = c.req.param('id');
  const body = await c.req
    .json<{ role?: UserRole; newPassword?: string }>()
    .catch(() => ({} as { role?: UserRole; newPassword?: string }));

  const target = await c.env.DB.prepare('SELECT id, role FROM users WHERE id = ?')
    .bind(targetId)
    .first<{ id: string; role: UserRole }>();
  if (!target) return c.json({ error: 'User not found' }, 404);

  if (body.role && body.role !== target.role) {
    if (body.role !== 'admin' && body.role !== 'user') {
      return c.json({ error: 'Invalid role' }, 400);
    }
    if (targetId === actor.id && body.role !== 'admin') {
      return c.json({ error: 'You cannot demote yourself' }, 400);
    }
    if (target.role === 'admin' && body.role === 'user') {
      const adminCount = await c.env.DB.prepare("SELECT COUNT(*) AS c FROM users WHERE role = 'admin'").first<{
        c: number;
      }>();
      if ((adminCount?.c ?? 0) <= 1) {
        return c.json({ error: 'Cannot demote the last admin user' }, 400);
      }
    }
    await c.env.DB.prepare('UPDATE users SET role = ? WHERE id = ?').bind(body.role, targetId).run();
  }

  if (body.newPassword) {
    if (body.newPassword.length < 6) {
      return c.json({ error: 'New password must be at least 6 characters' }, 400);
    }
    const hashed = await hashPassword(body.newPassword);
    await c.env.DB.prepare('UPDATE users SET password_hash = ? WHERE id = ?').bind(hashed, targetId).run();
  }

  return c.json({ ok: true });
});

app.delete('/api/admin/users/:id', async (c) => {
  const actor = c.get('user');
  if (!isAdminUser(actor)) return c.json({ error: 'Admin access required' }, 403);
  const targetId = c.req.param('id');
  if (targetId === actor.id) {
    return c.json({ error: 'You cannot delete your own account' }, 400);
  }
  const target = await c.env.DB.prepare('SELECT id FROM users WHERE id = ?')
    .bind(targetId)
    .first<{ id: string }>();
  if (!target) return c.json({ error: 'User not found' }, 404);

  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM users WHERE id = ?').bind(targetId),
    c.env.DB.prepare('DELETE FROM user_settings WHERE user_id = ?').bind(targetId),
    c.env.DB.prepare('DELETE FROM user_artists WHERE user_id = ?').bind(targetId),
    c.env.DB.prepare('DELETE FROM user_dj_artists WHERE user_id = ?').bind(targetId),
    c.env.DB.prepare('DELETE FROM ratings WHERE user_id = ?').bind(targetId),
    c.env.DB.prepare('DELETE FROM blacklist WHERE user_id = ?').bind(targetId),
    c.env.DB.prepare('DELETE FROM discover_saved WHERE user_id = ?').bind(targetId),
    c.env.DB.prepare('DELETE FROM push_subscriptions WHERE user_id = ?').bind(targetId),
    c.env.DB.prepare('DELETE FROM user_concert_overrides WHERE user_id = ?').bind(targetId),
  ]);
  await recomputeAllCatalogActiveFlags(c.env.DB);
  invalidateUserSettingsCache(c.env.DB, targetId);
  return c.json({ ok: true });
});

app.get('/api/admin/invites', async (c) => {
  if (!isAdminUser(c.get('user'))) return c.json({ error: 'Admin access required' }, 403);
  const { results } = await c.env.DB.prepare('SELECT * FROM invite_codes ORDER BY created_at DESC LIMIT 100').all<InviteCodeRow>();
  return c.json({
    invites: results.map((i) => ({
      code: i.code,
      createdBy: i.created_by,
      note: i.note,
      maxUses: i.max_uses,
      uses: i.uses,
      expiresAt: i.expires_at,
      revoked: Boolean(i.revoked),
      createdAt: i.created_at,
    })),
  });
});

app.post('/api/admin/invites', async (c) => {
  const actor = c.get('user');
  if (!isAdminUser(actor)) return c.json({ error: 'Admin access required' }, 403);
  const body = await c.req
    .json<{ note?: string; maxUses?: number; expiresInDays?: number | null }>()
    .catch(() => ({} as { note?: string; maxUses?: number; expiresInDays?: number | null }));

  const code = generateInviteCode();
  const maxUses = Math.max(1, Math.min(100, Math.floor(Number(body.maxUses) || 1)));
  const expiresAt =
    body.expiresInDays && Number(body.expiresInDays) > 0
      ? new Date(Date.now() + Number(body.expiresInDays) * 86400_000).toISOString()
      : null;
  const note = (body.note || '').trim().slice(0, 120) || null;

  await c.env.DB.prepare(
    'INSERT INTO invite_codes (code, created_by, note, max_uses, uses, expires_at, revoked) VALUES (?, ?, ?, ?, 0, ?, 0)',
  )
    .bind(code, actor.id, note, maxUses, expiresAt)
    .run();

  return c.json({
    ok: true,
    invite: {
      code,
      createdBy: actor.id,
      note,
      maxUses,
      uses: 0,
      expiresAt,
      revoked: false,
      createdAt: new Date().toISOString(),
    },
  });
});

app.delete('/api/admin/invites/:code', async (c) => {
  if (!isAdminUser(c.get('user'))) return c.json({ error: 'Admin access required' }, 403);
  const code = decodeURIComponent(c.req.param('code')).toUpperCase();
  await c.env.DB.prepare('UPDATE invite_codes SET revoked = 1 WHERE code = ?').bind(code).run();
  return c.json({ ok: true });
});

app.patch('/api/admin/settings', async (c) => {
  if (!isAdminUser(c.get('user'))) return c.json({ error: 'Admin access required' }, 403);
  const body = await c.req.json<{
    registration_mode?: RegistrationMode;
    app_name?: string;
    concerts_feed_url?: string;
  }>();
  const stmts: D1PreparedStatement[] = [];
  if (body.registration_mode && ['invite', 'open', 'closed'].includes(body.registration_mode)) {
    stmts.push(
      c.env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('registration_mode', ?)").bind(
        body.registration_mode,
      ),
    );
  }
  if (typeof body.app_name === 'string' && body.app_name.trim()) {
    stmts.push(
      c.env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('app_name', ?)").bind(
        body.app_name.trim(),
      ),
    );
  }
  if (typeof body.concerts_feed_url === 'string') {
    stmts.push(
      c.env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('concerts_feed_url', ?)").bind(
        body.concerts_feed_url.trim(),
      ),
    );
  }
  if (stmts.length > 0) {
    await c.env.DB.batch(stmts);
    invalidateSettingsCache(c.env.DB);
  }
  return c.json({ ok: true, registrationMode: await getRegistrationMode(c.env.DB) });
});

// --- Main Feed ---
app.get('/api/feed', async (c) => {
  const user = c.get('user');
  const settings = await getUserSettings(c.env.DB, user.id, c.env);
  const bl = await getBlacklistSets(c.env.DB, user.id);
  const today = localDateIso(new Date(), settings.timezone);
  const start = addDaysIso(today, -settings.lookback_days);
  const end = addDaysIso(today, settings.future_days);

  const [releasesRes, videosRes, ratingsRes, syncRes, artistCounts, channelCounts, extraCounts, lastSeenAt, aliasRows, djRows] =
    await Promise.all([
      c.env.DB.prepare(
        `SELECT DISTINCT r.*, COALESCE(NULLIF(r.genre, 'Other'), a.genre, 'Other') AS resolved_genre
         FROM releases r
         INNER JOIN release_artists ra ON ra.release_id = r.id
         INNER JOIN user_artists ua ON ua.artist_mbid = ra.artist_mbid AND ua.user_id = ? AND ua.active = 1
         LEFT JOIN artists a ON a.mbid = r.watched_artist_id
         WHERE r.release_date >= ? AND r.release_date <= ?
         ORDER BY r.release_date DESC
         LIMIT 500`,
      )
        .bind(user.id, start, end)
        .all<ReleaseRow & { resolved_genre?: string | null }>(),
      c.env.DB.prepare(
        `SELECT * FROM (
           SELECT * FROM (SELECT * FROM videos WHERE status = 'auto' AND published_at >= ? ORDER BY published_at DESC LIMIT 400)
           UNION ALL
           SELECT * FROM (SELECT * FROM videos WHERE status = 'approved' AND published_at >= ? ORDER BY published_at DESC LIMIT 400)
         ) ORDER BY published_at DESC LIMIT 400`,
      )
        .bind(`${start}T00:00:00Z`, `${start}T00:00:00Z`)
        .all<VideoRow>(),
      c.env.DB.prepare('SELECT item_id, rating, rated_at FROM ratings WHERE user_id = ?')
        .bind(user.id)
        .all<RatingRow>(),
      c.env.DB.prepare('SELECT job, finished_at, processed, found, status FROM sync_runs ORDER BY started_at DESC LIMIT 6').all(),
      c.env.DB.prepare(
        `SELECT COUNT(*) AS active_artists,
                SUM(CASE WHEN a.mb_checked_at IS NOT NULL THEN 1 ELSE 0 END) AS synced_artists
         FROM user_artists ua
         INNER JOIN artists a ON a.mbid = ua.artist_mbid
         WHERE ua.user_id = ? AND ua.active = 1`,
      )
        .bind(user.id)
        .first<{ active_artists: number; synced_artists: number | null }>(),
      c.env.DB.prepare(
        `SELECT COUNT(*) AS active_channels,
                SUM(CASE WHEN last_checked_at IS NOT NULL THEN 1 ELSE 0 END) AS synced_channels
         FROM video_sources WHERE enabled = 1`,
      ).first<{ active_channels: number; synced_channels: number | null }>(),
      c.env.DB.prepare(
        `SELECT
          ${isAdminUser(user) ? "(SELECT COUNT(*) FROM videos WHERE status = 'review')" : '0'} AS pending_videos`,
      ).first<{ pending_videos: number }>(),
      getUserSettingValue(c.env.DB, user.id, 'last_seen_at'),
      c.env.DB.prepare(
        `SELECT a.name, a.aliases_json, a.genre
         FROM user_artists ua
         INNER JOIN artists a ON a.mbid = ua.artist_mbid
         WHERE ua.user_id = ? AND ua.active = 1`,
      )
        .bind(user.id)
        .all<{ name: string; aliases_json: string | null; genre: string | null }>()
        .catch(() => ({ results: [] })),
      c.env.DB.prepare(
        `SELECT d.name, d.aliases_json
         FROM user_dj_artists ud
         INNER JOIN dj_artists d ON d.id = ud.dj_id
         WHERE ud.user_id = ? AND ud.active = 1`,
      )
        .bind(user.id)
        .all<{ name: string; aliases_json: string | null }>()
        .catch(() => ({ results: [] })),
    ]);

  const userTrackedNames = new Set<string>();
  const aliasByNameLower = new Map<string, string[]>();
  const genreByNameLower = new Map<string, string>();
  for (const ar of aliasRows.results) {
    const key = ar.name.trim().toLowerCase();
    userTrackedNames.add(key);
    if (ar.genre && ar.genre !== 'Other') genreByNameLower.set(key, ar.genre);
    if (ar.aliases_json && ar.aliases_json !== '[]') {
      try {
        const arr = JSON.parse(ar.aliases_json) as string[];
        if (arr.length > 0) {
          aliasByNameLower.set(key, arr);
          for (const al of arr) userTrackedNames.add(al.trim().toLowerCase());
        }
      } catch {
        // ignore
      }
    }
  }
  const userConcertNames = new Set(userTrackedNames);
  for (const dj of djRows.results) {
    if (dj.name?.trim()) userConcertNames.add(dj.name.trim().toLowerCase());
    if (dj.aliases_json && dj.aliases_json !== '[]') {
      try {
        for (const al of JSON.parse(dj.aliases_json) as string[]) {
          if (al?.trim()) userConcertNames.add(al.trim().toLowerCase());
        }
      } catch {
        // ignore
      }
    }
  }

  // Count upcoming concerts matched to THIS user's tracked artists/DJs or watchlisted by this user
  const { results: upcomingConcertsRows } = await c.env.DB.prepare(
    `SELECT c.matched_artists_json, COALESCE(uco.watchlisted, 0) AS watchlisted
     FROM concerts c
     LEFT JOIN user_concert_overrides uco ON uco.concert_id = c.id AND uco.user_id = ?
     WHERE c.hidden = 0 AND COALESCE(uco.hidden, 0) = 0 AND COALESCE(c.end_date, c.event_date) >= ?
       AND (c.matched_artists_json != '[]' OR COALESCE(uco.watchlisted, 0) = 1)`,
  )
    .bind(user.id, today)
    .all<{ matched_artists_json: string; watchlisted: number }>()
    .catch(() => ({ results: [] as Array<{ matched_artists_json: string; watchlisted: number }> }));

  let upcomingConcertsCount = 0;
  for (const row of upcomingConcertsRows) {
    if (row.watchlisted === 1) {
      upcomingConcertsCount++;
      continue;
    }
    try {
      const matched = JSON.parse(row.matched_artists_json || '[]') as string[];
      if (matched.some((n) => userConcertNames.has(n.trim().toLowerCase()))) {
        upcomingConcertsCount++;
      }
    } catch {
      // ignore
    }
  }

  const countsRes = {
    active_artists: artistCounts?.active_artists ?? 0,
    synced_artists: artistCounts?.synced_artists ?? 0,
    active_channels: channelCounts?.active_channels ?? 0,
    synced_channels: channelCounts?.synced_channels ?? 0,
    pending_videos: extraCounts?.pending_videos ?? 0,
    upcoming_concerts: upcomingConcertsCount,
  };

  const ratingsMap: Record<string, { rating: number; rated_at: string }> = {};
  for (const r of ratingsRes.results) {
    ratingsMap[r.item_id] = { rating: r.rating, rated_at: r.rated_at };
  }

  const rawReleases = releasesRes.results
    .filter((r) => !isYearOnlyDate(r.release_date) && !isCompilationDemoAppearance(r) && !isReleaseBlacklisted(r, bl))
    .map((r) => {
      const comp = comparableDate(r.release_date);
      const links: ReleaseLinks = {
        ...buildFallbackLinks(r.artist, r.title),
        ...(JSON.parse(r.links_json || '{}') as ReleaseLinks),
      };
      return {
        id: r.id,
        itemId: `release:${r.id}`,
        title: r.title,
        artist: r.artist,
        watchedArtist: r.watched_artist,
        date: r.release_date,
        comparableDate: comp,
        type: displayReleaseType(r),
        isLive: Boolean(r.is_live),
        isAppearance: Boolean(r.is_appearance),
        isUpcoming: comp > today || (isMonthOnlyDate(r.release_date) && r.release_date >= today.slice(0, 7)),
        coverUrl: r.cover_url,
        musicbrainzUrl: r.musicbrainz_url,
        links,
        source: r.source,
        genre: r.resolved_genre || r.genre || 'Other',
        firstSeenAt: r.first_seen_at,
        isNew: Boolean(lastSeenAt && r.first_seen_at > lastSeenAt),
        rating: ratingsMap[`release:${r.id}`]?.rating || 0,
      };
    });

  // Deduplicate cross-source & multi-artist collab duplicates (e.g. MusicBrainz "Ozzy Osbourne & Black Sabbath"
  // + Deezer "Black Sabbath" for "Back To The Beginning (Live)"), preferring MusicBrainz as primary.
  type FeedReleaseItem = (typeof rawReleases)[number];
  const dedupedReleasesMap = new Map<string, FeedReleaseItem>();
  const dedupedReleases: FeedReleaseItem[] = [];
  const isDeezerRelease = (r: FeedReleaseItem): boolean => r.source === 'deezer' || r.id.startsWith('deezer:');
  for (const r of rawReleases) {
    const keys = releaseDedupeKeys(r);
    const existing = keys.map((k) => dedupedReleasesMap.get(k)).find(Boolean);
    if (!existing) {
      dedupedReleases.push(r);
      for (const k of keys) dedupedReleasesMap.set(k, r);
      continue;
    }
    const existingIsDeezer = isDeezerRelease(existing);
    const incomingIsDeezer = isDeezerRelease(r);
    let primary = existing;
    if (existingIsDeezer && !incomingIsDeezer) {
      primary = r;
    } else if (existingIsDeezer === incomingIsDeezer && !existing.links.spotify && Boolean(r.links.spotify)) {
      primary = r;
    }
    const secondary = primary === r ? existing : r;
    const merged: FeedReleaseItem = {
      ...primary,
      links: {
        ...secondary.links,
        ...primary.links,
        deezer: primary.links.deezer || secondary.links.deezer,
      },
      coverUrl: pickPreferredCover(primary.coverUrl, secondary.coverUrl),
      rating: Math.max(primary.rating, secondary.rating),
      isNew: Boolean(primary.isNew || secondary.isNew),
    };
    const idx = dedupedReleases.indexOf(existing);
    if (idx >= 0) dedupedReleases[idx] = merged;
    for (const k of [...releaseDedupeKeys(existing), ...keys]) dedupedReleasesMap.set(k, merged);
  }
  const releases = collapseSameDayAlbumSingles(dedupedReleases);

  const videos = videosRes.results
    .filter((v) => !bl.videoRejected.has(v.id))
    .map((v) => ({ row: v, matched: JSON.parse(v.matched_artists_json || '[]') as string[] }))
    .filter(({ matched }) => matched.some((n) => userTrackedNames.has(n.trim().toLowerCase())))
    .slice(0, 200)
    .map(({ row: v, matched }) => {
      const artistAliases = [...new Set(matched.flatMap((n) => aliasByNameLower.get(n.trim().toLowerCase()) || []))];
      const genre =
        matched.map((n) => genreByNameLower.get(n.trim().toLowerCase())).find((g) => g && g !== 'Other') ||
        genreByNameLower.get(v.channel_name.trim().toLowerCase()) ||
        'Other';
      return {
        id: v.id,
        itemId: `video:${v.id}`,
        title: v.title,
        artist: matched.join(', ') || v.channel_name,
        artistAliases,
        channelName: v.channel_name,
        publishedAt: v.published_at,
        date: v.published_at.slice(0, 10),
        thumbnailUrl: v.thumbnail_url,
        url: v.url,
        durationSeconds: v.duration_seconds,
        genre,
        firstSeenAt: v.first_seen_at,
        isNew: Boolean(lastSeenAt && v.first_seen_at > lastSeenAt),
        rating: ratingsMap[`video:${v.id}`]?.rating || 0,
      };
    });

  return c.json({
    today,
    lastSeenAt,
    settings,
    stats: countsRes || {
      active_artists: 0,
      synced_artists: 0,
      active_channels: 0,
      synced_channels: 0,
      pending_videos: 0,
      upcoming_concerts: 0,
    },
    recentSyncs: syncRes.results,
    releases,
    videos,
  });
});

// --- Full-History Music Videos & Per-Artist Backfill ---
app.get('/api/videos', async (c) => {
  const user = c.get('user');
  const [videosRes, ratingsRes, lastSeenAt, aliasRows] = await Promise.all([
    c.env.DB.prepare(
      `SELECT * FROM (
         SELECT * FROM (SELECT * FROM videos WHERE status = 'auto' ORDER BY published_at DESC LIMIT 500)
         UNION ALL
         SELECT * FROM (SELECT * FROM videos WHERE status = 'approved' ORDER BY published_at DESC LIMIT 500)
       ) ORDER BY published_at DESC LIMIT 500`,
    ).all<VideoRow>(),
    c.env.DB.prepare('SELECT item_id, rating, rated_at FROM ratings WHERE user_id = ?')
      .bind(user.id)
      .all<RatingRow>(),
    getUserSettingValue(c.env.DB, user.id, 'last_seen_at'),
    c.env.DB.prepare(
      `SELECT a.name, a.aliases_json, a.genre
       FROM user_artists ua
       INNER JOIN artists a ON a.mbid = ua.artist_mbid
       WHERE ua.user_id = ? AND ua.active = 1`,
    )
      .bind(user.id)
      .all<{ name: string; aliases_json: string | null; genre: string | null }>()
      .catch(() => ({ results: [] })),
  ]);

  const bl = await fetchVideoBlacklistForIds(
    c.env.DB,
    videosRes.results.map((v) => v.id),
    user.id,
  );

  const userTrackedNames = new Set<string>();
  const aliasByNameLower = new Map<string, string[]>();
  const genreByNameLower = new Map<string, string>();
  for (const ar of aliasRows.results) {
    const key = ar.name.trim().toLowerCase();
    userTrackedNames.add(key);
    if (ar.genre && ar.genre !== 'Other') genreByNameLower.set(key, ar.genre);
    if (ar.aliases_json && ar.aliases_json !== '[]') {
      try {
        const arr = JSON.parse(ar.aliases_json) as string[];
        if (arr.length > 0) {
          aliasByNameLower.set(key, arr);
          for (const al of arr) userTrackedNames.add(al.trim().toLowerCase());
        }
      } catch {
        // ignore
      }
    }
  }

  const ratingsMap: Record<string, RatingRow> = {};
  for (const r of ratingsRes.results) ratingsMap[r.item_id] = r;

  const videos = videosRes.results
    .filter((v) => !bl.rejected.has(v.id))
    .map((v) => ({ row: v, matched: JSON.parse(v.matched_artists_json || '[]') as string[] }))
    .filter(({ matched }) => matched.some((n) => userTrackedNames.has(n.trim().toLowerCase())))
    .map(({ row: v, matched }) => {
      const artistAliases = [...new Set(matched.flatMap((n) => aliasByNameLower.get(n.trim().toLowerCase()) || []))];
      const genre =
        matched.map((n) => genreByNameLower.get(n.trim().toLowerCase())).find((g) => g && g !== 'Other') ||
        genreByNameLower.get(v.channel_name.trim().toLowerCase()) ||
        'Other';
      return {
        id: v.id,
        itemId: `video:${v.id}`,
        title: v.title,
        artist: matched.join(', ') || v.channel_name,
        artistAliases,
        channelName: v.channel_name,
        publishedAt: v.published_at,
        date: v.published_at.slice(0, 10),
        thumbnailUrl: v.thumbnail_url,
        url: v.url,
        durationSeconds: v.duration_seconds,
        genre,
        firstSeenAt: v.first_seen_at,
        isNew: Boolean(lastSeenAt && v.first_seen_at > lastSeenAt),
        rating: ratingsMap[`video:${v.id}`]?.rating || 0,
      };
    });

  return c.json({ videos });
});

app.post('/api/videos/backfill', async (c) => {
  if (!isAdminUser(c.get('user'))) return c.json({ error: 'Admin access required' }, 403);
  const body = await c.req.json<{ artistName?: string }>().catch(() => ({ artistName: '' }));
  const artistName = (body.artistName || '').trim();
  if (!artistName) return c.json({ error: 'artistName is required' }, 400);
  const res = await backfillVideosForArtist(c.env, artistName);
  return c.json({ ok: true, found: res.found, scanned: res.scanned });
});

// --- Mark All Current Drops as Seen ---
app.post('/api/visit', async (c) => {
  const user = c.get('user');
  const now = new Date().toISOString();
  await c.env.DB.prepare(
    "INSERT OR REPLACE INTO user_settings (user_id, key, value) VALUES (?, 'last_seen_at', ?)",
  )
    .bind(user.id, now)
    .run();
  invalidateUserSettingsCache(c.env.DB, user.id);
  return c.json({ ok: true, lastSeenAt: now });
});

// --- Release Cover Fallback (Spotify oEmbed -> Deezer -> iTunes) ---
app.get('/api/releases/:id/cover', async (c) => {
  const id = decodeURIComponent(c.req.param('id'));
  const failed = c.req.query('failed') || '';
  const rel = await c.env.DB.prepare(
    'SELECT id, title, artist, watched_artist, cover_url, links_json FROM releases WHERE id = ?',
  )
    .bind(id)
    .first<Pick<ReleaseRow, 'id' | 'title' | 'artist' | 'watched_artist' | 'cover_url' | 'links_json'>>();
  if (!rel) return c.json({ error: 'Release not found' }, 404);

  if (rel.cover_url && !isCoverArtArchiveUrl(rel.cover_url) && rel.cover_url !== failed) {
    return c.json({ coverUrl: rel.cover_url, cached: true });
  }

  let links: ReleaseLinks = {};
  try {
    links = JSON.parse(rel.links_json || '{}') as ReleaseLinks;
  } catch {
    links = {};
  }

  const coverUrl = await resolveReleaseCoverUrl({
    id: rel.id,
    title: rel.title,
    artist: rel.artist,
    watched_artist: rel.watched_artist,
    links,
  });

  if (coverUrl && coverUrl !== failed) {
    await c.env.DB.prepare('UPDATE releases SET cover_url = ? WHERE id = ?').bind(coverUrl, rel.id).run();
    return c.json({ coverUrl, cached: false });
  }

  return c.json({ coverUrl: null, cached: false });
});

// --- Release Tracklist + Free Deezer 30-Second Audio Previews ---
app.get('/api/releases/:id/tracks', async (c) => {
  const id = decodeURIComponent(c.req.param('id'));
  const rel = await c.env.DB.prepare('SELECT id, title, artist, tracklist_json, links_json FROM releases WHERE id = ?')
    .bind(id)
    .first<Pick<ReleaseRow, 'id' | 'title' | 'artist' | 'tracklist_json' | 'links_json'>>();
  if (!rel) return c.json({ error: 'Release not found' }, 404);

  const mbTracks: Array<{ disc?: number; position?: string; title: string; length_ms?: number | null }> = JSON.parse(
    rel.tracklist_json || '[]',
  );

  // Try fetching free 30-second previews from Deezer (no API key required!)
  let deezerTracks: Array<{ position: string; title: string; durationSec: number; previewUrl: string | null }> = [];
  try {
    let albumId = id.startsWith('deezer:') ? id.slice(7) : null;
    if (!albumId) {
      const links = JSON.parse(rel.links_json || '{}') as { deezer?: string };
      const m = /deezer\.com\/(?:[a-z]{2}\/)?album\/(\d+)/i.exec(links.deezer || '');
      if (m) albumId = m[1];
    }
    if (!albumId) {
      const q = encodeURIComponent(`artist:"${rel.artist}" album:"${rel.title}"`);
      const searchRes = await fetch(`https://api.deezer.com/search/album?q=${q}&limit=1`);
      if (searchRes.ok) {
        const sd = (await searchRes.json()) as { data?: Array<{ id: number }> };
        if (sd.data?.[0]?.id) albumId = String(sd.data[0].id);
      }
    }
    if (albumId) {
      const tRes = await fetch(`https://api.deezer.com/album/${albumId}/tracks?limit=50`);
      if (tRes.ok) {
        const td = (await tRes.json()) as {
          data?: Array<{ track_position?: number; title: string; duration?: number; preview?: string }>;
        };
        deezerTracks = (td.data || []).map((t, idx) => ({
          position: String(t.track_position || idx + 1),
          title: t.title,
          durationSec: t.duration || 0,
          previewUrl: t.preview || null,
        }));
      }
    }
  } catch {
    // Non-fatal; fall back to MusicBrainz tracklist
  }

  const tracks =
    deezerTracks.length > 0
      ? deezerTracks
      : mbTracks.map((t, idx) => ({
          position: t.position || String(idx + 1),
          title: t.title,
          durationSec: t.length_ms ? Math.round(t.length_ms / 1000) : 0,
          previewUrl: null,
        }));

  return c.json({ id: rel.id, title: rel.title, artist: rel.artist, tracks });
});

// --- Steam-Style Discovery Queue Endpoints ---
app.get('/api/discover/queue', async (c) => {
  const user = c.get('user');
  const queue = await buildDiscoveryQueue(c.env, user.id, 14);
  return c.json({ queue });
});

app.get('/api/discover/saved', async (c) => {
  const user = c.get('user');
  const { results } = await c.env.DB.prepare('SELECT * FROM discover_saved WHERE user_id = ? ORDER BY saved_at DESC')
    .bind(user.id)
    .all();
  return c.json({ items: results });
});

app.post('/api/discover/save', async (c) => {
  const user = c.get('user');
  const body = await c.req.json<{
    id: string;
    title: string;
    artist: string;
    releaseDate?: string;
    type?: string;
    coverUrl?: string | null;
    deezerUrl?: string | null;
    spotifyUrl?: string | null;
    youtubeMusicUrl?: string | null;
    genre?: string;
    reason?: string;
  }>();
  if (!body.id || !body.title || !body.artist) {
    return c.json({ error: 'Missing required album fields' }, 400);
  }
  await c.env.DB.prepare(
    `INSERT OR REPLACE INTO discover_saved (
      user_id, id, title, artist, release_date, type, cover_url, deezer_url,
      spotify_url, youtube_music_url, genre, reason, saved_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`,
  )
    .bind(
      user.id,
      body.id,
      body.title,
      body.artist,
      body.releaseDate || '',
      body.type || 'Album',
      body.coverUrl || null,
      body.deezerUrl || null,
      body.spotifyUrl || null,
      body.youtubeMusicUrl || null,
      body.genre || 'Other',
      body.reason || '',
    )
    .run();
  return c.json({ ok: true });
});

app.delete('/api/discover/saved/:id', async (c) => {
  const user = c.get('user');
  const id = decodeURIComponent(c.req.param('id'));
  await c.env.DB.prepare('DELETE FROM discover_saved WHERE user_id = ? AND id = ?')
    .bind(user.id, id)
    .run();
  return c.json({ ok: true });
});

app.post('/api/discover/pass', async (c) => {
  const user = c.get('user');
  const body = await c.req.json<{ id: string }>();
  if (!body.id) return c.json({ error: 'Missing id' }, 400);
  // Only skips this album from future Discovery Queues for THIS user
  await c.env.DB.prepare("INSERT OR IGNORE INTO blacklist (user_id, kind, value) VALUES (?, 'discover_skipped', ?)")
    .bind(user.id, body.id)
    .run();
  return c.json({ ok: true });
});

app.post('/api/discover/track-artist', async (c) => {
  const user = c.get('user');
  const body = await c.req.json<{ name: string }>();
  if (!body.name) return c.json({ error: 'Missing artist name' }, 400);
  const res = await trackDiscoveredArtist(c.env, user.id, body.name);
  if (!res.ok) return c.json({ error: 'Could not find artist on MusicBrainz' }, 404);
  return c.json(res);
});

// --- NZ / AU Concerts Endpoints ---
app.get('/api/concerts', async (c) => {
  const user = c.get('user');
  const settings = await getUserSettings(c.env.DB, user.id, c.env);
  const reqCountry = (c.req.query('country') || '').trim().toUpperCase();
  const activeCountry: 'NZ' | 'AU' =
    reqCountry === 'AU' || reqCountry === 'NZ'
      ? reqCountry
      : (settings.concert_country || 'NZ').toUpperCase() === 'AU'
        ? 'AU'
        : 'NZ';
  const today = localDateIso(new Date(), settings.timezone);
  type ConcertRow = {
    id: string;
    title: string;
    matched_artists_json: string;
    lineup_text: string | null;
    venue: string;
    city: string;
    region: string;
    event_date: string;
    end_date?: string | null;
    event_time: string | null;
    ticket_url: string;
    source: string;
    image_url: string | null;
    genre: string | null;
    locked_fields_json?: string | null;
    watchlisted?: number;
    country?: string;
    custom_image_url?: string | null;
  };
  const mapConcertRow = (
    r: ConcertRow,
    artistGenres: Map<string, string>,
    userTrackedNames: Set<string>,
  ) => {
    const rawMatched = JSON.parse(r.matched_artists_json || '[]') as string[];
    const matchedArtists = rawMatched.filter((a) => userTrackedNames.has(a.trim().toLowerCase()));
    const inherited = matchedArtists
      .map((a) => artistGenres.get(a.trim().toLowerCase()))
      .filter((g): g is string => Boolean(g && g !== 'Other'));
    const stored = r.genre && r.genre !== 'Other' ? [r.genre] : [];
    const genres = [...new Set([...inherited, ...stored])];
    let city = activeCountry === 'AU' ? normalizeAuCity(r.city) : normalizeNzCity(r.city);
    let venue = r.venue;
    let region =
      r.city !== city
        ? activeCountry === 'AU'
          ? inferAuState(city)
          : inferNzRegion(city)
        : r.region;
    if (activeCountry === 'NZ' && r.source === 'valhalla') {
      const titleCity = inferNzCityFromText(r.title);
      if (titleCity && titleCity !== city) {
        city = titleCity;
        venue = /\bvalhalla\b/i.test(r.venue) ? `${titleCity} Venue` : r.venue;
        region = inferNzRegion(city);
      }
    }
    const effectiveImage = r.custom_image_url || r.image_url;
    return {
      id: r.id,
      title: r.title,
      matchedArtists,
      lineup: r.lineup_text || '',
      venue,
      city,
      region,
      date: r.event_date,
      endDate: r.end_date || null,
      time: r.event_time,
      ticketUrl: r.ticket_url,
      source: r.source,
      imageUrl: effectiveImage && !effectiveImage.endsWith('/') ? effectiveImage : null,
      hasCustomPoster: Boolean(r.custom_image_url),
      genre: genres[0] || r.genre || 'Other',
      genres,
      lockedFields: JSON.parse(r.locked_fields_json || '[]') as string[],
      watchlisted: Boolean(r.watchlisted),
    };
  };
  let [trackedRes, discoveryRes, artistGenreRes, djRes] = await Promise.all([
    c.env.DB.prepare(
      `SELECT c.*, uco.custom_image_url, COALESCE(uco.watchlisted, 0) AS watchlisted
       FROM concerts c
       LEFT JOIN user_concert_overrides uco ON uco.concert_id = c.id AND uco.user_id = ?
       WHERE c.hidden = 0 AND COALESCE(uco.hidden, 0) = 0
         AND c.country = ? AND COALESCE(c.end_date, c.event_date) >= ?
         AND (c.matched_artists_json != '[]' OR COALESCE(uco.watchlisted, 0) = 1 OR c.id LIKE 'festival:%')
       ORDER BY c.event_date ASC LIMIT 1000`,
    )
      .bind(user.id, activeCountry, today)
      .all<ConcertRow>(),
    c.env.DB.prepare(
      `SELECT c.*, uco.custom_image_url, COALESCE(uco.watchlisted, 0) AS watchlisted
       FROM concerts c
       LEFT JOIN user_concert_overrides uco ON uco.concert_id = c.id AND uco.user_id = ?
       WHERE c.hidden = 0 AND COALESCE(uco.hidden, 0) = 0
         AND c.country = ? AND COALESCE(c.end_date, c.event_date) >= ?
         AND c.matched_artists_json = '[]' AND COALESCE(uco.watchlisted, 0) = 0 AND c.id NOT LIKE 'festival:%'
       ORDER BY c.event_date ASC LIMIT 2500`,
    )
      .bind(user.id, activeCountry, today)
      .all<ConcertRow>(),
    c.env.DB.prepare(
      `SELECT a.name, a.aliases_json, a.genre
       FROM user_artists ua
       INNER JOIN artists a ON a.mbid = ua.artist_mbid
       WHERE ua.user_id = ? AND ua.active = 1`,
    )
      .bind(user.id)
      .all<{ name: string; aliases_json: string | null; genre: string | null }>()
      .catch(() => ({ results: [] as Array<{ name: string; aliases_json: string | null; genre: string | null }> })),
    c.env.DB.prepare(
      `SELECT d.name, d.aliases_json
       FROM user_dj_artists ud
       INNER JOIN dj_artists d ON d.id = ud.dj_id
       WHERE ud.user_id = ? AND ud.active = 1`,
    )
      .bind(user.id)
      .all<{ name: string; aliases_json: string | null }>()
      .catch(() => ({ results: [] as Array<{ name: string; aliases_json: string | null }> })),
  ]);

  // Auto-hydrate an empty country (e.g. first AU or NZ user) once via the central JSON feed
  if (trackedRes.results.length === 0 && discoveryRes.results.length === 0) {
    const configuredFeedUrl =
      (await getSettingValue(c.env.DB, 'concerts_feed_url')) || c.env.CONCERTS_FEED_URL || '';
    if (configuredFeedUrl.trim()) {
      const batch = activeCountry === 'AU' ? 'concerts_au_aggregators' : 'concerts_nz_aggregators';
      await runConcertsSync(c.env, batch).catch(() => null);
      [trackedRes, discoveryRes] = await Promise.all([
        c.env.DB.prepare(
          `SELECT c.*, uco.custom_image_url, COALESCE(uco.watchlisted, 0) AS watchlisted
           FROM concerts c
           LEFT JOIN user_concert_overrides uco ON uco.concert_id = c.id AND uco.user_id = ?
           WHERE c.hidden = 0 AND COALESCE(uco.hidden, 0) = 0
             AND c.country = ? AND COALESCE(c.end_date, c.event_date) >= ?
             AND (c.matched_artists_json != '[]' OR COALESCE(uco.watchlisted, 0) = 1 OR c.id LIKE 'festival:%')
           ORDER BY c.event_date ASC LIMIT 1000`,
        )
          .bind(user.id, activeCountry, today)
          .all<ConcertRow>(),
        c.env.DB.prepare(
          `SELECT c.*, uco.custom_image_url, COALESCE(uco.watchlisted, 0) AS watchlisted
           FROM concerts c
           LEFT JOIN user_concert_overrides uco ON uco.concert_id = c.id AND uco.user_id = ?
           WHERE c.hidden = 0 AND COALESCE(uco.hidden, 0) = 0
             AND c.country = ? AND COALESCE(c.end_date, c.event_date) >= ?
             AND c.matched_artists_json = '[]' AND COALESCE(uco.watchlisted, 0) = 0 AND c.id NOT LIKE 'festival:%'
           ORDER BY c.event_date ASC LIMIT 2500`,
        )
          .bind(user.id, activeCountry, today)
          .all<ConcertRow>(),
      ]);
    }
  }
  const artistGenres = new Map<string, string>();
  const userTrackedNames = new Set<string>();
  for (const a of artistGenreRes.results) {
    const key = a.name.trim().toLowerCase();
    userTrackedNames.add(key);
    if (a.genre && a.genre !== 'Other') artistGenres.set(key, a.genre);
    if (a.aliases_json && a.aliases_json !== '[]') {
      try {
        for (const al of JSON.parse(a.aliases_json) as string[]) {
          if (al?.trim()) userTrackedNames.add(al.trim().toLowerCase());
        }
      } catch {
        // ignore
      }
    }
  }
  for (const dj of djRes.results) {
    const key = dj.name.trim().toLowerCase();
    userTrackedNames.add(key);
    if (!artistGenres.has(key)) artistGenres.set(key, 'Electronic / DnB');
    if (dj.aliases_json && dj.aliases_json !== '[]') {
      try {
        for (const al of JSON.parse(dj.aliases_json) as string[]) {
          if (al?.trim()) userTrackedNames.add(al.trim().toLowerCase());
        }
      } catch {
        // ignore
      }
    }
  }
  const results = [...trackedRes.results, ...discoveryRes.results].sort((a, b) =>
    a.event_date.localeCompare(b.event_date),
  );

  // Read-time dedupe for any pre-existing same-date/same-city duplicates (e.g. Cancer Bats (Canada) vs (CAN),
  // CRUZE CONTROL Totara St vs Totara Street) without requiring manual DB cleanup.
  const mapped = results.map((r) => mapConcertRow(r, artistGenres, userTrackedNames));
  const seenByTitleCityDate = new Map<string, (typeof mapped)[number]>();
  const seenByFestivalId = new Map<string, (typeof mapped)[number]>();
  const dedupedConcerts: Array<(typeof mapped)[number]> = [];
  const concertPriority = (item: (typeof mapped)[number]): number =>
    (item.watchlisted ? 100 : 0) +
    item.matchedArtists.length * 20 +
    (/\b(?:new\s+venue|venue\s+upgrade)\b/i.test(item.title) ? 15 : 0) -
    (/\bvenue\s+change\b/i.test(item.title) ? 15 : 0) +
    (item.lockedFields.length > 0 ? 10 : 0) +
    (item.genre && item.genre !== 'Other' ? 4 : 0) +
    (item.imageUrl ? 2 : 0) -
    (/\bvenue$/i.test(item.venue) ? 5 : 0);

  const mergeLineupStrings = (a: string, b: string, title: string): string => {
    const titleNorm = title.trim().toLowerCase();
    const parts = new Map<string, string>();
    for (const raw of [a, b]) {
      if (!raw) continue;
      for (const piece of raw.split(/\s*[,|·]\s*/)) {
        const trimmed = piece.trim();
        const key = trimmed.toLowerCase();
        if (!trimmed || trimmed.length < 2 || key === titleNorm) continue;
        if (!parts.has(key)) parts.set(key, trimmed);
      }
    }
    return [...parts.values()].join(', ').slice(0, 2000);
  };

  for (const item of mapped) {
    const festInfo = item.id.startsWith('festival:')
      ? { id: item.id, festivalTitle: item.title, performer: null as string | null }
      : extractFestivalInfo(item.title, item.date, item.city);

    if (festInfo) {
      const existing = seenByFestivalId.get(festInfo.id);
      if (!existing) {
        dedupedConcerts.push(item);
        seenByFestivalId.set(festInfo.id, item);
        continue;
      }
      const existingCanon = existing.id.startsWith('festival:');
      const itemCanon = item.id.startsWith('festival:');
      let primary = existing;
      if (itemCanon && !existingCanon) {
        primary = item;
      } else if (itemCanon === existingCanon) {
        const pDiff = concertPriority(item) - concertPriority(existing);
        if (pDiff > 0 || (pDiff === 0 && item.lineup.length > existing.lineup.length)) {
          primary = item;
        }
      }
      const secondary = primary === item ? existing : item;
      const mergedLineup =
        mergeLineupStrings(
          primary.lineup,
          [secondary.lineup, festInfo.performer || ''].filter(Boolean).join(', '),
          primary.title,
        ) || primary.lineup;
      const merged = {
        ...primary,
        date: primary.date <= secondary.date ? primary.date : secondary.date,
        lineup: mergedLineup,
        matchedArtists: [...new Set([...primary.matchedArtists, ...secondary.matchedArtists])].sort((a, b) =>
          a.localeCompare(b, undefined, { sensitivity: 'base' }),
        ),
        genres: [...new Set([...primary.genres, ...secondary.genres])],
        genre: primary.genre !== 'Other' ? primary.genre : secondary.genre,
        imageUrl: primary.imageUrl || secondary.imageUrl,
        watchlisted: Boolean(primary.watchlisted || secondary.watchlisted),
      };
      const idx = dedupedConcerts.indexOf(existing);
      if (idx >= 0) dedupedConcerts[idx] = merged;
      seenByFestivalId.set(festInfo.id, merged);
      continue;
    }

    const tk = concertTitleKey(item.title);
    const key = tk ? `${item.date}:${item.city.trim().toLowerCase()}:${tk}` : '';
    const existing = key ? seenByTitleCityDate.get(key) : undefined;
    if (!existing) {
      dedupedConcerts.push(item);
      if (key) seenByTitleCityDate.set(key, item);
      continue;
    }
    const primary = concertPriority(item) > concertPriority(existing) ? item : existing;
    const secondary = primary === item ? existing : item;
    const merged = {
      ...primary,
      matchedArtists: [...new Set([...primary.matchedArtists, ...secondary.matchedArtists])].sort((a, b) =>
        a.localeCompare(b, undefined, { sensitivity: 'base' }),
      ),
      genres: [...new Set([...primary.genres, ...secondary.genres])],
      genre: primary.genre !== 'Other' ? primary.genre : secondary.genre,
      imageUrl: primary.imageUrl || secondary.imageUrl,
      watchlisted: Boolean(primary.watchlisted || secondary.watchlisted),
    };
    const idx = dedupedConcerts.indexOf(existing);
    if (idx >= 0) dedupedConcerts[idx] = merged;
    if (key) seenByTitleCityDate.set(key, merged);
  }

  return c.json({
    today,
    concerts: dedupedConcerts,
  });
});

async function matchConcertArtistsFromDb(
  db: D1Database,
  concert: { title: string; lineup_text: string },
): Promise<{ matched: string[]; genreMap: Map<string, string> }> {
  const [artistsRes, djArtistsRes, bl] = await Promise.all([
    db.prepare('SELECT mbid, name, aliases_json, genre FROM artists WHERE active = 1').all<
      Pick<ArtistRow, 'mbid' | 'name'> & { aliases_json: string | null; genre: string | null }
    >(),
    db.prepare('SELECT id, name, aliases_json, mbid FROM dj_artists WHERE active = 1')
      .all<{ id: string; name: string; aliases_json: string; mbid: string | null }>()
      .catch(() => ({ results: [] })),
    getBlacklistSets(db),
  ]);
  const combined: Array<{ name: string; mbid: string }> = [...artistsRes.results];
  const seen = new Set(artistsRes.results.map((a) => a.name.trim().toLowerCase()));
  const aliasToCanonical = new Map<string, string>();
  const genreMap = new Map<string, string>();
  for (const a of artistsRes.results) {
    const canon = a.name.trim();
    if (a.genre && a.genre !== 'Other') genreMap.set(canon.toLowerCase(), a.genre);
    if (a.aliases_json && a.aliases_json !== '[]') {
      try {
        for (const rawAlias of JSON.parse(a.aliases_json) as string[]) {
          const alias = (rawAlias || '').trim();
          const aliasKey = alias.toLowerCase();
          if (alias.length >= 4 && !seen.has(aliasKey)) {
            seen.add(aliasKey);
            aliasToCanonical.set(aliasKey, canon);
            combined.push({ name: alias, mbid: a.mbid });
          }
        }
      } catch {
        // ignore invalid aliases JSON
      }
    }
  }
  for (const dj of djArtistsRes.results) {
    const canon = dj.name.trim();
    if (!canon) continue;
    const key = canon.toLowerCase();
    if (!genreMap.has(key)) genreMap.set(key, 'Electronic / DnB');
    const djMbid = dj.mbid || `dj:${dj.id}`;
    if (!seen.has(key)) {
      seen.add(key);
      combined.push({ name: canon, mbid: djMbid });
    }
    let aliases: string[] = [];
    try {
      aliases = JSON.parse(dj.aliases_json || '[]') as string[];
    } catch {
      aliases = [];
    }
    for (const rawAlias of aliases) {
      const alias = rawAlias.trim();
      const aliasKey = alias.toLowerCase();
      if (alias.length >= 4 && !seen.has(aliasKey)) {
        seen.add(aliasKey);
        aliasToCanonical.set(aliasKey, canon);
        combined.push({ name: alias, mbid: djMbid });
      }
    }
  }
  const raw = matchTrackedArtistsForConcert(concert, combined, bl.artistNames);
  const matched = [...new Set(raw.map((m) => aliasToCanonical.get(m.trim().toLowerCase()) || m))].sort((a, b) =>
    a.localeCompare(b, undefined, { sensitivity: 'base' }),
  );
  return { matched, genreMap };
}

async function rematchUpcomingConcertsForArtist(
  db: D1Database,
  canonicalName: string,
  aliases: string[],
  timezone: string,
): Promise<number> {
  const canon = canonicalName.trim();
  if (!canon) return 0;
  const today = localDateIso(new Date(), timezone);
  const candidates: Array<{ name: string; mbid: string }> = [{ name: canon, mbid: 'artist' }];
  for (const raw of aliases) {
    const cleaned = (raw || '').trim();
    if (cleaned.length >= 4 && cleaned.toLowerCase() !== canon.toLowerCase()) {
      candidates.push({ name: cleaned, mbid: 'artist' });
    }
  }

  const [{ results: concerts }, bl] = await Promise.all([
    db
      .prepare(
        'SELECT id, title, lineup_text, matched_artists_json, source, locked_fields_json FROM concerts WHERE hidden = 0 AND event_date >= ?',
      )
      .bind(today)
      .all<{
        id: string;
        title: string;
        lineup_text: string | null;
        matched_artists_json: string;
        source: string;
        locked_fields_json: string | null;
      }>(),
    getBlacklistSets(db),
  ]);

  const stmts: D1PreparedStatement[] = [];
  const canonLower = canon.toLowerCase();
  for (const row of concerts) {
    if (row.source === 'manual') continue;
    let locked: string[] = [];
    if (row.locked_fields_json) {
      try {
        locked = JSON.parse(row.locked_fields_json) as string[];
      } catch {
        locked = [];
      }
    }
    if (locked.includes('matched_artists_json')) continue;

    let currentMatched: string[] = [];
    try {
      currentMatched = JSON.parse(row.matched_artists_json || '[]') as string[];
    } catch {
      currentMatched = [];
    }
    if (currentMatched.some((m) => m.trim().toLowerCase() === canonLower)) continue;

    const hits = matchTrackedArtistsForConcert(
      { title: row.title, lineup_text: row.lineup_text || '' },
      candidates,
      bl.artistNames,
    );
    if (hits.length === 0) continue;

    const nextMatched = [...currentMatched, canon].sort((a, b) =>
      a.localeCompare(b, undefined, { sensitivity: 'base' }),
    );
    stmts.push(
      db.prepare('UPDATE concerts SET matched_artists_json = ? WHERE id = ?').bind(JSON.stringify(nextMatched), row.id),
    );
  }

  for (let i = 0; i < stmts.length; i += 40) {
    await db.batch(stmts.slice(i, i + 40));
  }
  return stmts.length;
}

app.post('/api/concerts', async (c) => {
  const user = c.get('user');
  if (!isAdminUser(user)) return c.json({ error: 'Admin access required to add global concerts' }, 403);
  const settings = await getUserSettings(c.env.DB, user.id, c.env);
  const body = await c.req.json<{
    title?: string;
    venue?: string;
    city?: string;
    region?: string;
    country?: string;
    date?: string;
    endDate?: string | null;
    time?: string | null;
    lineup?: string;
    ticketUrl?: string;
    imageUrl?: string | null;
    genre?: string;
    matchedArtists?: string[];
  }>();
  const title = (body.title || '').trim();
  const venue = (body.venue || '').trim();
  const date = (body.date || '').trim();
  if (!title || !venue || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return c.json({ error: 'Title, venue, and valid YYYY-MM-DD date are required.' }, 400);
  }
  const rawEndDate = (body.endDate || '').trim();
  const endDate = /^\d{4}-\d{2}-\d{2}$/.test(rawEndDate) && rawEndDate > date ? rawEndDate : null;
  const country: 'NZ' | 'AU' = (body.country || settings.concert_country || 'NZ').toUpperCase() === 'AU' ? 'AU' : 'NZ';
  const defaultCity = settings.concert_city || (country === 'AU' ? 'Sydney' : 'Auckland');
  const city = (body.city || defaultCity).trim() || defaultCity;
  const region =
    (body.region || '').trim() || (country === 'AU' ? inferAuState(city) : inferNzRegion(city));
  const time = body.time && body.time.trim() ? body.time.trim() : null;
  const lineup = (body.lineup || '').trim() || title;
  const ticketUrl = (body.ticketUrl || '').trim();
  const imageUrl = body.imageUrl && body.imageUrl.trim() ? body.imageUrl.trim() : null;
  const matchRes = await matchConcertArtistsFromDb(c.env.DB, { title, lineup_text: lineup });
  const matchedArtists = Array.isArray(body.matchedArtists)
    ? body.matchedArtists.map((a) => a.trim()).filter(Boolean)
    : matchRes.matched;
  const inheritedGenres = [
    ...new Set(
      matchedArtists
        .map((a) => matchRes.genreMap.get(a.trim().toLowerCase()))
        .filter((g): g is string => Boolean(g && g !== 'Other')),
    ),
  ];
  const explicitGenre = (body.genre || '').trim();
  const genre =
    explicitGenre && explicitGenre !== 'Other'
      ? explicitGenre
      : inferConcertGenre(title, null, inheritedGenres[0] || null);
  const genres = [...new Set([...inheritedGenres, ...(genre && genre !== 'Other' ? [genre] : [])])];
  const id = `manual:${concertDedupeId(date, venue, title)}:${crypto.randomUUID().slice(0, 6)}`;
  const lockedFields = [...ALL_CONCERT_LOCK_FIELDS];

  await c.env.DB.prepare(
    `INSERT INTO concerts (
      id, title, matched_artists_json, lineup_text, venue, city, region,
      event_date, end_date, event_time, ticket_url, source, image_url, genre, locked_fields_json, country
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'manual', ?, ?, ?, ?)`,
  )
    .bind(
      id,
      title,
      JSON.stringify(matchedArtists),
      lineup.slice(0, 2000),
      venue,
      city,
      region,
      date,
      endDate,
      time,
      ticketUrl,
      imageUrl,
      genre,
      JSON.stringify(lockedFields),
      country,
    )
    .run();

  return c.json({
    ok: true,
    concert: {
      id,
      title,
      matchedArtists,
      lineup: lineup.slice(0, 2000),
      venue,
      city,
      region,
      date,
      endDate,
      time,
      ticketUrl,
      source: 'manual',
      imageUrl,
      genre,
      genres,
      lockedFields,
      watchlisted: false,
    },
  });
});

app.post('/api/concerts/:id/watchlist', async (c) => {
  const user = c.get('user');
  const id = decodeURIComponent(c.req.param('id'));
  const body = await c.req.json<{ watchlisted?: boolean }>().catch(() => ({} as { watchlisted?: boolean }));
  const nextVal = body.watchlisted ? 1 : 0;
  await c.env.DB.prepare(
    `INSERT INTO user_concert_overrides (user_id, concert_id, watchlisted, updated_at)
     VALUES (?, ?, ?, datetime('now'))
     ON CONFLICT(user_id, concert_id) DO UPDATE SET
       watchlisted = excluded.watchlisted,
       updated_at = datetime('now')`,
  )
    .bind(user.id, id, nextVal)
    .run();
  return c.json({ ok: true, watchlisted: Boolean(nextVal) });
});

app.post('/api/concerts/:id/poster', async (c) => {
  const user = c.get('user');
  const id = decodeURIComponent(c.req.param('id'));
  const body = await c.req
    .json<{ preferPortrait?: boolean }>()
    .catch(() => ({} as { preferPortrait?: boolean }));
  const existing = await c.env.DB.prepare(
    'SELECT id, ticket_url, image_url, locked_fields_json FROM concerts WHERE id = ?',
  )
    .bind(id)
    .first<{
      id: string;
      ticket_url: string | null;
      image_url: string | null;
      locked_fields_json: string | null;
    }>();
  if (!existing) return c.json({ error: 'Concert not found' }, 404);

  if (isAdminUser(user)) {
    let locks: string[] = [];
    try {
      locks = JSON.parse(existing.locked_fields_json || '[]') as string[];
    } catch {
      locks = [];
    }
    if (locks.includes('image_url')) {
      return c.json({ ok: true, imageUrl: existing.image_url, upgraded: false, isPortrait: false });
    }
  }

  if (!isSafeExternalPosterUrl(existing.ticket_url)) {
    return c.json({ ok: true, imageUrl: existing.image_url, upgraded: false, isPortrait: false });
  }

  try {
    const targetUrl = existing.ticket_url!.trim();
    const res = await fetch(targetUrl, {
      redirect: 'follow',
      signal: AbortSignal.timeout(6000),
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      },
    });
    if (!res.ok) {
      return c.json({ ok: true, imageUrl: existing.image_url, upgraded: false, isPortrait: false });
    }
    const html = (await res.text()).slice(0, 250_000);
    const candidate = extractBestPosterFromHtml(html, targetUrl, {
      preferPortrait: Boolean(body.preferPortrait),
    });
    if (candidate && candidate.url !== existing.image_url) {
      if (isAdminUser(user)) {
        await c.env.DB.prepare('UPDATE concerts SET image_url = ? WHERE id = ?')
          .bind(candidate.url, id)
          .run();
      } else {
        await c.env.DB.prepare(
          `INSERT INTO user_concert_overrides (user_id, concert_id, custom_image_url, updated_at)
           VALUES (?, ?, ?, datetime('now'))
           ON CONFLICT(user_id, concert_id) DO UPDATE SET
             custom_image_url = excluded.custom_image_url,
             updated_at = datetime('now')`,
        )
          .bind(user.id, id, candidate.url)
          .run();
      }
      return c.json({
        ok: true,
        imageUrl: candidate.url,
        upgraded: true,
        isPortrait: candidate.isPortrait,
      });
    }
    return c.json({ ok: true, imageUrl: existing.image_url, upgraded: false, isPortrait: false });
  } catch {
    return c.json({ ok: true, imageUrl: existing.image_url, upgraded: false, isPortrait: false });
  }
});

app.patch('/api/concerts/:id', async (c) => {
  const user = c.get('user');
  const id = decodeURIComponent(c.req.param('id'));
  const existing = await c.env.DB.prepare('SELECT * FROM concerts WHERE id = ?')
    .bind(id)
    .first<{
      id: string;
      title: string;
      matched_artists_json: string;
      lineup_text: string | null;
      venue: string;
      city: string;
      region: string;
      event_date: string;
      end_date?: string | null;
      event_time: string | null;
      ticket_url: string;
      source: string;
      image_url: string | null;
      genre: string | null;
      locked_fields_json?: string | null;
      watchlisted?: number;
      country?: string;
    }>();
  if (!existing) return c.json({ error: 'Concert not found' }, 404);

  const body = await c.req.json<{
    title?: string;
    venue?: string;
    city?: string;
    region?: string;
    date?: string;
    endDate?: string | null;
    time?: string | null;
    lineup?: string;
    ticketUrl?: string;
    imageUrl?: string | null;
    genre?: string;
    matchedArtists?: string[];
    unlockAll?: boolean;
  }>();

  // Locked-in design: non-admin users can only override custom_image_url in user_concert_overrides
  if (!isAdminUser(user)) {
    const hasGlobalField =
      body.title !== undefined ||
      body.venue !== undefined ||
      body.city !== undefined ||
      body.region !== undefined ||
      body.date !== undefined ||
      body.endDate !== undefined ||
      body.time !== undefined ||
      body.lineup !== undefined ||
      body.ticketUrl !== undefined ||
      body.genre !== undefined ||
      body.matchedArtists !== undefined ||
      body.unlockAll !== undefined;
    if (hasGlobalField) {
      return c.json({ error: 'Admin access required to edit global concert details' }, 403);
    }
    const customImageUrl =
      body.imageUrl !== undefined
        ? body.imageUrl && body.imageUrl.trim()
          ? body.imageUrl.trim()
          : null
        : null;
    await c.env.DB.prepare(
      `INSERT INTO user_concert_overrides (user_id, concert_id, custom_image_url, updated_at)
       VALUES (?, ?, ?, datetime('now'))
       ON CONFLICT(user_id, concert_id) DO UPDATE SET
         custom_image_url = excluded.custom_image_url,
         updated_at = datetime('now')`,
    )
      .bind(user.id, id, customImageUrl)
      .run();
    const override = await c.env.DB.prepare(
      'SELECT custom_image_url, watchlisted FROM user_concert_overrides WHERE user_id = ? AND concert_id = ?',
    )
      .bind(user.id, id)
      .first<{ custom_image_url: string | null; watchlisted: number }>();
    return c.json({
      ok: true,
      concert: {
        id: existing.id,
        title: existing.title,
        matchedArtists: JSON.parse(existing.matched_artists_json || '[]') as string[],
        lineup: existing.lineup_text || '',
        venue: existing.venue,
        city: existing.city,
        region: existing.region,
        date: existing.event_date,
        endDate: existing.end_date || null,
        time: existing.event_time,
        ticketUrl: existing.ticket_url,
        source: existing.source,
        imageUrl: override?.custom_image_url || existing.image_url,
        hasCustomPoster: Boolean(override?.custom_image_url),
        genre: existing.genre || 'Other',
        lockedFields: JSON.parse(existing.locked_fields_json || '[]') as string[],
        watchlisted: Boolean(override?.watchlisted),
      },
    });
  }

  if (body.unlockAll) {
    await c.env.DB.prepare("UPDATE concerts SET locked_fields_json = '[]' WHERE id = ?").bind(id).run();
    const adminOverride = await c.env.DB.prepare(
      'SELECT watchlisted FROM user_concert_overrides WHERE user_id = ? AND concert_id = ?',
    )
      .bind(user.id, id)
      .first<{ watchlisted: number }>();
    return c.json({
      ok: true,
      concert: {
        id: existing.id,
        title: existing.title,
        matchedArtists: JSON.parse(existing.matched_artists_json || '[]') as string[],
        lineup: existing.lineup_text || '',
        venue: existing.venue,
        city: existing.city,
        region: existing.region,
        date: existing.event_date,
        endDate: existing.end_date || null,
        time: existing.event_time,
        ticketUrl: existing.ticket_url,
        source: existing.source,
        imageUrl: existing.image_url,
        genre: existing.genre || 'Other',
        lockedFields: [],
        watchlisted: Boolean(adminOverride?.watchlisted),
      },
    });
  }

  let prevLocks: string[] = [];
  try {
    prevLocks = JSON.parse(existing.locked_fields_json || '[]') as string[];
  } catch {
    prevLocks = [];
  }
  const locks = new Set<string>(prevLocks);

  let prevMatched: string[] = [];
  try {
    prevMatched = JSON.parse(existing.matched_artists_json || '[]') as string[];
  } catch {
    prevMatched = [];
  }

  const nextTitle = body.title !== undefined ? body.title.trim() || existing.title : existing.title;
  const nextVenue = body.venue !== undefined ? body.venue.trim() || existing.venue : existing.venue;
  const nextCity = body.city !== undefined ? body.city.trim() || existing.city : existing.city;
  const nextRegion =
    body.region !== undefined
      ? body.region.trim() || existing.region
      : body.city !== undefined && nextCity !== existing.city
        ? existing.country === 'AU'
          ? inferAuState(nextCity)
          : inferNzRegion(nextCity)
        : existing.region;
  const nextDate =
    body.date !== undefined && /^\d{4}-\d{2}-\d{2}$/.test(body.date.trim()) ? body.date.trim() : existing.event_date;
  const nextEndDate =
    body.endDate !== undefined
      ? body.endDate && /^\d{4}-\d{2}-\d{2}$/.test(body.endDate.trim()) && body.endDate.trim() > nextDate
        ? body.endDate.trim()
        : null
      : existing.end_date || null;
  const nextTime =
    body.time !== undefined ? (body.time && body.time.trim() ? body.time.trim() : null) : existing.event_time;
  const nextTicketUrl = body.ticketUrl !== undefined ? body.ticketUrl.trim() : existing.ticket_url;
  const nextLineup = body.lineup !== undefined ? body.lineup.trim().slice(0, 2000) : existing.lineup_text || '';
  const nextImageUrl =
    body.imageUrl !== undefined
      ? body.imageUrl && body.imageUrl.trim()
        ? body.imageUrl.trim()
        : null
      : existing.image_url;
  const nextGenre = body.genre !== undefined ? body.genre.trim() || 'Other' : existing.genre || 'Other';

  if (nextTitle !== existing.title) locks.add('title');
  if (nextVenue !== existing.venue) locks.add('venue');
  if (nextCity !== existing.city) locks.add('city');
  if (nextRegion !== existing.region) locks.add('region');
  if (nextDate !== existing.event_date) locks.add('event_date');
  if (nextEndDate !== (existing.end_date || null)) locks.add('end_date');
  if (nextTime !== existing.event_time) locks.add('event_time');
  if (nextTicketUrl !== existing.ticket_url) locks.add('ticket_url');
  if (nextLineup !== (existing.lineup_text || '')) locks.add('lineup_text');
  if (nextImageUrl !== existing.image_url) locks.add('image_url');
  if (nextGenre !== (existing.genre || 'Other')) locks.add('genre');

  let nextMatched = prevMatched;
  let inheritedGenres: string[] = [];
  if (Array.isArray(body.matchedArtists)) {
    nextMatched = [...new Set(body.matchedArtists.map((a) => a.trim()).filter(Boolean))].sort((a, b) =>
      a.localeCompare(b, undefined, { sensitivity: 'base' }),
    );
    locks.add('matched_artists');
  } else if (nextTitle !== existing.title || nextLineup !== (existing.lineup_text || '')) {
    const matchRes = await matchConcertArtistsFromDb(c.env.DB, {
      title: nextTitle,
      lineup_text: nextLineup,
    });
    nextMatched = [...new Set([...prevMatched, ...matchRes.matched])].sort((a, b) =>
      a.localeCompare(b, undefined, { sensitivity: 'base' }),
    );
    inheritedGenres = [
      ...new Set(
        nextMatched
          .map((a) => matchRes.genreMap.get(a.trim().toLowerCase()))
          .filter((g): g is string => Boolean(g && g !== 'Other')),
      ),
    ];
    if (matchRes.matched.length > 0 && JSON.stringify(nextMatched) !== JSON.stringify(prevMatched)) {
      locks.add('matched_artists');
    }
  }
  const effectiveGenre =
    nextGenre !== 'Other' ? nextGenre : inheritedGenres[0] || inferConcertGenre(nextTitle, null, null);
  const genres = [...new Set([...inheritedGenres, ...(effectiveGenre !== 'Other' ? [effectiveGenre] : [])])];

  const lockedFields = [...locks];
  await c.env.DB.prepare(
    `UPDATE concerts SET
      title = ?, venue = ?, city = ?, region = ?, event_date = ?, end_date = ?, event_time = ?,
      ticket_url = ?, lineup_text = ?, matched_artists_json = ?, image_url = ?, genre = ?, locked_fields_json = ?
     WHERE id = ?`,
  )
    .bind(
      nextTitle,
      nextVenue,
      nextCity,
      nextRegion,
      nextDate,
      nextEndDate,
      nextTime,
      nextTicketUrl,
      nextLineup,
      JSON.stringify(nextMatched),
      nextImageUrl,
      effectiveGenre,
      JSON.stringify(lockedFields),
      id,
    )
    .run();

  const adminOverride = await c.env.DB.prepare(
    'SELECT watchlisted FROM user_concert_overrides WHERE user_id = ? AND concert_id = ?',
  )
    .bind(user.id, id)
    .first<{ watchlisted: number }>();

  return c.json({
    ok: true,
    concert: {
      id,
      title: nextTitle,
      matchedArtists: nextMatched,
      lineup: nextLineup,
      venue: nextVenue,
      city: nextCity,
      region: nextRegion,
      date: nextDate,
      endDate: nextEndDate,
      time: nextTime,
      ticketUrl: nextTicketUrl,
      source: existing.source,
      imageUrl: nextImageUrl,
      genre: effectiveGenre,
      genres,
      lockedFields,
      watchlisted: Boolean(adminOverride?.watchlisted),
    },
  });
});

app.post('/api/concerts/:id/hide', async (c) => {
  const user = c.get('user');
  const id = decodeURIComponent(c.req.param('id'));
  if (isAdminUser(user)) {
    await c.env.DB.prepare('UPDATE concerts SET hidden = 1 WHERE id = ?').bind(id).run();
  } else {
    await c.env.DB.prepare(
      `INSERT INTO user_concert_overrides (user_id, concert_id, hidden, updated_at)
       VALUES (?, ?, 1, datetime('now'))
       ON CONFLICT(user_id, concert_id) DO UPDATE SET
         hidden = 1,
         updated_at = datetime('now')`,
    )
      .bind(user.id, id)
      .run();
  }
  return c.json({ ok: true });
});

app.post('/api/concerts/:id/unhide', async (c) => {
  const user = c.get('user');
  const id = decodeURIComponent(c.req.param('id'));
  if (isAdminUser(user)) {
    await c.env.DB.prepare('UPDATE concerts SET hidden = 0 WHERE id = ?').bind(id).run();
  } else {
    await c.env.DB.prepare(
      `INSERT INTO user_concert_overrides (user_id, concert_id, hidden, updated_at)
       VALUES (?, ?, 0, datetime('now'))
       ON CONFLICT(user_id, concert_id) DO UPDATE SET
         hidden = 0,
         updated_at = datetime('now')`,
    )
      .bind(user.id, id)
      .run();
  }
  return c.json({ ok: true });
});

// --- Listening History ---
app.get('/api/history', async (c) => {
  const user = c.get('user');
  const ratingsRes = await c.env.DB.prepare('SELECT * FROM ratings WHERE user_id = ? ORDER BY rated_at DESC')
    .bind(user.id)
    .all<RatingRow>();
  const releaseIds: string[] = [];
  const videoIds: string[] = [];
  const djSetIds: string[] = [];
  const bandSetIds: string[] = [];

  for (const row of ratingsRes.results) {
    if (row.item_id.startsWith('release:')) releaseIds.push(row.item_id.slice('release:'.length));
    else if (row.item_id.startsWith('video:')) videoIds.push(row.item_id.slice('video:'.length));
    else if (row.item_id.startsWith('djset:')) djSetIds.push(row.item_id.slice('djset:'.length));
    else if (row.item_id.startsWith('bandset:')) bandSetIds.push(row.item_id.slice('bandset:'.length));
  }

  const [releasesRows, videosRows, djSetsRows, bandSetsRows] = await Promise.all([
    fetchRowsByIds<ReleaseRow>(
      c.env.DB,
      'SELECT id, title, artist, release_date, type, is_appearance, appearance_track_count, cover_url, links_json, musicbrainz_url FROM releases WHERE id IN',
      releaseIds,
    ),
    fetchRowsByIds<VideoRow>(
      c.env.DB,
      'SELECT id, title, channel_name, matched_artists_json, published_at, thumbnail_url, url FROM videos WHERE id IN',
      videoIds,
    ),
    fetchRowsByIds<
      Pick<DjSetRow, 'id' | 'title' | 'channel_name' | 'all_artists_json' | 'published_at' | 'thumbnail_url' | 'url'>
    >(
      c.env.DB,
      'SELECT id, title, channel_name, all_artists_json, published_at, thumbnail_url, url FROM dj_sets WHERE id IN',
      djSetIds,
    ).catch(() => []),
    fetchRowsByIds<
      Pick<BandSetRow, 'id' | 'title' | 'channel_name' | 'matched_artists_json' | 'published_at' | 'thumbnail_url' | 'url'>
    >(
      c.env.DB,
      'SELECT id, title, channel_name, matched_artists_json, published_at, thumbnail_url, url FROM band_sets WHERE id IN',
      bandSetIds,
    ).catch(() => []),
  ]);

  const relMap = new Map(releasesRows.map((r) => [`release:${r.id}`, r]));
  const vidMap = new Map(videosRows.map((v) => [`video:${v.id}`, v]));
  const djSetMap = new Map(djSetsRows.map((s) => [`djset:${s.id}`, s]));
  const bandSetMap = new Map(bandSetsRows.map((s) => [`bandset:${s.id}`, s]));

  const items = ratingsRes.results.map((row) => {
    const snap = row.snapshot_json ? JSON.parse(row.snapshot_json) : null;
    const rel = relMap.get(row.item_id);
    const vid = vidMap.get(row.item_id);
    const djSet = djSetMap.get(row.item_id);
    const bandSet = bandSetMap.get(row.item_id);

    if (rel) {
      const links: ReleaseLinks = {
        ...buildFallbackLinks(rel.artist, rel.title),
        ...(JSON.parse(rel.links_json || '{}') as ReleaseLinks),
      };
      return {
        itemId: row.item_id,
        rating: row.rating,
        ratedAt: row.rated_at,
        title: rel.title,
        artist: rel.artist,
        type: rel.is_appearance ? 'Feature' : displayReleaseType(rel),
        releaseDate: rel.release_date,
        image: rel.cover_url,
        url: links.spotify || links.deezer || links.spotify_search || rel.musicbrainz_url || '',
      };
    }
    if (vid) {
      const matched: string[] = JSON.parse(vid.matched_artists_json || '[]');
      return {
        itemId: row.item_id,
        rating: row.rating,
        ratedAt: row.rated_at,
        title: vid.title,
        artist: matched.join(', ') || vid.channel_name,
        type: 'Music Video',
        releaseDate: vid.published_at.slice(0, 10),
        image: vid.thumbnail_url,
        url: vid.url,
      };
    }
    if (djSet) {
      const artists: string[] = JSON.parse(djSet.all_artists_json || '[]');
      return {
        itemId: row.item_id,
        rating: row.rating,
        ratedAt: row.rated_at,
        title: djSet.title,
        artist: artists.join(', ') || djSet.channel_name,
        type: 'DJ Set',
        releaseDate: djSet.published_at.slice(0, 10),
        image: djSet.thumbnail_url,
        url: djSet.url,
      };
    }
    if (bandSet) {
      const artists: string[] = JSON.parse(bandSet.matched_artists_json || '[]');
      return {
        itemId: row.item_id,
        rating: row.rating,
        ratedAt: row.rated_at,
        title: bandSet.title,
        artist: artists.join(', ') || bandSet.channel_name,
        type: 'Live Set',
        releaseDate: bandSet.published_at.slice(0, 10),
        image: bandSet.thumbnail_url,
        url: bandSet.url,
      };
    }
    return {
      itemId: row.item_id,
      rating: row.rating,
      ratedAt: row.rated_at,
      title: snap?.title || row.item_id,
      artist: snap?.artist || 'Unknown artist',
      type: snap?.type || 'Release',
      releaseDate: snap?.release_date || '',
      image: snap?.image || null,
      url: snap?.url || '',
    };
  });

  return c.json({ items });
});

// --- Instant Ratings ---
app.put('/api/ratings/:itemId', async (c) => {
  const user = c.get('user');
  const itemId = decodeURIComponent(c.req.param('itemId'));
  const body = await c.req.json<{ rating: number; snapshot?: Record<string, unknown> }>();
  const rating = Number(body.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    return c.json({ error: 'Rating must be 1–5' }, 400);
  }
  const now = new Date().toISOString();
  await c.env.DB.prepare(
    `INSERT INTO ratings (user_id, item_id, rating, rated_at, snapshot_json)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(user_id, item_id) DO UPDATE SET
       rating = excluded.rating,
       rated_at = excluded.rated_at,
       snapshot_json = COALESCE(excluded.snapshot_json, ratings.snapshot_json)`,
  )
    .bind(user.id, itemId, rating, now, body.snapshot ? JSON.stringify(body.snapshot) : null)
    .run();
  return c.json({ ok: true, itemId, rating, ratedAt: now });
});

app.delete('/api/ratings/:itemId', async (c) => {
  const user = c.get('user');
  const itemId = decodeURIComponent(c.req.param('itemId'));
  await c.env.DB.prepare('DELETE FROM ratings WHERE user_id = ? AND item_id = ?')
    .bind(user.id, itemId)
    .run();
  return c.json({ ok: true });
});

// --- Instant Hide / Unhide ---
app.post('/api/hide', async (c) => {
  const user = c.get('user');
  const body = await c.req.json<{ kind: 'release_id' | 'video_rejected'; value: string }>();
  if (!body.kind || !body.value) return c.json({ error: 'Missing kind or value' }, 400);
  await c.env.DB.prepare('INSERT OR IGNORE INTO blacklist (user_id, kind, value) VALUES (?, ?, ?)')
    .bind(user.id, body.kind, body.value)
    .run();
  return c.json({ ok: true });
});

app.post('/api/unhide', async (c) => {
  const user = c.get('user');
  const body = await c.req.json<{ kind: 'release_id' | 'video_rejected'; value: string }>();
  if (!body.kind || !body.value) return c.json({ error: 'Missing kind or value' }, 400);
  await c.env.DB.prepare('DELETE FROM blacklist WHERE user_id = ? AND kind = ? AND value = ?')
    .bind(user.id, body.kind, body.value)
    .run();
  return c.json({ ok: true });
});

// --- Manage Data ---
app.get('/api/manage', async (c) => {
  const user = c.get('user');
  const isAdmin = isAdminUser(user);
  const [settings, registrationMode, artistsRes, hiddenCountRow, vapidKeys] = await Promise.all([
    getUserSettings(c.env.DB, user.id, c.env),
    getRegistrationMode(c.env.DB),
    c.env.DB.prepare(
      `SELECT a.mbid, a.name, a.aliases_json, COALESCE(ua.lastfm_scrobbles, a.lastfm_scrobbles) AS lastfm_scrobbles,
              ua.manual_tracking, ua.active, a.mb_checked_at, a.deezer_checked_at,
              COALESCE(a.no_youtube_channel, 0) AS no_youtube_channel
       FROM user_artists ua
       INNER JOIN artists a ON a.mbid = ua.artist_mbid
       WHERE ua.user_id = ?
       ORDER BY a.name COLLATE NOCASE ASC`,
    )
      .bind(user.id)
      .all<ArtistRow>(),
    c.env.DB.prepare(
      "SELECT COUNT(*) AS c FROM blacklist WHERE user_id = ? AND kind IN ('release_id', 'video_rejected')",
    )
      .bind(user.id)
      .first<{ c: number }>(),
    ensureVapidKeys(c.env.DB),
  ]);

  let reviewVideosRes: { results: VideoRow[] } = { results: [] };
  let sourcesRes: { results: VideoSourceRow[] } = { results: [] };
  let syncRunsRes: { results: unknown[] } = { results: [] };
  let ytKeyVal: string | null = null;
  let tmKeyVal: string | null = null;

  if (isAdmin) {
    [reviewVideosRes, sourcesRes, syncRunsRes, ytKeyVal, tmKeyVal] = await Promise.all([
      c.env.DB.prepare("SELECT * FROM videos WHERE status = 'review' ORDER BY published_at DESC LIMIT 80").all<VideoRow>(),
      c.env.DB.prepare(
        `SELECT channel_id, handle, kind, artist_names_json, enabled, discovered, status, channel_name,
                CASE WHEN status = 'pending' THEN preview_json ELSE '[]' END AS preview_json,
                last_checked_at
         FROM video_sources
         ORDER BY CASE COALESCE(status, 'approved') WHEN 'pending' THEN 0 WHEN 'approved' THEN 1 ELSE 2 END,
                  COALESCE(last_checked_at, '') DESC`,
      ).all<VideoSourceRow>(),
      c.env.DB.prepare('SELECT * FROM sync_runs ORDER BY started_at DESC LIMIT 6').all(),
      getSettingValue(c.env.DB, 'youtube_api_key'),
      getSettingValue(c.env.DB, 'ticketmaster_api_key'),
    ]);
  }

  return c.json({
    user,
    registrationMode: isAdmin ? registrationMode : undefined,
    settings,
    vapidPublicKey: c.env.VAPID_PUBLIC_KEY || vapidKeys.publicKey,
    hasYoutubeKey: isAdmin ? Boolean(c.env.YOUTUBE_API_KEY || ytKeyVal) : false,
    hasTicketmasterKey: isAdmin ? Boolean(tmKeyVal) : false,
    artists: artistsRes.results.map((a) => {
      let aliases: string[] = [];
      try {
        aliases = JSON.parse(a.aliases_json || '[]') as string[];
      } catch {
        aliases = [];
      }
      return { ...a, aliases };
    }),
    reviewVideos: reviewVideosRes.results.map((v) => ({
      id: v.id,
      title: v.title,
      channelName: v.channel_name,
      publishedAt: v.published_at,
      thumbnailUrl: v.thumbnail_url,
      url: v.url,
      matchedArtists: JSON.parse(v.matched_artists_json || '[]'),
      reason: v.reason,
    })),
    videoSources: sourcesRes.results.map((s) => {
      let artistNames: string[] = [];
      let preview: Array<{ videoId: string; title: string; publishedAt: string }> = [];
      try {
        artistNames = JSON.parse(s.artist_names_json || '[]');
      } catch {
        artistNames = [];
      }
      try {
        if (s.status === 'pending') {
          preview = JSON.parse(s.preview_json || '[]');
        }
      } catch {
        preview = [];
      }
      return {
        channelId: s.channel_id,
        handle: s.handle,
        kind: s.kind,
        artistNames,
        enabled: s.enabled === 1,
        discovered: s.discovered === 1,
        status: (s.status as 'pending' | 'approved' | 'rejected') || (s.enabled === 1 ? 'approved' : 'rejected'),
        channelName: s.channel_name || null,
        preview,
        lastCheckedAt: s.last_checked_at,
      };
    }),
    pendingChannels: sourcesRes.results
      .filter((s) => s.status === 'pending')
      .map((s) => {
        let artistNames: string[] = [];
        let preview: Array<{ videoId: string; title: string; publishedAt: string }> = [];
        try {
          artistNames = JSON.parse(s.artist_names_json || '[]');
        } catch {
          artistNames = [];
        }
        try {
          preview = JSON.parse(s.preview_json || '[]');
        } catch {
          preview = [];
        }
        return {
          channelId: s.channel_id,
          handle: s.handle,
          kind: s.kind,
          artistNames,
          enabled: s.enabled === 1,
          discovered: s.discovered === 1,
          status: 'pending' as const,
          channelName: s.channel_name || null,
          preview,
          lastCheckedAt: s.last_checked_at,
        };
      }),
    hiddenCount: hiddenCountRow?.c ?? 0,
    hiddenReleases: [],
    hiddenVideos: [],
    syncRuns: syncRunsRes.results,
  });
});

app.get('/api/manage/hidden', async (c) => {
  const user = c.get('user');
  const [hiddenReleasesRes, hiddenVideosRes] = await Promise.all([
    c.env.DB.prepare(
      `SELECT b.value AS id, r.title, r.artist, r.release_date
       FROM blacklist b
       LEFT JOIN releases r ON r.id = b.value
       WHERE b.user_id = ? AND b.kind = 'release_id'
       ORDER BY b.created_at DESC`,
    )
      .bind(user.id)
      .all(),
    c.env.DB.prepare(
      `SELECT b.value AS id, v.title, v.channel_name, v.published_at
       FROM blacklist b
       LEFT JOIN videos v ON v.id = b.value
       WHERE b.user_id = ? AND b.kind = 'video_rejected'
       ORDER BY b.created_at DESC
       LIMIT 100`,
    )
      .bind(user.id)
      .all(),
  ]);
  return c.json({
    hiddenReleases: hiddenReleasesRes.results,
    hiddenVideos: hiddenVideosRes.results,
  });
});

// --- Artist YouTube Channel Review & Manual Mapping (Admin Only) ---
app.post('/api/manage/video-sources/:channelId/review', async (c) => {
  if (!isAdminUser(c.get('user'))) return c.json({ error: 'Admin access required' }, 403);
  const channelId = decodeURIComponent(c.req.param('channelId'));
  const body = await c.req.json<{ action: 'approve' | 'reject' }>();
  if (body.action === 'approve') {
    await c.env.DB.prepare(
      "UPDATE video_sources SET status = 'approved', enabled = 1, last_checked_at = NULL WHERE channel_id = ?",
    )
      .bind(channelId)
      .run();
    return c.json({ ok: true, status: 'approved' });
  }
  if (body.action === 'reject') {
    const existing = await c.env.DB.prepare('SELECT artist_names_json FROM video_sources WHERE channel_id = ?')
      .bind(channelId)
      .first<{ artist_names_json: string }>();
    const stmts: D1PreparedStatement[] = [
      c.env.DB.prepare("UPDATE video_sources SET status = 'rejected', enabled = 0 WHERE channel_id = ?").bind(channelId),
      c.env.DB.prepare('DELETE FROM videos WHERE channel_id = ?').bind(channelId),
      c.env.DB.prepare('DELETE FROM band_sets WHERE channel_id = ?').bind(channelId),
    ];
    try {
      const names = JSON.parse(existing?.artist_names_json || '[]') as string[];
      for (const name of names) {
        if (name?.trim()) {
          stmts.push(
            c.env.DB.prepare('UPDATE artists SET yt_checked_at = NULL WHERE LOWER(name) = LOWER(?)').bind(name.trim()),
          );
        }
      }
    } catch {
      // ignore malformed JSON
    }
    await c.env.DB.batch(stmts);
    return c.json({ ok: true, status: 'rejected' });
  }
  return c.json({ error: 'action must be approve or reject' }, 400);
});

app.post('/api/manage/video-sources/preview', async (c) => {
  if (!isAdminUser(c.get('user'))) return c.json({ error: 'Admin access required' }, 403);
  const body = await c.req.json<{ query?: string }>().catch(() => ({ query: '' }));
  const query = (body.query || '').trim();
  if (!query) return c.json({ candidates: [], usedApi: false });
  const apiKey = await getYoutubeApiKey(c.env);
  const result = await previewYoutubeChannels(c.env, query, apiKey);
  return c.json(result);
});

app.post('/api/manage/video-sources/set-artist', async (c) => {
  if (!isAdminUser(c.get('user'))) return c.json({ error: 'Admin access required' }, 403);
  const body = await c.req.json<{
    kind?: 'artist' | 'label';
    artistName?: string;
    urlOrHandle: string;
    replaceChannelId?: string;
  }>();
  const kind = body.kind === 'label' ? 'label' : 'artist';
  let artistName = (body.artistName || '').trim();
  const urlOrHandle = (body.urlOrHandle || '').trim();
  if (!urlOrHandle || (kind === 'artist' && !artistName)) {
    return c.json({ error: kind === 'label' ? 'urlOrHandle is required' : 'artistName and urlOrHandle are required' }, 400);
  }
  if (kind === 'artist' && artistName) {
    const { results: allArtists } = await c.env.DB.prepare('SELECT name, aliases_json FROM artists').all<{
      name: string;
      aliases_json: string | null;
    }>();
    const qLower = artistName.toLowerCase();
    for (const a of allArtists) {
      if (a.name.trim().toLowerCase() === qLower) {
        artistName = a.name;
        break;
      }
      try {
        const aliases = JSON.parse(a.aliases_json || '[]') as string[];
        if (aliases.some((al) => al.trim().toLowerCase() === qLower)) {
          artistName = a.name;
          break;
        }
      } catch {
        // ignore
      }
    }
  }
  const apiKey = await getYoutubeApiKey(c.env);
  const resolved = await resolveYoutubeChannelHandle(urlOrHandle, apiKey);
  if (!resolved) {
    return c.json({ error: 'Could not resolve YouTube channel ID from that URL or handle' }, 400);
  }
  const rss = await fetchChannelRssUploadsWithStatus(resolved.channelId);
  const preview = rss.items.slice(0, 3).map((v) => ({
    videoId: v.videoId,
    title: v.title,
    publishedAt: v.publishedAt,
  }));

  const stmts: D1PreparedStatement[] = [];
  if (body.replaceChannelId && body.replaceChannelId !== resolved.channelId) {
    stmts.push(
      c.env.DB.prepare("UPDATE video_sources SET status = 'rejected', enabled = 0 WHERE channel_id = ?").bind(
        body.replaceChannelId,
      ),
    );
  }
  stmts.push(
    c.env.DB.prepare(
      `INSERT INTO video_sources (channel_id, handle, kind, artist_names_json, enabled, discovered, status, channel_name, preview_json, last_checked_at)
       VALUES (?, ?, ?, ?, 1, 0, 'approved', ?, ?, NULL)
       ON CONFLICT(channel_id) DO UPDATE SET
         handle = COALESCE(excluded.handle, video_sources.handle),
         kind = excluded.kind,
         artist_names_json = excluded.artist_names_json,
         enabled = 1,
         status = 'approved',
         channel_name = COALESCE(excluded.channel_name, video_sources.channel_name),
         preview_json = excluded.preview_json,
         last_checked_at = NULL`,
    ).bind(
      resolved.channelId,
      resolved.handle,
      kind,
      kind === 'label' ? '[]' : JSON.stringify([artistName]),
      rss.ok ? rss.channelName : null,
      JSON.stringify(preview),
    ),
  );
  if (kind === 'artist' && artistName) {
    stmts.push(
      c.env.DB.prepare('UPDATE artists SET no_youtube_channel = 0 WHERE LOWER(name) = LOWER(?)').bind(artistName),
    );
  }
  await c.env.DB.batch(stmts);
  return c.json({ ok: true, kind, channelId: resolved.channelId, channelName: rss.ok ? rss.channelName : null });
});

// --- Search & Add Artists (with instant ~2s scan!) ---
app.get('/api/search/artists', async (c) => {
  const q = (c.req.query('q') || '').trim();
  if (q.length < 2) return c.json({ artists: [] });
  const contact = c.env.MUSICBRAINZ_CONTACT || 'https://github.com/JamieAfterlife/new-music-releases';
  try {
    const artists = await searchMusicBrainzArtists(q, contact, 8);
    return c.json({ artists });
  } catch {
    return c.json(
      { error: 'MusicBrainz is busy right now — please try again in a few seconds' },
      503,
    );
  }
});

app.patch('/api/artists/:mbid/aliases', async (c) => {
  const user = c.get('user');
  if (!isAdminUser(user)) return c.json({ error: 'Admin access required' }, 403);
  const mbid = c.req.param('mbid');
  const body = await c.req.json<{ aliases?: string[] }>().catch(() => ({ aliases: [] }));
  const cleaned = [...new Set((body.aliases || []).map((a) => a.trim()).filter(Boolean))];
  await c.env.DB.prepare('UPDATE artists SET aliases_json = ? WHERE mbid = ?')
    .bind(JSON.stringify(cleaned), mbid)
    .run();
  const row = await c.env.DB.prepare('SELECT name FROM artists WHERE mbid = ?')
    .bind(mbid)
    .first<{ name: string }>();
  if (row?.name) {
    const settings = await getUserSettings(c.env.DB, user.id, c.env);
    await rematchUpcomingConcertsForArtist(c.env.DB, row.name, cleaned, settings.timezone).catch(() => 0);
  }
  return c.json({ ok: true, aliases: cleaned });
});

app.patch('/api/artists/:mbid/no-youtube', async (c) => {
  if (!isAdminUser(c.get('user'))) return c.json({ error: 'Admin access required' }, 403);
  const mbid = c.req.param('mbid');
  const body = await c.req.json<{ noYoutube?: boolean }>().catch(() => ({ noYoutube: true }));
  const val = body.noYoutube ? 1 : 0;
  await c.env.DB.prepare('UPDATE artists SET no_youtube_channel = ? WHERE mbid = ?')
    .bind(val, mbid)
    .run();
  return c.json({ ok: true, noYoutube: Boolean(val) });
});

app.post('/api/artists', async (c) => {
  const user = c.get('user');
  const body = await c.req.json<{ mbid: string; name: string; aliases?: string[] }>();
  if (!body.mbid || !body.name) return c.json({ error: 'mbid and name required' }, 400);

  const contact = c.env.MUSICBRAINZ_CONTACT || 'https://github.com/JamieAfterlife/new-music-releases';
  const existingRow = await c.env.DB.prepare('SELECT aliases_json FROM artists WHERE mbid = ?')
    .bind(body.mbid)
    .first<{ aliases_json: string | null }>();
  let existingAliases: string[] = [];
  if (existingRow?.aliases_json) {
    try {
      existingAliases = JSON.parse(existingRow.aliases_json) as string[];
    } catch {
      existingAliases = [];
    }
  }

  const incomingAliases =
    body.aliases !== undefined
      ? body.aliases
      : await fetchMusicBrainzArtistAliases(body.mbid, body.name, contact).catch(() => []);

  const nameLower = body.name.trim().toLowerCase();
  const seenAliases = new Set<string>();
  const mergedAliases: string[] = [];
  for (const raw of [...existingAliases, ...incomingAliases]) {
    const cleaned = (raw || '').trim();
    if (!cleaned) continue;
    const lower = cleaned.toLowerCase();
    if (lower === nameLower || seenAliases.has(lower)) continue;
    seenAliases.add(lower);
    mergedAliases.push(cleaned);
  }

  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO artists (mbid, name, aliases_json, manual_tracking, active)
       VALUES (?, ?, ?, 1, 1)
       ON CONFLICT(mbid) DO UPDATE SET active = 1, name = excluded.name, aliases_json = excluded.aliases_json`,
    ).bind(body.mbid, body.name, JSON.stringify(mergedAliases)),
    c.env.DB.prepare(
      `INSERT INTO user_artists (user_id, artist_mbid, manual_tracking, active)
       VALUES (?, ?, 1, 1)
       ON CONFLICT(user_id, artist_mbid) DO UPDATE SET active = 1, manual_tracking = 1`,
    ).bind(user.id, body.mbid),
    c.env.DB.prepare(
      "DELETE FROM blacklist WHERE user_id = ? AND kind IN ('artist_mbid', 'artist_name') AND (value = ? OR LOWER(value) = LOWER(?))",
    ).bind(user.id, body.mbid, body.name),
  ]);

  const artist = await c.env.DB.prepare('SELECT * FROM artists WHERE mbid = ?')
    .bind(body.mbid)
    .first<ArtistRow>();

  let found = 0;
  if (artist) {
    const res = await syncSingleArtist(c.env, artist);
    found = res.found;
  }
  const settings = await getUserSettings(c.env.DB, user.id, c.env);
  await rematchUpcomingConcertsForArtist(c.env.DB, body.name, mergedAliases, settings.timezone).catch(() => 0);
  return c.json({ ok: true, found, aliases: mergedAliases });
});

app.post('/api/artists/dedupe', async (c) => {
  if (!isAdminUser(c.get('user'))) return c.json({ error: 'Admin access required' }, 403);
  const { results } = await c.env.DB.prepare(
    'SELECT mbid, name, active, manual_tracking, lastfm_scrobbles FROM artists ORDER BY active DESC, COALESCE(lastfm_scrobbles, 0) DESC, manual_tracking DESC',
  ).all<Pick<ArtistRow, 'mbid' | 'name' | 'active' | 'manual_tracking' | 'lastfm_scrobbles'>>();

  const seen = new Set<string>();
  const toDelete: string[] = [];
  for (const a of results) {
    const key = a.name.trim().toLowerCase();
    if (seen.has(key)) {
      toDelete.push(a.mbid);
    } else {
      seen.add(key);
    }
  }

  for (let i = 0; i < toDelete.length; i += 40) {
    const batch = toDelete.slice(i, i + 40).map((mbid) => c.env.DB.prepare('DELETE FROM artists WHERE mbid = ?').bind(mbid));
    await c.env.DB.batch(batch);
  }
  return c.json({ ok: true, removed: toDelete.length });
});

app.patch('/api/artists/:mbid', async (c) => {
  const user = c.get('user');
  const mbid = c.req.param('mbid');
  const body = await c.req.json<{ active: boolean }>();
  const artist = await c.env.DB.prepare('SELECT name FROM artists WHERE mbid = ?')
    .bind(mbid)
    .first<{ name: string }>();
  if (!artist) return c.json({ error: 'Artist not found' }, 404);

  await c.env.DB.prepare(
    `INSERT INTO user_artists (user_id, artist_mbid, manual_tracking, active)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id, artist_mbid) DO UPDATE SET active = excluded.active, manual_tracking = excluded.manual_tracking`,
  )
    .bind(user.id, mbid, body.active ? 1 : 0, body.active ? 1 : 0)
    .run();

  if (body.active) {
    await c.env.DB.prepare(
      "DELETE FROM blacklist WHERE user_id = ? AND ((kind = 'artist_mbid' AND value = ?) OR (kind = 'artist_name' AND LOWER(value) = LOWER(?)))",
    )
      .bind(user.id, mbid, artist.name)
      .run();
  } else {
    await c.env.DB.batch([
      c.env.DB.prepare("INSERT OR IGNORE INTO blacklist (user_id, kind, value) VALUES (?, 'artist_mbid', ?)").bind(
        user.id,
        mbid,
      ),
      c.env.DB.prepare("INSERT OR IGNORE INTO blacklist (user_id, kind, value) VALUES (?, 'artist_name', ?)").bind(
        user.id,
        artist.name,
      ),
    ]);
  }
  await syncArtistActiveFlag(c.env.DB, mbid);
  return c.json({ ok: true });
});

// --- Video Review Queue (Admin Only) ---
app.post('/api/videos/:id/decision', async (c) => {
  if (!isAdminUser(c.get('user'))) return c.json({ error: 'Admin access required' }, 403);
  const id = c.req.param('id');
  const body = await c.req.json<{ decision: 'approve' | 'reject' }>();
  if (body.decision === 'approve') {
    await c.env.DB.batch([
      c.env.DB.prepare("UPDATE videos SET status = 'approved', reason = 'Approved in review queue' WHERE id = ?").bind(id),
      c.env.DB.prepare("INSERT OR IGNORE INTO blacklist (user_id, kind, value) VALUES ('__global__', 'video_approved', ?)").bind(id),
      c.env.DB.prepare("DELETE FROM blacklist WHERE user_id = '__global__' AND kind = 'video_rejected' AND value = ?").bind(id),
    ]);
  } else {
    await c.env.DB.batch([
      c.env.DB.prepare("UPDATE videos SET status = 'rejected' WHERE id = ?").bind(id),
      c.env.DB.prepare("INSERT OR IGNORE INTO blacklist (user_id, kind, value) VALUES ('__global__', 'video_rejected', ?)").bind(id),
    ]);
  }
  return c.json({ ok: true });
});

app.post('/api/videos/bulk-reject', async (c) => {
  if (!isAdminUser(c.get('user'))) return c.json({ error: 'Admin access required' }, 403);
  const body = await c.req.json<{ ids: string[] }>();
  const ids = (body.ids || []).slice(0, 100);
  if (ids.length === 0) return c.json({ ok: true });
  const stmts = ids.flatMap((id) => [
    c.env.DB.prepare("UPDATE videos SET status = 'rejected' WHERE id = ?").bind(id),
    c.env.DB.prepare("INSERT OR IGNORE INTO blacklist (user_id, kind, value) VALUES ('__global__', 'video_rejected', ?)").bind(id),
  ]);
  for (let i = 0; i < stmts.length; i += 40) {
    await c.env.DB.batch(stmts.slice(i, i + 40));
  }
  return c.json({ ok: true, rejected: ids.length });
});

// --- Per-User Settings ---
app.patch('/api/settings', async (c) => {
  const user = c.get('user');
  const body = await c.req.json<Record<string, string | number | boolean>>();
  const allowed = new Set([
    'feed_title',
    'timezone',
    'date_format',
    'preferred_streaming_service',
    'prefer_art_mode',
    'listenbrainz_username',
    'min_listenbrainz_listens',
    'lastfm_username',
    'min_lastfm_scrobbles',
    'lookback_days',
    'future_days',
    'exclude_various_artists',
    'include_appearances',
    'dj_sets_youtube_search_fallback',
    'dj_sets_min_duration_min',
    'concert_city',
    'concert_region',
    'concert_country',
  ]);
  const stmts: D1PreparedStatement[] = [];
  for (const [key, value] of Object.entries(body)) {
    if (!allowed.has(key)) continue;
    stmts.push(
      c.env.DB.prepare('INSERT OR REPLACE INTO user_settings (user_id, key, value) VALUES (?, ?, ?)').bind(
        user.id,
        key,
        String(value),
      ),
    );
  }
  if (stmts.length > 0) {
    await c.env.DB.batch(stmts);
    invalidateUserSettingsCache(c.env.DB, user.id);
  }
  const settings = await getUserSettings(c.env.DB, user.id, c.env);
  return c.json({ ok: true, settings });
});

// --- Update System API Keys (Admin Only) ---
app.patch('/api/secrets', async (c) => {
  if (!isAdminUser(c.get('user'))) return c.json({ error: 'Admin access required' }, 403);
  const body = await c.req.json<{
    youtubeApiKey?: string;
    ticketmasterApiKey?: string;
  }>();
  const stmts: D1PreparedStatement[] = [];
  if (typeof body.youtubeApiKey === 'string') {
    if (body.youtubeApiKey.trim()) {
      stmts.push(
        c.env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('youtube_api_key', ?)").bind(
          body.youtubeApiKey.trim(),
        ),
      );
    } else {
      stmts.push(c.env.DB.prepare("DELETE FROM settings WHERE key = 'youtube_api_key'"));
    }
  }
  if (typeof body.ticketmasterApiKey === 'string') {
    if (body.ticketmasterApiKey.trim()) {
      stmts.push(
        c.env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('ticketmaster_api_key', ?)").bind(
          body.ticketmasterApiKey.trim(),
        ),
      );
    } else {
      stmts.push(c.env.DB.prepare("DELETE FROM settings WHERE key = 'ticketmaster_api_key'"));
    }
  }
  if (stmts.length > 0) {
    await c.env.DB.batch(stmts);
    invalidateSettingsCache(c.env.DB);
  }
  return c.json({ ok: true });
});

// --- DJ Full Sets Tracker ---
app.get('/api/dj-sets', async (c) => {
  const user = c.get('user');
  const [settings, bl, hasYtKey, setsRes, djsRes, channelsRes, ratingsRes, artistsRes] = await Promise.all([
    getUserSettings(c.env.DB, user.id, c.env),
    getBlacklistSets(c.env.DB, user.id),
    getYoutubeApiKey(c.env).then((k) => Boolean(k)),
    c.env.DB.prepare('SELECT * FROM dj_sets WHERE hidden = 0 ORDER BY published_at DESC LIMIT 300').all<DjSetRow>(),
    c.env.DB.prepare(
      `SELECT d.*, ud.active AS user_active
       FROM user_dj_artists ud
       INNER JOIN dj_artists d ON d.id = ud.dj_id
       WHERE ud.user_id = ?
       ORDER BY LOWER(d.name) ASC`,
    )
      .bind(user.id)
      .all<DjArtistRow & { user_active: number }>(),
    c.env.DB.prepare('SELECT * FROM dj_channels ORDER BY LOWER(name) ASC').all<DjChannelRow>(),
    c.env.DB.prepare("SELECT item_id, rating FROM ratings WHERE user_id = ? AND item_id LIKE 'djset:%'")
      .bind(user.id)
      .all<{ item_id: string; rating: number }>(),
    c.env.DB.prepare(
      `SELECT a.name, a.aliases_json
       FROM user_artists ua
       INNER JOIN artists a ON a.mbid = ua.artist_mbid
       WHERE ua.user_id = ? AND ua.active = 1`,
    )
      .bind(user.id)
      .all<{ name: string; aliases_json: string | null }>()
      .catch(() => ({ results: [] })),
  ]);

  const ratingMap = new Map(ratingsRes.results.map((r) => [r.item_id, r.rating]));
  const userDjNames = new Set<string>();
  for (const d of djsRes.results) {
    if (!d.user_active) continue;
    if (d.name?.trim()) userDjNames.add(d.name.trim().toLowerCase());
    try {
      for (const al of JSON.parse(d.aliases_json || '[]') as string[]) {
        if (al?.trim()) userDjNames.add(al.trim().toLowerCase());
      }
    } catch {
      // ignore
    }
  }
  const userArtistNames = new Set<string>();
  for (const a of artistsRes.results) {
    if (a.name?.trim()) userArtistNames.add(a.name.trim().toLowerCase());
    try {
      for (const al of JSON.parse(a.aliases_json || '[]') as string[]) {
        if (al?.trim()) userArtistNames.add(al.trim().toLowerCase());
      }
    } catch {
      // ignore
    }
  }
  const openChannels = new Set(
    channelsRes.results
      .filter((ch) => ch.enabled && (ch.filter_mode === 'all' || ch.filter_mode === 'tracked_or_genres'))
      .map((ch) => ch.channel_id),
  );

  return c.json({
    sets: setsRes.results
      .filter((s) => !bl.djSetHidden.has(s.id))
      .filter((s) => {
        if (openChannels.has(s.channel_id)) return true;
        try {
          const matched = JSON.parse(s.matched_djs_json || '[]') as string[];
          return matched.some((n) => {
            const key = n.trim().toLowerCase();
            return userDjNames.has(key) || userArtistNames.has(key);
          });
        } catch {
          return false;
        }
      })
      .map((s) => formatDjSetRow(s, ratingMap.get(`djset:${s.id}`) || 0)),
    djs: djsRes.results.map((d) => ({
      id: d.id,
      name: d.name,
      aliases: JSON.parse(d.aliases_json || '[]') as string[],
      mbid: d.mbid,
      youtubeChannelId: d.youtube_channel_id,
      youtubeChannelName: d.youtube_channel_name,
      defaultGenres: JSON.parse(d.default_genres_json || '[]') as string[],
      active: Boolean(d.user_active),
      lastCheckedAt: d.last_checked_at,
    })),
    channels: channelsRes.results.map((ch) => ({
      channelId: ch.channel_id,
      name: ch.name,
      handle: ch.handle,
      kind: ch.kind,
      festivalBrand: ch.festival_brand,
      filterMode: ch.filter_mode,
      allowedGenres: JSON.parse(ch.allowed_genres_json || '[]') as string[],
      enabled: Boolean(ch.enabled),
      isStarter: Boolean(ch.is_starter),
      lastCheckedAt: ch.last_checked_at,
    })),
    starterCatalog: STARTER_DJ_CHANNELS.map((s) => ({
      key: s.key,
      name: s.name,
      handle: s.handle,
      kind: s.kind,
      festivalBrand: s.festival_brand,
      defaultFilterMode: s.default_filter_mode,
      defaultAllowedGenres: s.default_allowed_genres,
    })),
    taxonomy: DJ_GENRE_TAXONOMY,
    settings: {
      minDurationMin: settings.dj_sets_min_duration_min,
      searchFallbackEnabled: settings.dj_sets_youtube_search_fallback,
    },
    hasYoutubeKey: hasYtKey,
  });
});

app.post('/api/dj-sets/inspect', async (c) => {
  const body = await c.req.json<{ input: string }>();
  if (!body.input?.trim()) return c.json({ error: 'Input is required' }, 400);
  try {
    const preview = await inspectYoutubeInput(c.env, body.input);
    return c.json(preview);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : 'Failed to inspect input' }, 400);
  }
});

app.post('/api/dj-sets/smart-add', async (c) => {
  const user = c.get('user');
  const body = await c.req.json<{
    djs?: Array<{
      id?: string;
      name: string;
      aliases?: string[];
      mbid?: string | null;
      youtubeChannelId?: string | null;
      youtubeChannelName?: string | null;
      defaultGenres?: string[];
    }>;
    channel?: {
      channelId: string;
      name: string;
      handle?: string | null;
      kind?: string;
      festivalBrand?: string | null;
      filterMode?: DjChannelFilterMode;
      allowedGenres?: string[];
    } | null;
    saveVideo?: {
      id: string;
      title: string;
      channelName: string;
      channelId: string;
      publishedAt: string;
      thumbnailUrl?: string | null;
      url: string;
      description?: string;
      durationSeconds?: number | null;
      festival?: string | null;
      eventTitle?: string | null;
      stage?: string | null;
      genres?: string[];
      parentGenres?: string[];
      genreSource?: string;
      isB2b?: boolean;
      allArtists?: string[];
    } | null;
  }>();

  const stmts: D1PreparedStatement[] = [];
  const channelsToScan: string[] = [];

  for (const dj of body.djs || []) {
    if (!dj.name?.trim()) continue;
    const id =
      dj.id?.trim() ||
      dj.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') ||
      `dj-${Date.now()}`;
    stmts.push(
      c.env.DB.prepare(
        `INSERT INTO dj_artists (id, name, aliases_json, mbid, youtube_channel_id, youtube_channel_name, default_genres_json, active)
         VALUES (?, ?, ?, ?, ?, ?, ?, 1)
         ON CONFLICT(id) DO UPDATE SET
           active = 1,
           name = excluded.name,
           mbid = COALESCE(excluded.mbid, dj_artists.mbid),
           youtube_channel_id = COALESCE(excluded.youtube_channel_id, dj_artists.youtube_channel_id),
           youtube_channel_name = COALESCE(excluded.youtube_channel_name, dj_artists.youtube_channel_name),
           default_genres_json = CASE WHEN excluded.default_genres_json != '[]' THEN excluded.default_genres_json ELSE dj_artists.default_genres_json END`,
      ).bind(
        id,
        dj.name.trim(),
        JSON.stringify(dj.aliases || []),
        dj.mbid || null,
        dj.youtubeChannelId || null,
        dj.youtubeChannelName || null,
        JSON.stringify(dj.defaultGenres || []),
      ),
      c.env.DB.prepare(
        `INSERT INTO user_dj_artists (user_id, dj_id, active)
         VALUES (?, ?, 1)
         ON CONFLICT(user_id, dj_id) DO UPDATE SET active = 1`,
      ).bind(user.id, id),
    );
    if (dj.youtubeChannelId?.startsWith('UC')) channelsToScan.push(dj.youtubeChannelId);
  }

  if (body.channel?.channelId?.startsWith('UC') && isAdminUser(user)) {
    const ch = body.channel;
    stmts.push(
      c.env.DB.prepare(
        `INSERT INTO dj_channels (channel_id, name, handle, kind, festival_brand, filter_mode, allowed_genres_json, enabled)
         VALUES (?, ?, ?, ?, ?, ?, ?, 1)
         ON CONFLICT(channel_id) DO UPDATE SET
           enabled = 1,
           name = excluded.name,
           festival_brand = COALESCE(excluded.festival_brand, dj_channels.festival_brand),
           filter_mode = excluded.filter_mode,
           allowed_genres_json = excluded.allowed_genres_json`,
      ).bind(
        ch.channelId,
        ch.name.trim(),
        ch.handle || null,
        ch.kind || 'festival',
        ch.festivalBrand || null,
        ch.filterMode || 'tracked_djs',
        JSON.stringify(ch.allowedGenres || []),
      ),
    );
    channelsToScan.push(ch.channelId);
  }

  if (body.saveVideo?.id) {
    const v = body.saveVideo;
    const genres = v.genres || [];
    const parents = v.parentGenres || parentGenresFor(genres);
    stmts.push(
      c.env.DB.prepare(
        `INSERT INTO dj_sets (
          id, title, channel_name, channel_id, published_at, thumbnail_url, url, description,
          duration_seconds, matched_djs_json, all_artists_json, is_b2b, festival, event_title, stage,
          genres_json, parent_genres_json, genre_source, hidden
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
        ON CONFLICT(id) DO UPDATE SET hidden = 0`,
      ).bind(
        v.id,
        v.title,
        v.channelName,
        v.channelId || '',
        v.publishedAt || new Date().toISOString(),
        v.thumbnailUrl || null,
        v.url,
        (v.description || '').slice(0, 4000),
        v.durationSeconds ?? null,
        JSON.stringify((body.djs || []).map((d) => d.name)),
        JSON.stringify(v.allArtists || []),
        v.isB2b ? 1 : 0,
        v.festival || null,
        v.eventTitle || null,
        v.stage || null,
        JSON.stringify(genres),
        JSON.stringify(parents),
        v.genreSource || 'unknown',
      ),
    );
  }

  for (let i = 0; i < stmts.length; i += 35) {
    await c.env.DB.batch(stmts.slice(i, i + 35));
  }

  // Reclassify saved sets immediately so matched DJs and default genres stay accurate
  await reclassifyAllDjSets(c.env.DB).catch(() => 0);

  // Quick targeted RSS scan for newly added channels (capped to 4 channels to stay fast)
  let found = 0;
  if (channelsToScan.length > 0) {
    const res = await scanSpecificDjChannels(c.env, [...new Set(channelsToScan)].slice(0, 4)).catch(() => ({
      processed: 0,
      found: 0,
    }));
    found = res.found;
  }

  return c.json({ ok: true, found, addedDjs: (body.djs || []).length, addedChannel: Boolean(body.channel) });
});

app.post('/api/dj-sets/djs', async (c) => {
  const user = c.get('user');
  const body = await c.req.json<{
    name: string;
    aliases?: string[];
    youtubeChannelId?: string | null;
    defaultGenres?: string[];
  }>();
  if (!body.name?.trim()) return c.json({ error: 'Name is required' }, 400);
  const id =
    body.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || `dj-${Date.now()}`;
  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO dj_artists (id, name, aliases_json, youtube_channel_id, default_genres_json, active)
       VALUES (?, ?, ?, ?, ?, 1)
       ON CONFLICT(id) DO UPDATE SET
         active = 1,
         name = excluded.name,
         aliases_json = CASE WHEN excluded.aliases_json != '[]' THEN excluded.aliases_json ELSE dj_artists.aliases_json END,
         youtube_channel_id = COALESCE(excluded.youtube_channel_id, dj_artists.youtube_channel_id),
         default_genres_json = CASE WHEN excluded.default_genres_json != '[]' THEN excluded.default_genres_json ELSE dj_artists.default_genres_json END`,
    ).bind(
      id,
      body.name.trim(),
      JSON.stringify(body.aliases || []),
      body.youtubeChannelId || null,
      JSON.stringify(body.defaultGenres || []),
    ),
    c.env.DB.prepare(
      `INSERT INTO user_dj_artists (user_id, dj_id, active)
       VALUES (?, ?, 1)
       ON CONFLICT(user_id, dj_id) DO UPDATE SET active = 1`,
    ).bind(user.id, id),
  ]);
  await reclassifyAllDjSets(c.env.DB).catch(() => 0);
  const settings = await getUserSettings(c.env.DB, user.id, c.env);
  await rematchUpcomingConcertsForArtist(c.env.DB, body.name.trim(), body.aliases || [], settings.timezone).catch(
    () => 0,
  );
  return c.json({ ok: true, id });
});

app.patch('/api/dj-sets/djs/:id', async (c) => {
  const user = c.get('user');
  const id = c.req.param('id');
  const body = await c.req.json<{
    active?: boolean;
    aliases?: string[];
    defaultGenres?: string[];
    youtubeChannelId?: string | null;
  }>();
  const existing = await c.env.DB.prepare('SELECT * FROM dj_artists WHERE id = ?').bind(id).first<DjArtistRow>();
  if (!existing) return c.json({ error: 'DJ not found' }, 404);

  if (body.active !== undefined) {
    await c.env.DB.prepare(
      `INSERT INTO user_dj_artists (user_id, dj_id, active)
       VALUES (?, ?, ?)
       ON CONFLICT(user_id, dj_id) DO UPDATE SET active = excluded.active`,
    )
      .bind(user.id, id, body.active ? 1 : 0)
      .run();
    await syncDjArtistActiveFlag(c.env.DB, id);
  }

  const hasSharedEdit =
    body.aliases !== undefined || body.defaultGenres !== undefined || body.youtubeChannelId !== undefined;
  if (hasSharedEdit) {
    if (!isAdminUser(user)) {
      return c.json({ error: 'Admin access required to edit shared DJ metadata' }, 403);
    }
    await c.env.DB.prepare(
      `UPDATE dj_artists SET
        aliases_json = ?,
        default_genres_json = ?,
        youtube_channel_id = ?
       WHERE id = ?`,
    )
      .bind(
        body.aliases !== undefined ? JSON.stringify(body.aliases) : existing.aliases_json,
        body.defaultGenres !== undefined ? JSON.stringify(body.defaultGenres) : existing.default_genres_json,
        body.youtubeChannelId !== undefined ? body.youtubeChannelId : existing.youtube_channel_id,
        id,
      )
      .run();
  }

  if (body.defaultGenres !== undefined || body.aliases !== undefined || body.active !== undefined) {
    await reclassifyAllDjSets(c.env.DB).catch(() => 0);
  }
  const nextActive = body.active !== undefined ? body.active : Boolean(existing.active);
  if (nextActive) {
    let nextAliases: string[] = [];
    if (body.aliases !== undefined) {
      nextAliases = body.aliases;
    } else {
      try {
        nextAliases = JSON.parse(existing.aliases_json || '[]') as string[];
      } catch {
        nextAliases = [];
      }
    }
    const settings = await getUserSettings(c.env.DB, user.id, c.env);
    await rematchUpcomingConcertsForArtist(c.env.DB, existing.name, nextAliases, settings.timezone).catch(() => 0);
  }
  return c.json({ ok: true });
});

app.delete('/api/dj-sets/djs/:id', async (c) => {
  const user = c.get('user');
  const id = c.req.param('id');
  await c.env.DB.prepare('DELETE FROM user_dj_artists WHERE user_id = ? AND dj_id = ?')
    .bind(user.id, id)
    .run();
  await syncDjArtistActiveFlag(c.env.DB, id);
  if (isAdminUser(user)) {
    const remaining = await c.env.DB.prepare('SELECT 1 AS ok FROM user_dj_artists WHERE dj_id = ? LIMIT 1')
      .bind(id)
      .first<{ ok: number }>();
    if (!remaining) {
      await c.env.DB.prepare('DELETE FROM dj_artists WHERE id = ?').bind(id).run();
    }
  }
  await reclassifyAllDjSets(c.env.DB).catch(() => 0);
  return c.json({ ok: true });
});

app.post('/api/dj-sets/djs/:id/backfill', async (c) => {
  if (!isAdminUser(c.get('user'))) return c.json({ error: 'Admin access required' }, 403);
  const id = c.req.param('id');
  try {
    const res = await backfillDjSetsForArtist(c.env, id);
    return c.json({ ok: true, ...res });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : 'Backfill failed' }, 400);
  }
});

app.post('/api/dj-sets/channels/starter', async (c) => {
  if (!isAdminUser(c.get('user'))) return c.json({ error: 'Admin access required' }, 403);
  const body = await c.req.json<{ keys?: string[] }>().catch(() => ({} as { keys?: string[] }));
  const apiKey = await getYoutubeApiKey(c.env);
  const res = await seedStarterDjChannels(c.env.DB, body.keys, apiKey);
  return c.json({ ok: true, ...res });
});

app.patch('/api/dj-sets/channels/:channelId', async (c) => {
  if (!isAdminUser(c.get('user'))) return c.json({ error: 'Admin access required' }, 403);
  const channelId = c.req.param('channelId');
  const body = await c.req.json<{
    enabled?: boolean;
    filterMode?: DjChannelFilterMode;
    allowedGenres?: string[];
    festivalBrand?: string | null;
  }>();
  const existing = await c.env.DB.prepare('SELECT * FROM dj_channels WHERE channel_id = ?')
    .bind(channelId)
    .first<DjChannelRow>();
  if (!existing) return c.json({ error: 'Channel not found' }, 404);

  await c.env.DB.prepare(
    `UPDATE dj_channels SET
      enabled = ?,
      filter_mode = ?,
      allowed_genres_json = ?,
      festival_brand = ?
     WHERE channel_id = ?`,
  )
    .bind(
      body.enabled !== undefined ? (body.enabled ? 1 : 0) : existing.enabled,
      body.filterMode || existing.filter_mode,
      body.allowedGenres !== undefined ? JSON.stringify(body.allowedGenres) : existing.allowed_genres_json,
      body.festivalBrand !== undefined ? body.festivalBrand : existing.festival_brand,
      channelId,
    )
    .run();
  return c.json({ ok: true });
});

app.delete('/api/dj-sets/channels/:channelId', async (c) => {
  if (!isAdminUser(c.get('user'))) return c.json({ error: 'Admin access required' }, 403);
  const channelId = c.req.param('channelId');
  await c.env.DB.prepare('DELETE FROM dj_channels WHERE channel_id = ?').bind(channelId).run();
  return c.json({ ok: true });
});

app.post('/api/dj-sets/channels/:channelId/backfill', async (c) => {
  if (!isAdminUser(c.get('user'))) return c.json({ error: 'Admin access required' }, 403);
  const channelId = c.req.param('channelId');
  try {
    const res = await backfillDjSetsForChannel(c.env, channelId, 150);
    return c.json({ ok: true, ...res });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : 'Backfill failed' }, 400);
  }
});

app.post('/api/dj-sets/:id/hide', async (c) => {
  const user = c.get('user');
  const id = c.req.param('id');
  if (isAdminUser(user)) {
    await c.env.DB.prepare('UPDATE dj_sets SET hidden = 1 WHERE id = ?').bind(id).run();
  } else {
    await c.env.DB.prepare("INSERT OR IGNORE INTO blacklist (user_id, kind, value) VALUES (?, 'dj_set_hidden', ?)")
      .bind(user.id, id)
      .run();
  }
  return c.json({ ok: true });
});

app.post('/api/dj-sets/:id/unhide', async (c) => {
  const user = c.get('user');
  const id = c.req.param('id');
  if (isAdminUser(user)) {
    await c.env.DB.prepare('UPDATE dj_sets SET hidden = 0 WHERE id = ?').bind(id).run();
  } else {
    await c.env.DB.prepare("DELETE FROM blacklist WHERE user_id = ? AND kind = 'dj_set_hidden' AND value = ?")
      .bind(user.id, id)
      .run();
  }
  return c.json({ ok: true });
});

app.post('/api/dj-sets/reclassify', async (c) => {
  if (!isAdminUser(c.get('user'))) return c.json({ error: 'Admin access required' }, 403);
  const updated = await reclassifyAllDjSets(c.env.DB);
  return c.json({ ok: true, updated });
});

// --- Band Full Sets Tracker (Pro-Shot Live Concerts for tracked artists) ---
app.get('/api/band-sets', async (c) => {
  const user = c.get('user');
  const [bl, hasYtKey, setsRes, channelsRes, djsRes, artistsRes, ratingsRes] = await Promise.all([
    getBlacklistSets(c.env.DB, user.id),
    getYoutubeApiKey(c.env).then((k) => Boolean(k)),
    c.env.DB.prepare('SELECT * FROM band_sets WHERE hidden = 0 ORDER BY published_at DESC LIMIT 300').all<BandSetRow>(),
    c.env.DB.prepare('SELECT * FROM band_channels ORDER BY LOWER(name) ASC').all<BandChannelRow>(),
    c.env.DB.prepare(
      `SELECT d.name, d.aliases_json
       FROM user_dj_artists ud
       INNER JOIN dj_artists d ON d.id = ud.dj_id
       WHERE ud.user_id = ? AND ud.active = 1`,
    )
      .bind(user.id)
      .all<{ name: string; aliases_json: string }>()
      .catch(() => ({ results: [] })),
    c.env.DB.prepare(
      `SELECT a.name, a.aliases_json
       FROM user_artists ua
       INNER JOIN artists a ON a.mbid = ua.artist_mbid
       WHERE ua.user_id = ? AND ua.active = 1`,
    )
      .bind(user.id)
      .all<{ name: string; aliases_json: string | null }>()
      .catch(() => ({ results: [] })),
    c.env.DB.prepare("SELECT item_id, rating FROM ratings WHERE user_id = ? AND item_id LIKE 'bandset:%'")
      .bind(user.id)
      .all<{ item_id: string; rating: number }>(),
  ]);
  const djNamesLower = new Set<string>();
  for (const d of djsRes.results) {
    if (d.name?.trim()) djNamesLower.add(d.name.trim().toLowerCase());
    try {
      for (const a of JSON.parse(d.aliases_json || '[]') as string[]) {
        if (a?.trim()) djNamesLower.add(a.trim().toLowerCase());
      }
    } catch {
      // ignore
    }
  }
  const userArtistNames = new Set<string>();
  for (const a of artistsRes.results) {
    if (a.name?.trim()) userArtistNames.add(a.name.trim().toLowerCase());
    try {
      for (const al of JSON.parse(a.aliases_json || '[]') as string[]) {
        if (al?.trim()) userArtistNames.add(al.trim().toLowerCase());
      }
    } catch {
      // ignore
    }
  }
  const ratingMap = new Map(ratingsRes.results.map((r) => [r.item_id, r.rating]));

  const sets = setsRes.results
    .filter((s) => !bl.bandSetHidden.has(s.id))
    .map((s) => formatBandSetRow(s, ratingMap.get(`bandset:${s.id}`) || 0))
    .filter((s) => {
      if (s.matchedArtists.length === 0) return true;
      const nonDj = s.matchedArtists.filter((a) => !djNamesLower.has(a.trim().toLowerCase()));
      if (nonDj.length === 0) return false;
      return nonDj.some((a) => userArtistNames.has(a.trim().toLowerCase()));
    });

  return c.json({
    sets,
    channels: channelsRes.results.map((ch) => ({
      channelId: ch.channel_id,
      name: ch.name,
      handle: ch.handle,
      kind: ch.kind,
      festivalBrand: ch.festival_brand,
      enabled: Boolean(ch.enabled),
      isStarter: Boolean(ch.is_starter),
      lastCheckedAt: ch.last_checked_at,
    })),
    starterCatalog: STARTER_BAND_CHANNELS.map((s) => ({
      key: s.key,
      name: s.name,
      handle: s.handle,
      kind: s.kind,
      festivalBrand: s.festival_brand,
    })),
    hasYoutubeKey: hasYtKey,
  });
});

app.post('/api/band-sets/channels/starter', async (c) => {
  if (!isAdminUser(c.get('user'))) return c.json({ error: 'Admin access required' }, 403);
  const body = await c.req.json<{ keys?: string[] }>().catch(() => ({} as { keys?: string[] }));
  const apiKey = await getYoutubeApiKey(c.env);
  const res = await seedStarterBandChannels(c.env.DB, body.keys, apiKey);
  return c.json({ ok: true, ...res });
});

app.post('/api/band-sets/channels/add', async (c) => {
  if (!isAdminUser(c.get('user'))) return c.json({ error: 'Admin access required' }, 403);
  const body = await c.req.json<{ input: string; kind?: 'festival' | 'proshot' | 'session' }>();
  if (!body.input?.trim()) return c.json({ error: 'Channel URL or @handle required' }, 400);
  try {
    const res = await addBandChannelFromInput(c.env, body.input, body.kind || 'festival');
    return c.json({ ok: true, ...res });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : 'Failed to add channel' }, 400);
  }
});

app.post('/api/band-sets/inspect', async (c) => {
  const body = await c.req.json<{ input?: string }>().catch(() => ({ input: '' }));
  if (!body.input?.trim()) return c.json({ error: 'Paste a YouTube link or band name' }, 400);
  try {
    const preview = await inspectBandYoutubeInput(c.env, body.input);
    return c.json(preview);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : 'Could not inspect input' }, 400);
  }
});

app.post('/api/band-sets/commit', async (c) => {
  if (!isAdminUser(c.get('user'))) return c.json({ error: 'Admin access required' }, 403);
  const body = await c.req.json<Parameters<typeof commitBandSmartAdd>[1]>().catch(() => ({}));
  try {
    const res = await commitBandSmartAdd(c.env, body);
    return c.json({ ok: true, ...res });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : 'Could not save selection' }, 400);
  }
});

app.patch('/api/band-sets/channels/:channelId', async (c) => {
  if (!isAdminUser(c.get('user'))) return c.json({ error: 'Admin access required' }, 403);
  const channelId = c.req.param('channelId');
  const body = await c.req.json<{ enabled?: boolean; festivalBrand?: string | null }>();
  const existing = await c.env.DB.prepare('SELECT * FROM band_channels WHERE channel_id = ?')
    .bind(channelId)
    .first<BandChannelRow>();
  if (!existing) return c.json({ error: 'Channel not found' }, 404);
  await c.env.DB.prepare('UPDATE band_channels SET enabled = ?, festival_brand = ? WHERE channel_id = ?')
    .bind(
      body.enabled !== undefined ? (body.enabled ? 1 : 0) : existing.enabled,
      body.festivalBrand !== undefined ? body.festivalBrand : existing.festival_brand,
      channelId,
    )
    .run();
  return c.json({ ok: true });
});

app.delete('/api/band-sets/channels/:channelId', async (c) => {
  if (!isAdminUser(c.get('user'))) return c.json({ error: 'Admin access required' }, 403);
  const channelId = c.req.param('channelId');
  await c.env.DB.prepare('DELETE FROM band_channels WHERE channel_id = ?').bind(channelId).run();
  return c.json({ ok: true });
});

app.post('/api/band-sets/channels/:channelId/backfill', async (c) => {
  if (!isAdminUser(c.get('user'))) return c.json({ error: 'Admin access required' }, 403);
  const channelId = c.req.param('channelId');
  try {
    const res = await backfillBandSetsForChannel(c.env, channelId, 150);
    return c.json({ ok: true, ...res });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : 'Backfill failed' }, 400);
  }
});

app.post('/api/band-sets/:id/hide', async (c) => {
  const user = c.get('user');
  const id = c.req.param('id');
  if (isAdminUser(user)) {
    await c.env.DB.prepare('UPDATE band_sets SET hidden = 1 WHERE id = ?').bind(id).run();
  } else {
    await c.env.DB.prepare("INSERT OR IGNORE INTO blacklist (user_id, kind, value) VALUES (?, 'band_set_hidden', ?)")
      .bind(user.id, id)
      .run();
  }
  return c.json({ ok: true });
});

app.post('/api/band-sets/:id/unhide', async (c) => {
  const user = c.get('user');
  const id = c.req.param('id');
  if (isAdminUser(user)) {
    await c.env.DB.prepare('UPDATE band_sets SET hidden = 0 WHERE id = ?').bind(id).run();
  } else {
    await c.env.DB.prepare("DELETE FROM blacklist WHERE user_id = ? AND kind = 'band_set_hidden' AND value = ?")
      .bind(user.id, id)
      .run();
  }
  return c.json({ ok: true });
});

app.post('/api/band-sets/backfill', async (c) => {
  if (!isAdminUser(c.get('user'))) return c.json({ error: 'Admin access required' }, 403);
  const body = await c.req.json<{ artistName: string }>();
  if (!body.artistName?.trim()) return c.json({ error: 'Artist name required' }, 400);
  try {
    const res = await backfillBandSetsForArtist(c.env, body.artistName);
    return c.json({ ok: true, ...res });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : 'Backfill failed' }, 400);
  }
});

// --- On-Demand Sync Trigger (Option A: ListenBrainz for all users, global sweeps admin-only) ---
app.post('/api/sync', async (c) => {
  const user = c.get('user');
  type SyncJob =
    | 'musicbrainz'
    | 'deezer'
    | 'youtube'
    | 'listenbrainz'
    | 'concerts'
    | 'concerts_nz_aggregators'
    | 'concerts_nz_eventfinda'
    | 'concerts_nz_venues'
    | 'concerts_nz_promoters'
    | 'concerts_au_aggregators'
    | 'concerts_au_venues_east'
    | 'concerts_au_venues_tickets'
    | 'concerts_au_venues_other'
    | 'concerts_au_festivals'
    | 'concerts_au_promoters'
    | 'concerts_au_promoters_2'
    | 'concerts_au_promoters_indie'
    | 'discover_youtube'
    | 'dj_sets'
    | 'dj_sets_search'
    | 'band_sets';
  const body: { job?: SyncJob } = await c.req.json<{ job?: SyncJob }>().catch(() => ({}));
  if (body.job !== 'listenbrainz' && !isAdminUser(user)) {
    return c.json({ error: 'Admin access required for global sync jobs' }, 403);
  }
  const result = await runScheduledSync(c.env, body.job, body.job === 'listenbrainz' ? user.id : undefined);
  return c.json({ ok: true, ...result });
});

app.post('/api/push/test', async (c) => {
  const user = c.get('user');
  const res = await sendDropPushNotificationsToUser(
    c.env,
    user.id,
    'Test alert from DropSignal — push notifications are working!',
  );
  return c.json({ ok: true, ...res });
});

// --- Push Subscriptions (scoped by user_id) ---
app.post('/api/push/subscribe', async (c) => {
  const user = c.get('user');
  const body = await c.req.json<{ endpoint: string; keys: { p256dh: string; auth: string } }>();
  if (!body.endpoint || !body.keys?.p256dh || !body.keys?.auth) {
    return c.json({ error: 'Invalid subscription payload' }, 400);
  }
  await c.env.DB.prepare(
    'INSERT OR REPLACE INTO push_subscriptions (endpoint, user_id, p256dh, auth) VALUES (?, ?, ?, ?)',
  )
    .bind(body.endpoint, user.id, body.keys.p256dh, body.keys.auth)
    .run();
  return c.json({ ok: true });
});

app.delete('/api/push/subscribe', async (c) => {
  const user = c.get('user');
  const body = await c.req.json<{ endpoint: string }>();
  if (body.endpoint) {
    await c.env.DB.prepare('DELETE FROM push_subscriptions WHERE endpoint = ? AND user_id = ?')
      .bind(body.endpoint, user.id)
      .run();
  }
  return c.json({ ok: true });
});

// Fallback to static SPA assets
app.all('*', (c) => c.env.ASSETS.fetch(c.req.raw));

export default {
  fetch: app.fetch,
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(
      runScheduledSync(env).catch((err) => {
        console.error('Scheduled sync failed:', err);
      }),
    );
  },
};
