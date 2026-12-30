const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { rounds } = require('../db/adminUser');

const SETUP_MS = 7 * 24 * 60 * 60 * 1000;
const SESSION_MS = 14 * 24 * 60 * 60 * 1000;
const MIN_PASSWORD = 12;

// Compared against when the email is unknown, so both cases take the same time.
let decoyHash = null;
function decoy() {
  if (!decoyHash) decoyHash = bcrypt.hashSync(crypto.randomBytes(16).toString('hex'), rounds());
  return decoyHash;
}

function digest(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

function normalizeEmail(value) {
  return String(value || '').trim().toLowerCase();
}

// Issues a one-time link. An existing password keeps working until the link is used.
function issueSetupToken(db, email) {
  const token = crypto.randomBytes(32).toString('base64url');
  const expires = new Date(Date.now() + SETUP_MS).toISOString();
  db.prepare(`
    INSERT INTO client_accounts (email, setup_hash, setup_expires_at, created_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(email) DO UPDATE SET setup_hash = excluded.setup_hash, setup_expires_at = excluded.setup_expires_at
  `).run(normalizeEmail(email), digest(token), expires, new Date().toISOString());
  return token;
}

function findBySetupToken(db, token) {
  const row = db.prepare('SELECT * FROM client_accounts WHERE setup_hash = ?').get(digest(token));
  return row && row.setup_expires_at > new Date().toISOString() ? row : null;
}

function passwordProblem(password, confirm) {
  if (password.length < MIN_PASSWORD) return `Use at least ${MIN_PASSWORD} characters.`;
  if (Buffer.byteLength(password) > 72) return 'Use 72 characters or fewer.';
  if (password !== confirm) return 'The two passwords do not match.';
  return '';
}

function setPassword(db, accountId, password) {
  const hash = bcrypt.hashSync(password, rounds());
  db.transaction(() => {
    db.prepare(
      'UPDATE client_accounts SET password_hash = ?, setup_hash = NULL, setup_expires_at = NULL WHERE id = ?'
    ).run(hash, accountId);
    db.prepare('DELETE FROM client_sessions WHERE account_id = ?').run(accountId);
  })();
}

function verifyLogin(db, email, password) {
  const row = db.prepare('SELECT * FROM client_accounts WHERE email = ?').get(normalizeEmail(email));
  const ok = bcrypt.compareSync(String(password || ''), (row && row.password_hash) || decoy());
  return ok && row && row.password_hash ? row : null;
}

function createClientSession(db, accountId) {
  const id = crypto.randomBytes(32).toString('base64url');
  const now = new Date().toISOString();
  db.prepare('DELETE FROM client_sessions WHERE expires_at <= ?').run(now);
  db.prepare('INSERT INTO client_sessions (id, account_id, expires_at, created_at) VALUES (?, ?, ?, ?)')
    .run(digest(id), accountId, new Date(Date.now() + SESSION_MS).toISOString(), now);
  return id;
}

function accountForSession(db, id) {
  if (!id) return null;
  return db.prepare(`
    SELECT a.id, a.email FROM client_sessions s JOIN client_accounts a ON a.id = s.account_id
    WHERE s.id = ? AND s.expires_at > ?
  `).get(digest(id), new Date().toISOString()) || null;
}

function deleteClientSession(db, id) {
  if (id) db.prepare('DELETE FROM client_sessions WHERE id = ?').run(digest(id));
}

function proposalsForEmail(db, email) {
  return db.prepare(`
    SELECT p.title, p.subtitle, p.prepared_for, p.status, p.token,
      (SELECT COALESCE(SUM(amount_cents), 0) FROM invoices i
        WHERE i.proposal_id = p.id AND i.status = 'open') AS outstanding_cents
    FROM proposals p JOIN clients c ON c.id = p.client_id
    WHERE LOWER(TRIM(c.email)) = ? AND p.revoked_at IS NULL AND p.status IN ('sent', 'viewed', 'signed')
    ORDER BY p.updated_at DESC, p.id DESC
  `).all(normalizeEmail(email));
}

module.exports = {
  issueSetupToken, findBySetupToken, passwordProblem, setPassword, verifyLogin,
  createClientSession, accountForSession, deleteClientSession, proposalsForEmail, MIN_PASSWORD,
};
