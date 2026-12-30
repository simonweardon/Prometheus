const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });
const express = require('express');
const cookieParser = require('cookie-parser');
const { openDatabase, migrate } = require('./db/database');
const { provisionAdmin } = require('./db/adminUser');
const { seedDemo } = require('./db/seed');
const { attachSession } = require('./middleware/auth');
const { createAdminRouter } = require('./routes/admin');
const { createClientRouter } = require('./routes/client');
const { createPortalRouter } = require('./routes/portal');
const { createWebhookRouter } = require('./routes/webhooks');
const { renderMissing } = require('./views/portalPage');

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[char]));
}

function errorHandler(err, req, res, next) {
  if (res.headersSent) return next(err);
  let status = err.status || err.statusCode || 500;
  let message = err.message || 'Something went wrong.';
  if (err.code === 'LIMIT_FILE_SIZE') {
    status = 413;
    message = 'That file is too large.';
  }
  if (status === 500) {
    console.error(err);
    message = 'Something went wrong.';
  }
  if (req.accepts('html') && !req.path.startsWith('/webhooks')) {
    return res.status(status).type('html').send(`<!DOCTYPE html><meta charset="utf-8"><title>${status}</title>
      <body style="background:#0D0B08;color:#F0EAE0;font-family:Georgia,serif;padding:3rem">
      <h1>${status}</h1><p>${escapeHtml(message)}</p></body>`);
  }
  res.status(status).json({ error: message });
}

function createApp(options = {}) {
  const dataDir = options.dataDir || process.env.DATA_DIR || path.join(__dirname, 'data');
  const dbPath = options.dbPath || process.env.DB_PATH || path.join(dataDir, 'portal.db');
  fs.mkdirSync(path.join(dataDir, 'uploads'), { recursive: true });
  fs.mkdirSync(path.join(dataDir, 'signed'), { recursive: true });

  const db = openDatabase(dbPath);
  migrate(db);
  provisionAdmin(db);
  if (process.env.SEED_DEMO === '1') seedDemo(db, dataDir);

  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.locals.db = db;
  app.locals.dataDir = dataDir;

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Content-Security-Policy', [
      "default-src 'self'",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' https://fonts.gstatic.com data:",
      "img-src 'self' data:",
      "script-src 'self' 'unsafe-inline'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'none'",
    ].join('; '));
    next();
  });

  app.use('/webhooks', createWebhookRouter());
  app.use(express.urlencoded({ extended: true, limit: '1mb' }));
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());
  app.use(attachSession);

  app.get('/health', (req, res) => res.json({ status: 'ok' }));
  app.use('/admin', createAdminRouter());
  app.use('/portal', createClientRouter());
  app.use('/portal', createPortalRouter());

  const marketing = process.env.MARKETING_HTML || path.join(__dirname, '..', 'First');
  app.get('/', (req, res, next) => {
    if (!fs.existsSync(marketing)) return next();
    res.type('html').send(fs.readFileSync(marketing));
  });
  app.get(['/app/login.html', '/app/admin.html', '/app/portal.html', '/app'], (req, res) => {
    res.redirect(302, '/admin/login');
  });

  app.use((req, res) => {
    if (req.accepts('html')) return res.status(404).type('html').send(renderMissing(404));
    res.status(404).json({ error: 'Not found' });
  });
  app.use(errorHandler);
  return app;
}

module.exports = { createApp };
