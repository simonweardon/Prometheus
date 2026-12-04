const bcrypt = require('bcryptjs');

function rounds() {
  const n = Number(process.env.BCRYPT_ROUNDS || 12);
  return Number.isInteger(n) && n >= 4 && n <= 15 ? n : 12;
}

function provisionAdmin(db) {
  const email = String(process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD || '';
  const name = process.env.ADMIN_NAME || 'Simon';
  if (!email || !password) {
    const any = db.prepare('SELECT id FROM users LIMIT 1').get();
    if (!any) console.log('No admin user yet. Set ADMIN_EMAIL and ADMIN_PASSWORD.');
    return;
  }
  if (password.length < 12) {
    console.error('ADMIN_PASSWORD must be at least 12 characters. Admin was not created.');
    return;
  }
  const found = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
  if (found) return;
  const hash = bcrypt.hashSync(password, rounds());
  db.prepare('INSERT INTO users (email, password_hash, name, created_at) VALUES (?, ?, ?, ?)')
    .run(email, hash, name, new Date().toISOString());
  console.log(`Admin created: ${email}`);
}

module.exports = { provisionAdmin, rounds };
