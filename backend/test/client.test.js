const { describe, test, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { PDFDocument, PDFName } = require('pdf-lib');
const { boot, login, csrfFrom } = require('./helpers');
const { saveProposal, setPdf, revokeProposal } = require('../lib/store');

function sample(email, title) {
  return {
    client: { name: 'Pat', email, company: 'Co', phone: '' },
    fields: {
      title, subtitle: '', prepared_for: 'Co', problem_summary: 'A problem.', needs_intro: '',
      build_label: 'Build', build_fee_cents: 100, build_detail: '', monthly_label: 'Monthly',
      monthly_cents: 0, monthly_detail: '', addon_note: '', changes_note: '', terms: [],
    },
    workItems: [], stages: [], needs: [],
  };
}

async function linksIn(bytes) {
  const doc = await PDFDocument.load(bytes);
  const urls = [];
  for (const page of doc.getPages()) {
    const annots = page.node.Annots();
    for (let i = 0; annots && i < annots.size(); i += 1) {
      const action = annots.lookup(i).lookup(PDFName.of('A'));
      urls.push(action.lookup(PDFName.of('URI')).asString());
    }
  }
  return urls;
}

describe('client login and signing links', { concurrency: 1 }, () => {
  let ctx;
  let admin;
  before(async () => {
    ctx = boot();
    admin = await login(ctx.app);
  });

  async function setupPath(id) {
    const page = await admin.get(`/admin/proposals/${id}`);
    const clientId = ctx.db.prepare('SELECT client_id FROM proposals WHERE id = ?').get(id).client_id;
    const made = await admin.post(`/admin/clients/${clientId}/login-link`).type('form').send({ _csrf: csrfFrom(page.text) });
    assert.equal(made.status, 200);
    return made.text.match(/\/portal\/setup\/[A-Za-z0-9_-]{43}/)[0];
  }

  test('client sets a password once, signs in, and sees only their proposals', async () => {
    const mine = saveProposal(ctx.db, sample('Pat@one.example', 'Mine Alpha'));
    const revoked = saveProposal(ctx.db, sample('pat@one.example', 'Mine Revoked'));
    revokeProposal(ctx.db, revoked);
    saveProposal(ctx.db, sample('other@two.example', 'Theirs Beta'));
    const setup = await setupPath(mine);

    const client = ctx.request.agent(ctx.app);
    const csrf = csrfFrom((await client.get(setup)).text);
    const short = await client.post(setup).type('form').send({ _csrf: csrf, password: 'Password', confirm: 'Password' });
    assert.equal(short.status, 400);
    const good = { password: 'a-long-client-password', confirm: 'a-long-client-password' };
    assert.equal((await client.post(setup).type('form').send(good)).status, 403);
    const saved = await client.post(setup).type('form').send({ _csrf: csrf, ...good });
    assert.equal(saved.headers.location, '/portal/account');

    const account = await client.get('/portal/account');
    assert.match(account.text, /Mine Alpha/);
    assert.doesNotMatch(account.text, /Mine Revoked|Theirs Beta/);
    assert.equal((await client.get(setup)).status, 410);
    assert.equal((await client.get('/admin')).headers.location, '/admin/login');

    await client.post('/portal/logout').type('form').send({ _csrf: csrfFrom(account.text) });
    assert.equal((await client.get('/portal/account')).headers.location, '/portal/login');

    const page = await client.get('/portal/login');
    const wrong = await client.post('/portal/login').type('form').send({ _csrf: csrfFrom(page.text), email: 'pat@one.example', password: 'nope' });
    assert.equal(wrong.status, 401);
    const right = await client.post('/portal/login').type('form').send({ _csrf: csrfFrom(page.text), email: 'PAT@one.example', password: good.password });
    assert.equal(right.headers.location, '/portal/account');

    // A reset link leaves the old session alone until it is used, then ends it.
    const reset = await setupPath(mine);
    assert.equal((await client.get('/portal/account')).status, 200);
    const other = ctx.request.agent(ctx.app);
    const token = csrfFrom((await other.get(reset)).text);
    await other.post(reset).type('form').send({ _csrf: token, password: 'a-new-client-password', confirm: 'a-new-client-password' });
    assert.equal((await other.get('/portal/account')).status, 200);
    assert.equal((await client.get('/portal/account')).headers.location, '/portal/login');
  });

  test('an expired setup link and an account without a password are refused', async () => {
    const id = saveProposal(ctx.db, sample('late@three.example', 'Late'));
    const setup = await setupPath(id);
    const agent = ctx.request.agent(ctx.app);
    const page = await agent.get('/portal/login');
    const early = await agent.post('/portal/login').type('form').send({ _csrf: csrfFrom(page.text), email: 'late@three.example', password: '' });
    assert.equal(early.status, 401);
    ctx.db.prepare("UPDATE client_accounts SET setup_expires_at = '2020-01-01' WHERE email = ?").run('late@three.example');
    assert.equal((await agent.get(setup)).status, 410);
  });

  test('both PDFs link to signing until signed, and the stored upload is untouched', async () => {
    const id = saveProposal(ctx.db, sample('pdf@four.example', 'Pdf'));
    const source = await PDFDocument.create();
    source.addPage();
    const original = Buffer.from(await source.save());
    setPdf(ctx.db, ctx.dir, id, { buffer: original, originalname: 'offer.pdf' });
    const row = ctx.db.prepare('SELECT token, source_pdf_path FROM proposals WHERE id = ?').get(id);
    const url = `http://portal.test/portal/${row.token}#sign`;

    const generated = await ctx.request(ctx.app).get(`/portal/${row.token}/proposal.pdf`);
    assert.deepEqual(await linksIn(generated.body), [url, url]);
    const attached = await ctx.request(ctx.app).get(`/portal/${row.token}/source.pdf`);
    assert.deepEqual(await linksIn(attached.body), [url]);
    assert.ok(fs.readFileSync(path.join(ctx.dir, row.source_pdf_path)).equals(original));

    const signed = await ctx.request(ctx.app).post(`/portal/${row.token}/sign`).type('form').send({
      signer_name: 'Pat Doe', signer_title: 'Owner', signer_company: 'Co', signer_email: 'pdf@four.example', agree: 'on',
    });
    assert.equal(signed.status, 302);
    const after = await ctx.request(ctx.app).get(`/portal/${row.token}/proposal.pdf`);
    assert.deepEqual(await linksIn(after.body), []);
  });
});
