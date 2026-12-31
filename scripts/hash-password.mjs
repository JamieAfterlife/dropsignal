#!/usr/bin/env node
/**
 * Generate a PBKDF2-SHA256 password hash and random SESSION_SECRET for DropSignal.
 * Usage: node scripts/hash-password.mjs "your-password"
 */
import crypto from 'node:crypto';

const password = process.argv[2];
if (!password || password.length < 6) {
  console.error('Usage: node scripts/hash-password.mjs "<password (min 6 chars)>"');
  process.exit(1);
}

const salt = crypto.randomBytes(16).toString('hex');
const iterations = 100000;
const derived = crypto.pbkdf2Sync(password, salt, iterations, 32, 'sha256').toString('hex');
const sessionSecret = crypto.randomBytes(32).toString('hex');

console.log('\nAdd these to .dev.vars (local) or set via `npx wrangler secret put` (production):\n');
console.log(`APP_PASSWORD_HASH=pbkdf2$${iterations}$${salt}$${derived}`);
console.log(`SESSION_SECRET=${sessionSecret}`);
console.log('');
