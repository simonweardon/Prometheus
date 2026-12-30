const { test } = require('node:test');
const assert = require('node:assert/strict');
const { boot, login, csrfFrom, request } = require('./helpers');

test('admin can change the password, which signs out other devices and survives a restart', async () => {
  const ctx = boot();
  assert.equal((await request(ctx.app).get('/admin/password')).headers.location, '/admin/login');
  const agent = await login(ctx.app);
  const other = await login(ctx.app);
  const _csrf = csrfFrom((await agent.get('/admin/password')).text);
  const next = 'a-brand-new-password';
  const send = (body) => agent.post('/admin/password').type('form').send({ _csrf, current: 'test-password-123', password: next, confirm: next, ...body });

  assert.equal((await send({ _csrf: 'bad' })).status, 403);
  assert.match((await send({ current: 'wrong' })).text, /current password is wrong/);
  assert.match((await send({ password: 'Password', confirm: 'Password' })).text, /at least 12/);
  assert.match((await send({ confirm: 'different-password' })).text, /do not match/);
  assert.equal((await other.get('/admin')).status, 200);

  assert.equal((await send({})).headers.location, '/admin?notice=password');
  assert.match((await agent.get('/admin?notice=password')).text, /Password changed/);
  assert.equal((await other.get('/admin')).status, 302);

  const { createApp } = require('../app');
  const app = createApp({ dataDir: ctx.dir, dbPath: `${ctx.dir}/test.db` });
  await assert.rejects(login(app), /401/);
  const fresh = request.agent(app);
  const token = csrfFrom((await fresh.get('/admin/login')).text);
  const signedIn = await fresh.post('/admin/login').type('form').send({ _csrf: token, email: 'admin@example.com', password: next });
  assert.equal(signedIn.headers.location, '/admin');
});
