const { describe, test, before } = require('node:test');
const assert = require('node:assert/strict');
const { boot, login, csrfFrom, tokenFrom } = require('./helpers');
const { contentHash } = require('../lib/proposalDoc');
const { loadProposal, signProposal } = require('../lib/store');

describe('signing flow', { concurrency: 1 }, () => {
  let ctx;
  let agent;

  before(async () => {
    ctx = boot();
    agent = await login(ctx.app);
  });

  test('client can sign once, the version locks, and the certificate downloads', async () => {
    const formPage = await agent.get('/admin/proposals/new');
    assert.equal(formPage.status, 200);
    const created = await agent.post('/admin/proposals').type('form').send({
      _csrf: csrfFrom(formPage.text),
      client_name: 'Riley Chen',
      client_email: 'riley@cedar-and-co.example',
      client_company: 'Cedar & Co.',
      title: 'AI Operations Proposal',
      subtitle: 'Phased Build',
      problem_summary: 'Orders are retyped by hand. This is a test proposal.',
      work_area: 'Intake',
      work_how: 'Requests become tracked jobs.',
      stage_name: 'Stage 1',
      stage_window: 'Days 1–15',
      stage_summary: 'Connect the inbox.',
      stage_approved: 'Jobs appear without retyping.',
      stage_fee: '1250',
      need: 'Access to the inbox',
      build_label: 'Full Build-Out',
      build_fee: '5000',
      build_detail: 'Paid at the completion of each stage.',
      monthly_label: 'Monthly License & Service',
      monthly_fee: '1000',
      term_heading: 'Cancellation',
      term_body: 'Either party may end the monthly service with 30 days’ notice.',
    });
    assert.equal(created.status, 302);
    const detail = await agent.get(created.headers.location);
    const token = tokenFrom(detail.text);
    assert.equal(token.length, 43);

    const page = await ctx.request(ctx.app).get(`/portal/${token}`);
    assert.equal(page.status, 200);
    assert.match(page.text, /name="signer_name"/);
    assert.match(page.text, />Sign</);

    const missing = await ctx.request(ctx.app).post(`/portal/${token}/sign`).type('form').send({
      signer_name: 'Riley',
      signer_title: 'Owner',
      signer_company: 'Cedar & Co.',
      signer_email: 'riley@cedar-and-co.example',
    });
    assert.equal(missing.status, 400);
    assert.match(missing.text, /full name/);

    const signed = await ctx.request(ctx.app).post(`/portal/${token}/sign`).type('form').send({
      signer_name: 'Riley Chen',
      signer_title: 'Owner',
      signer_company: 'Cedar & Co.',
      signer_email: 'riley@cedar-and-co.example',
      agree: 'on',
    });
    assert.equal(signed.status, 302);
    assert.match(signed.headers.location, /notice=signed/);

    const confirmation = await ctx.request(ctx.app).get(`/portal/${token}`);
    assert.match(confirmation.text, /Accepted\. We can start\./);
    assert.match(confirmation.text, /Riley Chen/);
    assert.doesNotMatch(confirmation.text, /name="signer_name"/);

    const row = ctx.db.prepare('SELECT id, status, content_hash, locked_at FROM proposals WHERE token = ?').get(token);
    assert.equal(row.status, 'signed');
    assert.ok(row.locked_at);
    const loaded = loadProposal(ctx.db, row.id);
    assert.equal(row.content_hash, contentHash(loaded));
    assert.equal(loaded.signature.content_hash, row.content_hash);
    assert.equal(loaded.signature.signer_name, 'Riley Chen');
    assert.equal(loaded.signature.signer_email, 'riley@cedar-and-co.example');
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM signatures WHERE proposal_id = ?').get(row.id).n, 1);

    const pdf = await ctx.request(ctx.app).get(`/portal/${token}/signed.pdf`);
    assert.equal(pdf.status, 200);
    assert.match(pdf.headers['content-type'], /application\/pdf/);
    assert.equal(pdf.body.subarray(0, 4).toString(), '%PDF');

    const again = await ctx.request(ctx.app).post(`/portal/${token}/sign`).type('form').send({
      signer_name: 'Someone Else',
      signer_title: 'Owner',
      signer_company: 'Cedar & Co.',
      signer_email: 'other@cedar-and-co.example',
      agree: 'on',
    });
    assert.equal(again.status, 302);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM signatures WHERE proposal_id = ?').get(row.id).n, 1);
    assert.throws(() => signProposal(ctx.db, loaded, {
      name: 'Someone Else', title: 'Owner', company: 'Cedar & Co.', email: 'other@example.com', ip: '127.0.0.1', userAgent: 'test',
    }), (err) => err.status === 409);

    const edit = await agent.get(`/admin/proposals/${row.id}`);
    const blocked = await agent.post(`/admin/proposals/${row.id}`).type('form').send({
      _csrf: csrfFrom(edit.text),
      client_name: 'Riley Chen',
      client_email: 'riley@cedar-and-co.example',
      title: 'Changed after signing',
      problem_summary: 'This edit must not land.',
    });
    assert.equal(blocked.status, 409);
    const after = loadProposal(ctx.db, row.id);
    assert.equal(after.title, 'AI Operations Proposal');
    assert.equal(after.content_hash, row.content_hash);
  });
});
