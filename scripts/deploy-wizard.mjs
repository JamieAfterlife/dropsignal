#!/usr/bin/env node
/**
 * Guided one-click Cloudflare Workers + D1 deploy wizard.
 * Handles Cloudflare login, D1 creation, wrangler.jsonc patching, migrations,
 * optional legacy data import, build, and live deployment.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';

function run(cmd) {
  console.log(`\n> ${cmd}`);
  return execSync(cmd, { stdio: 'inherit' });
}

function runCapture(cmd) {
  return execSync(cmd, { encoding: 'utf-8', stdio: ['inherit', 'pipe', 'pipe'] });
}

console.log('Step 1/5: Checking Cloudflare login...');
let loggedIn = false;
try {
  const whoami = runCapture('npx wrangler whoami');
  if (whoami && !/not authenticated|You are not logged in/i.test(whoami)) {
    loggedIn = true;
    console.log('Already signed in to Cloudflare!');
  }
} catch {
  loggedIn = false;
}

if (!loggedIn) {
  console.log('Opening your browser to sign in to Cloudflare (a free account works)...');
  run('npx wrangler login');
}

console.log('\nStep 2/5: Checking Cloudflare D1 database...');
const wranglerPath = path.resolve(process.cwd(), 'wrangler.jsonc');
let wranglerText = fs.readFileSync(wranglerPath, 'utf-8');

if (wranglerText.includes('local-dev-placeholder')) {
  console.log('Checking existing D1 databases...');
  let dbId = '';
  try {
    const listRaw = runCapture('npx wrangler d1 list --json');
    const dbs = JSON.parse(listRaw);
    const existing = Array.isArray(dbs) ? dbs.find((d) => d.name === 'dropsignal-db') : null;
    if (existing?.uuid) {
      dbId = existing.uuid;
      console.log(`Found existing D1 database "dropsignal-db": ${dbId}`);
    }
  } catch {
    // Ignore and create below
  }

  if (!dbId) {
    console.log('Creating D1 database "dropsignal-db"...');
    const output = runCapture('npx wrangler d1 create dropsignal-db');
    const uuidMatch = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i.exec(output);
    if (!uuidMatch) {
      console.error('Could not detect D1 database_id automatically. Output was:\n', output);
      process.exit(1);
    }
    dbId = uuidMatch[1];
  }

  wranglerText = wranglerText.replace('local-dev-placeholder', dbId);
  fs.writeFileSync(wranglerPath, wranglerText, 'utf-8');
  console.log(`Updated wrangler.jsonc with D1 database_id: ${dbId}`);
} else {
  console.log('D1 database_id already configured in wrangler.jsonc.');
}

console.log('\nStep 3/5: Applying database schema to production D1...');
run('npx wrangler d1 migrations apply dropsignal-db --remote -y');

console.log('\nStep 4/5: Checking if legacy data needs initial import...');
const preparedSql = path.resolve(process.cwd(), '.wrangler', 'legacy-import.sql');
if (fs.existsSync(preparedSql)) {
  let existingArtists = 0;
  try {
    const countRaw = runCapture(
      'npx wrangler d1 execute dropsignal-db --remote --json --command="SELECT COUNT(*) AS c FROM artists;"',
    );
    const parsed = JSON.parse(countRaw);
    existingArtists = Number(parsed?.[0]?.results?.[0]?.c || 0);
  } catch {
    existingArtists = 0;
  }
  if (existingArtists > 0) {
    console.log(`Remote D1 already has ${existingArtists} artists — skipping legacy import to preserve live data.`);
  } else {
    run('npx wrangler d1 execute dropsignal-db --remote -y --file=.wrangler/legacy-import.sql');
  }
} else {
  console.log('No .wrangler/legacy-import.sql found — skipping legacy import.');
}

console.log('\nStep 5/5: Building & deploying DropSignal live to Cloudflare Workers...');
run('npm run deploy');

console.log('\n===============================================================');
console.log('  DropSignal is LIVE! Open the *.workers.dev URL above in your');
console.log('  browser or Android phone to create your password & start!');
console.log('===============================================================');
