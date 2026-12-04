const fs = require('fs');
const os = require('os');
const path = require('path');
const request = require('supertest');

function boot() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prom-portal-'));
  process.env.NODE_ENV = 'test';
  process.env.SESSION_SECRET = 'test-session-secret-value';
  process.env.ADMIN_EMAIL = 'admin@example.com';
  process.env.ADMIN_PASSWORD = 'test-password-123';
  process.env.ADMIN_NAME = 'Test Admin';
  process.env.BCRYPT_ROUNDS = '4';
  process.env.SEED_DEMO = '0';
  process.env.SMTP_HOST = '';
  process.env.STRIPE_SECRET_KEY = '';
  process.env.STRIPE_WEBHOOK_SECRET = '';
  process.env.MAIL_CAPTURE = '1';
  process.env.NOTIFY_ON_FIRST_VIEW = 'true';
  process.env.NOTIFY_EMAIL = 'simon@example.com';
  process.env.PUBLIC_BASE_URL = 'http://portal.test';
  const { createApp } = require('../app');
  const { clearCaptured } = require('../lib/mailer');
  clearCaptured();
  const app = createApp({ dataDir: dir, dbPath: path.join(dir, 'test.db') });
  return { app, dir, db: app.locals.db, request };
}

function csrfFrom(html) {
  const match = String(html).match(/name="_csrf" value="([^"]+)"/);
  if (!match) throw new Error('CSRF token not found');
  return match[1];
}

async function login(app) {
  const agent = request.agent(app);
  const page = await agent.get('/admin/login');
  if (page.status !== 200) throw new Error(`login page ${page.status}`);
  const response = await agent.post('/admin/login').type('form').send({
    email: 'admin@example.com',
    password: 'test-password-123',
    _csrf: csrfFrom(page.text),
  });
  if (response.status !== 302) throw new Error(`login failed ${response.status} ${response.text}`);
  return agent;
}

function tokenFrom(html) {
  const match = String(html).match(/\/portal\/([A-Za-z0-9_-]{43})/);
  if (!match) throw new Error('portal token not found');
  return match[1];
}

module.exports = { boot, csrfFrom, login, tokenFrom, request };
