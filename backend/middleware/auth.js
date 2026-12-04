const crypto = require('crypto');
const rateLimit = require('express-rate-limit');

const SESSION_MS = 14 * 24 * 60 * 60 * 1000;
const ANON_MS = 2 * 60 * 60 * 1000;
const COOKIE = 'prom_session';

function sessionSecret() {
  const value = process.env.SESSION_SECRET || '';
  const blocked = new Set([
    '',
    'please-change-this-in-production',
    'change-this-to-a-long-random-secret',
    'dev-only-session-secret',
  ]);
  if (value.length >= 16 && !blocked.has(value)) return value;
  if (process.env.NODE_ENV !== 'production') return 'dev-only-session-secret';
  return null;
}

function cookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: SESSION_MS,
  };
}

function tokensMatch(left, right) {
  const a = Buffer.from(String(left || ''));
  const b = Buffer.from(String(right || ''));
  if (!a.length || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function createSession(db, userId) {
  const id = crypto.randomBytes(32).toString('base64url');
  const csrf = crypto.randomBytes(32).toString('base64url');
  const created = new Date().toISOString();
  const expires = new Date(Date.now() + (userId ? SESSION_MS : ANON_MS)).toISOString();
  db.prepare(
    'INSERT INTO admin_sessions (id, user_id, csrf_token, expires_at, created_at) VALUES (?, ?, ?, ?, ?)'
  ).run(id, userId, csrf, expires, created);
  return { id, csrf_token: csrf, user_id: userId, expires_at: expires };
}

function attachSession(req, res, next) {
  const sid = req.cookies ? req.cookies[COOKIE] : '';
  if (!sid || !sessionSecret()) return next();
  const db = req.app.locals.db;
  const row = db.prepare('SELECT * FROM admin_sessions WHERE id = ?').get(sid);
  if (!row || row.expires_at <= new Date().toISOString()) {
    if (row) db.prepare('DELETE FROM admin_sessions WHERE id = ?').run(sid);
    res.clearCookie(COOKIE, cookieOptions());
    return next();
  }
  req.session = row;
  if (row.user_id) {
    req.admin = db.prepare('SELECT id, email, name FROM users WHERE id = ?').get(row.user_id) || null;
    if (!req.admin) {
      db.prepare('DELETE FROM admin_sessions WHERE id = ?').run(sid);
      res.clearCookie(COOKIE, cookieOptions());
      req.session = null;
      return next();
    }
    const expires = new Date(Date.now() + SESSION_MS).toISOString();
    db.prepare('UPDATE admin_sessions SET expires_at = ? WHERE id = ?').run(expires, sid);
  }
  next();
}

function ensureCsrfSession(req, res) {
  if (req.session) return req.session;
  if (!sessionSecret()) return null;
  const created = createSession(req.app.locals.db, null);
  res.cookie(COOKIE, created.id, cookieOptions());
  req.session = created;
  return created;
}

function requireAdmin(req, res, next) {
  if (!sessionSecret()) {
    return res.status(503).type('html').send(configPage());
  }
  if (!req.admin) return res.redirect('/admin/login');
  next();
}

function requireCsrf(req, res, next) {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
  const sent = req.get('x-csrf-token') || (req.body && req.body._csrf);
  if (!req.session || !tokensMatch(sent, req.session.csrf_token)) {
    const error = new Error('That form expired. Reload the page and try again.');
    error.status = 403;
    return next(error);
  }
  next();
}

function rotateSession(db, res, userId) {
  const created = createSession(db, userId);
  res.cookie(COOKIE, created.id, cookieOptions());
  return created;
}

function clearSession(req, res) {
  if (req.session) {
    req.app.locals.db.prepare('DELETE FROM admin_sessions WHERE id = ?').run(req.session.id);
  }
  res.clearCookie(COOKIE, cookieOptions());
}

function limiter(max, windowMs) {
  return rateLimit({
    windowMs,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    handler(req, res) {
      res.status(429).type('html').send('<!DOCTYPE html><meta charset="utf-8"><title>Slow down</title><p>Too many attempts. Wait a few minutes and try again.</p>');
    },
  });
}

function configPage() {
  return `<!DOCTYPE html><meta charset="utf-8"><title>Admin not configured</title>
  <body style="font-family:Georgia,serif;background:#0D0B08;color:#F0EAE0;padding:4rem">
  <h1>Admin login is not configured</h1>
  <p>Set SESSION_SECRET, ADMIN_EMAIL, and ADMIN_PASSWORD on the server, then restart.</p>
  </body>`;
}

module.exports = {
  COOKIE,
  sessionSecret,
  cookieOptions,
  attachSession,
  ensureCsrfSession,
  requireAdmin,
  requireCsrf,
  rotateSession,
  clearSession,
  limiter,
  configPage,
};
