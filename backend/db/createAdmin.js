const crypto = require('crypto');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const bcrypt = require('bcryptjs');
const { openDatabase, migrate } = require('./database');
const { rounds } = require('./adminUser');

const email = String(process.argv[2] || '').trim().toLowerCase();
let password = process.argv[3] || '';
const name = process.argv[4] || 'Simon';
let generated = false;

if (!email) {
  console.error('Usage: npm run create-admin -- you@example.com [password] [name]');
  process.exit(1);
}
if (!password) {
  password = crypto.randomBytes(18).toString('base64url');
  generated = true;
}
if (password.length < 12) {
  console.error('Password must be at least 12 characters.');
  process.exit(1);
}

const dataDir = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const dbPath = process.env.DB_PATH || path.join(dataDir, 'portal.db');
const db = openDatabase(dbPath);
migrate(db);
const hash = bcrypt.hashSync(password, rounds());
const now = new Date().toISOString();
const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
if (existing) {
  db.prepare('UPDATE users SET password_hash = ?, name = ? WHERE id = ?').run(hash, name, existing.id);
  console.log(`Password reset for ${email}`);
} else {
  db.prepare('INSERT INTO users (email, password_hash, name, created_at) VALUES (?, ?, ?, ?)').run(email, hash, name, now);
  console.log(`Admin created: ${email}`);
}
if (generated) console.log(`Password (shown once): ${password}`);
db.close();
