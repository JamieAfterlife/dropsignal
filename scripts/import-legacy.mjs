#!/usr/bin/env node
/**
 * Import legacy DropSignal v2 JSON files into Cloudflare D1 via generated SQL.
 * Usage:
 *   node scripts/import-legacy.mjs --source "<path-to-legacy-repo>" --local
 *   node scripts/import-legacy.mjs --source "<path-to-legacy-repo>" --remote
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

const args = process.argv.slice(2);
const isRemote = args.includes('--remote');
const sourceIdx = args.indexOf('--source');
const defaultLegacy = path.resolve(process.cwd(), 'legacy-export');
const sourceDir = sourceIdx !== -1 && args[sourceIdx + 1] ? path.resolve(args[sourceIdx + 1]) : defaultLegacy;

if (!fs.existsSync(sourceDir)) {
  console.error(`Source directory not found: ${sourceDir}`);
  console.error('Pass --source "<path-to-new-music-releases-clone>"');
  process.exit(1);
}

function readJson(filename, fallback) {
  const full = path.join(sourceDir, filename);
  if (!fs.existsSync(full)) return fallback;
  return JSON.parse(fs.readFileSync(full, 'utf-8'));
}

function sqlVal(v) {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : 'NULL';
  if (typeof v === 'boolean') return v ? '1' : '0';
  return `'${String(v).replace(/'/g, "''")}'`;
}

const lines = [];

// 1. Settings
const site = readJson('site.json', {});
const defaultSettings = {
  app_name: site.app_name || 'DropSignal',
  feed_title: site.feed_title || "Jamie's new music",
  timezone: site.timezone || 'Pacific/Auckland',
  lastfm_username: site.lastfm_username || '',
  min_lastfm_scrobbles: String(site.min_lastfm_scrobbles ?? 20),
  lookback_days: '45',
  future_days: '90',
  exclude_various_artists: 'true',
  include_appearances: 'true',
  rss_token: crypto.randomBytes(18).toString('hex'),
};
for (const [k, v] of Object.entries(defaultSettings)) {
  lines.push(
    `INSERT OR IGNORE INTO settings (key, value) VALUES (${sqlVal(k)}, ${sqlVal(String(v))});`,
  );
}

// 2. Artists
const artistsData = readJson('artists.json', { artists: [] });
const artists = artistsData.artists || [];
for (const a of artists) {
  if (!a.mbid || !a.name) continue;
  lines.push(
    `INSERT OR REPLACE INTO artists (mbid, name, spotify_id, lastfm_scrobbles, lastfm_user, manual_tracking, active) VALUES (${sqlVal(a.mbid)}, ${sqlVal(a.name)}, ${sqlVal(a.spotify_id || null)}, ${sqlVal(a.lastfm_scrobbles ?? null)}, ${sqlVal(a.lastfm_user || null)}, ${sqlVal(Boolean(a.manual_tracking))}, 1);`,
  );
}

// 3. Blacklist
const bl = readJson('blacklist.json', {});
for (const name of bl.artists || []) {
  lines.push(`INSERT OR IGNORE INTO blacklist (kind, value) VALUES ('artist_name', ${sqlVal(name)});`);
}
for (const mbid of bl.artist_mbids || []) {
  lines.push(`INSERT OR IGNORE INTO blacklist (kind, value) VALUES ('artist_mbid', ${sqlVal(mbid)});`);
}
for (const rgid of bl.release_ids || []) {
  lines.push(`INSERT OR IGNORE INTO blacklist (kind, value) VALUES ('release_id', ${sqlVal(rgid)});`);
}
for (const phrase of bl.title_contains || []) {
  lines.push(`INSERT OR IGNORE INTO blacklist (kind, value) VALUES ('title_contains', ${sqlVal(phrase)});`);
}

// 4. Aliases
const aliasesData = readJson('aliases.json', {});
for (const rec of aliasesData.artist_aliases || []) {
  if (!rec.source_name) continue;
  lines.push(
    `INSERT OR REPLACE INTO aliases (source_name, target_name, target_mbid, ignored) VALUES (${sqlVal(rec.source_name)}, ${sqlVal(rec.name || null)}, ${sqlVal(rec.mbid || null)}, 0);`,
  );
}
for (const ignored of aliasesData.ignored_sources || []) {
  lines.push(
    `INSERT OR REPLACE INTO aliases (source_name, target_name, target_mbid, ignored) VALUES (${sqlVal(ignored)}, NULL, NULL, 1);`,
  );
}

// 5. Video sources
const vsData = readJson('video_sources.json', { channels: [] });
const channels = vsData.channels || [];
for (const ch of channels) {
  const id = ch.channel_id || ch.handle;
  if (!id) continue;
  lines.push(
    `INSERT OR REPLACE INTO video_sources (channel_id, handle, kind, artist_names_json, enabled, discovered) VALUES (${sqlVal(id)}, ${sqlVal(ch.handle || null)}, ${sqlVal(ch.kind || 'artist')}, ${sqlVal(JSON.stringify(ch.artist_names || []))}, ${sqlVal(ch.enabled !== false)}, ${sqlVal(Boolean(ch.discovered))});`,
  );
}

// 6. Video decisions (store rejected/approved IDs in blacklist or videos stub)
const vd = readJson('video_decisions.json', {});
for (const vid of vd.rejected || []) {
  lines.push(`INSERT OR IGNORE INTO blacklist (kind, value) VALUES ('video_rejected', ${sqlVal(vid)});`);
}
for (const vid of vd.approved || []) {
  lines.push(`INSERT OR IGNORE INTO blacklist (kind, value) VALUES ('video_approved', ${sqlVal(vid)});`);
}
for (const chKey of vd.rejected_channels || []) {
  lines.push(`INSERT OR IGNORE INTO blacklist (kind, value) VALUES ('channel_rejected', ${sqlVal(chKey)});`);
}

// 7. Ratings
const ratingsData = readJson('ratings.json', { ratings: {} });
const ratingsEntries = Object.entries(ratingsData.ratings || {});
for (const [itemId, rec] of ratingsEntries) {
  if (!rec || !rec.rating) continue;
  const snapshot = rec.title
    ? JSON.stringify({
        id: itemId,
        title: rec.title,
        artist: rec.artist || '',
        type: rec.type || 'Release',
        release_date: rec.release_date || '',
        url: rec.url || '',
        image: rec.image || '',
      })
    : null;
  lines.push(
    `INSERT OR REPLACE INTO ratings (item_id, rating, rated_at, snapshot_json) VALUES (${sqlVal(itemId)}, ${sqlVal(Number(rec.rating))}, ${sqlVal(rec.rated_at || new Date().toISOString())}, ${sqlVal(snapshot)});`,
  );
}

const outSql = path.join(process.cwd(), '.wrangler', 'legacy-import.sql');
fs.mkdirSync(path.dirname(outSql), { recursive: true });
fs.writeFileSync(outSql, lines.join('\n') + '\n', 'utf-8');

console.log(
  `Prepared ${lines.length} SQL statements (${artists.length} artists, ${channels.length} video channels, ${ratingsEntries.length} ratings).`,
);

const flag = isRemote ? '--remote' : '--local';
console.log(`Executing against D1 (${flag})...`);
const relSql = '.wrangler/legacy-import.sql';
const wranglerBin = process.platform === 'win32' ? 'npx.cmd' : 'npx';
execFileSync(wranglerBin, ['wrangler', 'd1', 'execute', 'dropsignal-db', flag, `--file=${relSql}`], {
  stdio: 'inherit',
  shell: process.platform === 'win32',
});
console.log('Legacy import complete!');
