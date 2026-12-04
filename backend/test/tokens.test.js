const { describe, test, before } = require('node:test');
const assert = require('node:assert/strict');
const { boot, login, csrfFrom } = require('./helpers');
const { saveProposal, createInvoice, revokeProposal, rotateToken } = require('../lib/store');
const { captured, clearCaptured } = require('../lib/mailer');

function sample(email, company) {
  return {
    client: { name: 'Test Person', email, company, phone: '' },
    fields: {
      title: 'AI Operations Proposal',
      subtitle: 'Test',
      prepared_for: company,
      problem_summary: 'A fictional workflow used only by the test suite.',
      needs_intro: '',
      build_label: 'Full Build-Out',
      build_fee_cents: 100000,
      build_detail: 'Paid per stage.',
      monthly_label: 'Monthly License & Service',
      monthly_cents: 0,
      monthly_detail: '',
      addon_note: '',
      changes_note: '',
      terms: [],
    },
    workItems: [{ area: 'Intake', how_handled: 'Requests become jobs.' }],
    stages: [{ name: 'Stage 1', window_label: 'Week 1', summary: 'Connect a tool.', approved_when: 'It runs.', fee_cents: 100000 }],
    needs: [],
  };
}

describe('token access control', { concurrency: 1 }, () => {
  let ctx;
  before(() => {
    ctx = boot();
  });

  test('unknown tokens 404, revoked tokens 410, and a rotated token dies', async () => {
    const id = saveProposal(ctx.db, sample('a@token-test.example', 'Token Co'));
    const proposal = ctx.db.prepare('SELECT token FROM proposals WHERE id = ?').get(id);
    const ok = await ctx.request(ctx.app).get(`/portal/${proposal.token}`);
    assert.equal(ok.status, 200);

    const missing = await ctx.request(ctx.app).get(`/portal/${'a'.repeat(43)}`);
    assert.equal(missing.status, 404);
    assert.match(missing.text, /not valid/);

    revokeProposal(ctx.db, id);
    const revoked = await ctx.request(ctx.app).get(`/portal/${proposal.token}`);
    assert.equal(revoked.status, 410);
    assert.match(revoked.text, /revoked/);

    const fresh = rotateToken(ctx.db, id);
    assert.notEqual(fresh, proposal.token);
    const oldLink = await ctx.request(ctx.app).get(`/portal/${proposal.token}`);
    assert.equal(oldLink.status, 404);
    const newLink = await ctx.request(ctx.app).get(`/portal/${fresh}`);
    assert.equal(newLink.status, 200);
  });

  test('a link cannot read another proposal’s invoice or files', async () => {
    const a = saveProposal(ctx.db, sample('owner@token-test.example', 'Owner Co'));
    const b = saveProposal(ctx.db, sample('other@token-test.example', 'Other Co'));
    const invoiceId = createInvoice(ctx.db, a, {
      stage_id: null,
      due_date: '2026-12-31',
      status: 'open',
      notes: '',
      lines: [{ description: 'Stage 1', quantity: '1', unit_amount_cents: 100000 }],
    });
    const tokenA = ctx.db.prepare('SELECT token FROM proposals WHERE id = ?').get(a).token;
    const tokenB = ctx.db.prepare('SELECT token FROM proposals WHERE id = ?').get(b).token;

    const own = await ctx.request(ctx.app).get(`/portal/${tokenA}/invoices/${invoiceId}/pdf`);
    assert.equal(own.status, 200);
    assert.equal(own.body.subarray(0, 4).toString(), '%PDF');

    const stolen = await ctx.request(ctx.app).get(`/portal/${tokenB}/invoices/${invoiceId}/pdf`);
    assert.equal(stolen.status, 404);

    const signOther = await ctx.request(ctx.app).post(`/portal/${tokenB}/sign`).type('form').send({
      signer_name: 'Owner Co Person',
      signer_title: 'Owner',
      signer_company: 'Owner Co',
      signer_email: 'owner@token-test.example',
      agree: 'on',
    });
    assert.equal(signOther.status, 302);
    const signedA = ctx.db.prepare('SELECT status FROM proposals WHERE id = ?').get(a).status;
    assert.notEqual(signedA, 'signed');
  });

  test('admin previews do not count, the first client view notifies once, and later views do not', async () => {
    const id = saveProposal(ctx.db, sample('views@token-test.example', 'Views Co'));
    const token = ctx.db.prepare('SELECT token FROM proposals WHERE id = ?').get(id).token;
    const agent = await login(ctx.app);
    clearCaptured();

    const preview = await agent.get(`/portal/${token}`);
    assert.equal(preview.status, 200);
    assert.equal(ctx.db.prepare('SELECT view_count FROM proposals WHERE id = ?').get(id).view_count, 0);
    assert.equal(captured.length, 0);

    const first = await ctx.request(ctx.app).get(`/portal/${token}`);
    assert.equal(first.status, 200);
    const after = ctx.db.prepare('SELECT view_count, first_viewed_at, last_viewed_at, status FROM proposals WHERE id = ?').get(id);
    assert.equal(after.view_count, 1);
    assert.ok(after.first_viewed_at);
    assert.equal(after.first_viewed_at, after.last_viewed_at);
    assert.equal(after.status, 'viewed');
    assert.equal(captured.length, 1);
    assert.match(captured[0].subject, /Proposal opened/);
    assert.match(captured[0].text, /portal\/[A-Za-z0-9_-]{43}/);

    const second = await ctx.request(ctx.app).get(`/portal/${token}`);
    assert.equal(second.status, 200);
    const later = ctx.db.prepare('SELECT view_count, first_viewed_at, last_viewed_at FROM proposals WHERE id = ?').get(id);
    assert.equal(later.view_count, 2);
    assert.equal(later.first_viewed_at, after.first_viewed_at);
    assert.ok(later.last_viewed_at >= later.first_viewed_at);
    assert.equal(captured.length, 1);
  });

  test('admin changes require a session and a CSRF token', async () => {
    const id = saveProposal(ctx.db, sample('csrf@token-test.example', 'CSRF Co'));
    const anon = await ctx.request(ctx.app).post(`/admin/proposals/${id}/revoke`);
    assert.equal(anon.status, 302);
    assert.match(anon.headers.location, /\/admin\/login/);

    const agent = await login(ctx.app);
    const denied = await agent.post(`/admin/proposals/${id}/revoke`).type('form').send({});
    assert.equal(denied.status, 403);
    assert.equal(ctx.db.prepare('SELECT revoked_at FROM proposals WHERE id = ?').get(id).revoked_at, null);

    const page = await agent.get(`/admin/proposals/${id}`);
    const ok = await agent.post(`/admin/proposals/${id}/revoke`).type('form').send({ _csrf: csrfFrom(page.text) });
    assert.equal(ok.status, 302);
    assert.ok(ctx.db.prepare('SELECT revoked_at FROM proposals WHERE id = ?').get(id).revoked_at);
  });

  test('the marketing homepage still serves and points login at admin', async () => {
    const home = await ctx.request(ctx.app).get('/');
    assert.equal(home.status, 200);
    assert.match(home.text, /We bring the/);
    assert.match(home.text, /href="\/admin\/login"/);
    assert.doesNotMatch(home.text, /\/app\/login\.html/);
    const old = await ctx.request(ctx.app).get('/app/login.html');
    assert.equal(old.status, 302);
    assert.equal(old.headers.location, '/admin/login');
  });
});
