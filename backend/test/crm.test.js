const { describe, test, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Database = require('better-sqlite3');
const { boot, login, csrfFrom } = require('./helpers');
const { migrate } = require('../db/database');
const { loadProposal, signProposal, setStageStatus, revokeProposal } = require('../lib/store');
const { loadClientProfile, today } = require('../lib/clients');
const { issueSetupToken, findBySetupToken, proposalsForEmail } = require('../lib/clientAccounts');

describe('client profiles', { concurrency: 1 }, () => {
  let ctx;
  let admin;
  let csrf;
  before(async () => {
    ctx = boot();
    admin = await login(ctx.app);
    csrf = csrfFrom((await admin.get('/admin/clients/new')).text);
  });
  const post = (url, body) => admin.post(url).type('form').send({ _csrf: csrf, ...body });
  const idOf = (response) => Number(response.headers.location.match(/\/(\d+)/)[1]);
  const newClient = async (email, extra = {}) => idOf(await post('/admin/clients', { name: 'Dana Lee', email, company: 'Lee Co', ...extra }));
  const scope = {
    title: 'Build one', problem_summary: 'Retyping.', stage_name: ['One', 'Two'], stage_fee: ['1000', '500'],
    build_fee: '1500', monthly_fee: '200',
  };

  test('drafts are private, editable, and downloadable, then become ready', async () => {
    const clientId = await newClient('draft@crm.example');
    const form = await admin.get(`/admin/proposals/new?client=${clientId}`);
    assert.match(form.text, /Lee Co/);
    const id = idOf(await post('/admin/proposals', { ...scope, client_id: String(clientId), intent: 'draft' }));
    assert.equal(loadProposal(ctx.db, id).client_id, clientId);
    assert.equal(loadProposal(ctx.db, id).status, 'draft');
    assert.equal(proposalsForEmail(ctx.db, 'draft@crm.example').length, 0);
    const pdf = await admin.get(`/admin/proposals/${id}/proposal.pdf`);
    assert.match(pdf.headers['content-disposition'], /^attachment/);
    await post(`/admin/proposals/${id}`, { ...scope, title: 'Edited', intent: 'draft', client_name: 'Hacked', client_email: 'x@y.example' });
    assert.equal(loadProposal(ctx.db, id).title, 'Edited');
    assert.equal(loadProposal(ctx.db, id).client_email, 'draft@crm.example');
    await post(`/admin/proposals/${id}`, { ...scope, intent: 'ready' });
    assert.equal(loadProposal(ctx.db, id).status, 'sent');
    revokeProposal(ctx.db, id);
    assert.equal((await admin.get(`/admin/proposals/${id}/proposal.pdf`)).status, 200);
    assert.equal((await ctx.request(ctx.app).get(`/admin/proposals/${id}/proposal.pdf`)).status, 302);
  });

  test('billing lists approved stages and the monthly fee once each', async () => {
    const clientId = await newClient('bill@crm.example', { address: '1 Main St' });
    const id = idOf(await post('/admin/proposals', { ...scope, client_id: String(clientId), intent: 'ready' }));
    signProposal(ctx.db, loadProposal(ctx.db, id), { name: 'Dana Lee', title: 'Owner', company: 'Lee Co', email: 'bill@crm.example' });
    const profile = () => loadClientProfile(ctx.db, clientId);
    assert.equal(profile().client.status, 'active');
    assert.equal(profile().totals.build_signed, 150000);
    assert.equal(profile().ready.length, 0);

    const [one, two] = loadProposal(ctx.db, id).stages;
    const moved = await post(`/admin/stages/${one.id}/status`, { status: 'approved', from: 'client' });
    assert.equal(moved.headers.location, `/admin/clients/${clientId}?notice=stage#progress`);
    assert.equal(profile().totals.ready, 100000);
    const prefilled = await admin.get(`/admin/proposals/${id}?stage=${one.id}`);
    assert.match(prefilled.text, /name="line_amount" value="1000"/);
    const invoice = { line_desc: 'One', line_qty: '1', line_amount: '1000', due_date: '2020-01-01', inv_status: 'open' };
    await post(`/admin/proposals/${id}/invoices`, { ...invoice, stage_id: String(one.id) });
    assert.equal(profile().totals.ready, 0);
    assert.equal(profile().totals.overdue, 100000);

    setStageStatus(ctx.db, two.id, 'approved');
    assert.equal(profile().totals.ready, 70000);
    const month = today().slice(0, 7);
    await post(`/admin/proposals/${id}/invoices`, { ...invoice, line_amount: '200', billing_month: month });
    assert.equal(profile().totals.ready, 50000);
    const monthly = profile().invoices[0];
    assert.equal(monthly.billing_month, month);
    await post(`/admin/invoices/${monthly.id}/void`, { from: 'client' });
    assert.equal(profile().totals.ready, 70000);
    await post(`/admin/invoices/${profile().invoices[1].id}/paid`, { from: 'client' });
    assert.equal(profile().totals.paid, 100000);
    assert.equal(profile().totals.outstanding, 0);
    ctx.db.prepare("UPDATE clients SET status = 'paused' WHERE id = ?").run(clientId);
    assert.equal(profile().totals.ready, 50000);

    const copy = idOf(await post(`/admin/proposals/${id}/duplicate`, {}));
    const copied = loadProposal(ctx.db, copy);
    assert.equal(copied.status, 'draft');
    assert.equal(copied.client_id, clientId);
    assert.deepEqual(copied.stages.map((stage) => [stage.name, stage.status]), [['One', 'pending'], ['Two', 'pending']]);
    assert.equal(copied.invoices.length, 0);
    assert.equal(loadProposal(ctx.db, id).status, 'signed');
  });

  test('notes and work show on the right profile and are escaped', async () => {
    const mine = await newClient('notes@crm.example');
    const other = await newClient('other@crm.example');
    const id = idOf(await post('/admin/proposals', { ...scope, client_id: String(mine) }));
    await post(`/admin/clients/${mine}/notes`, { body: '<script>bad</script>' });
    const work = { proposal_id: String(id), entry_date: '2026-12-01', description: 'Wired the inbox', hours: '2.5' };
    assert.equal((await post(`/admin/clients/${other}/work`, work)).status, 400);
    assert.equal((await post(`/admin/clients/${mine}/work`, work)).status, 302);
    const page = await admin.get(`/admin/clients/${mine}`);
    assert.match(page.text, /&lt;script&gt;bad/);
    assert.match(page.text, /Wired the inbox/);
    assert.match(page.text, /2\.5 hours/);
    assert.doesNotMatch((await admin.get(`/admin/clients/${other}`)).text, /Wired the inbox/);
    const found = await admin.get('/admin/clients?q=notes%40');
    assert.match(found.text, /notes@crm\.example/);
    assert.doesNotMatch(found.text, /other@crm\.example/);
    assert.equal((await post(`/admin/clients/${mine}/delete`, {})).status, 409);
    assert.equal((await post(`/admin/clients/${other}/delete`, {})).status, 302);
    assert.equal((await ctx.request(ctx.app).get(`/admin/clients/${mine}`)).headers.location, '/admin/login');
  });

  test('leads and current clients are labelled and filtered', async () => {
    await newClient('lead@label.example');
    await newClient('current@label.example', { status: 'active' });
    const leads = (await admin.get('/admin/clients?status=lead&q=label')).text;
    assert.match(leads, /lead@label/);
    assert.doesNotMatch(leads, /current@label/);
    const current = (await admin.get('/admin/clients?status=active&q=label')).text;
    assert.match(current, /current@label/);
    assert.match(current, />Current client</);
    assert.doesNotMatch(current, /lead@label/);
    assert.match((await admin.get('/admin/clients?status=bogus&q=label')).text, /lead@label[\s\S]*current@label|current@label[\s\S]*lead@label/);
  });

  test('emails stay unique and changing one ends the old login', async () => {
    const id = await newClient('before@crm.example');
    await newClient('taken@crm.example');
    const token = issueSetupToken(ctx.db, 'before@crm.example');
    const details = { name: 'Dana Lee', company: 'Lee Co', status: 'active' };
    assert.equal((await post(`/admin/clients/${id}`, { ...details, email: 'taken@crm.example' })).status, 400);
    assert.ok(findBySetupToken(ctx.db, token));
    const saved = await post(`/admin/clients/${id}`, { ...details, email: 'after@crm.example' });
    assert.match(saved.headers.location, /relogin/);
    assert.equal(findBySetupToken(ctx.db, token), null);
  });

  test('an existing database merges clients by email without losing anything', () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'prom-old-')), 'old.db');
    const db = new Database(file);
    db.pragma('foreign_keys = ON');
    db.exec(`
      CREATE TABLE clients (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, email TEXT NOT NULL,
        company TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      INSERT INTO clients (name, email, company, phone, created_at, updated_at) VALUES
        ('Old Name', 'a@x.example', 'X', '555', '2026-01-01', '2026-01-01'),
        ('New Name', 'A@x.example', 'X', '', '2026-02-01', '2026-02-01'),
        ('Solo', 'b@x.example', '', '', '2026-01-01', '2026-01-01');`);
    db.exec(fs.readFileSync(path.join(__dirname, '../db/schema.sql'), 'utf8'));
    const add = db.prepare("INSERT INTO proposals (client_id, token, status, title, created_at, updated_at) VALUES (?, ?, ?, 'T', '', '')");
    add.run(1, 'one', 'signed');
    add.run(2, 'two', 'sent');
    migrate(db);
    migrate(db);
    const rows = db.prepare('SELECT * FROM clients ORDER BY id').all();
    assert.equal(rows.length, 2);
    assert.deepEqual([rows[0].name, rows[0].phone, rows[0].status], ['New Name', '555', 'active']);
    assert.equal(rows[1].status, 'lead');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM proposals WHERE client_id = ?').get(rows[0].id).n, 2);
    const copy = new Database(`${file}.before-client-profiles`, { readonly: true });
    assert.equal(copy.prepare('SELECT COUNT(*) AS n FROM clients').get().n, 3);
    assert.equal(copy.prepare('SELECT COUNT(*) AS n FROM proposals').get().n, 2);
    const notes = db.prepare('SELECT body FROM client_notes').all();
    assert.equal(notes.length, 1);
    assert.match(notes[0].body, /Old Name/);
  });
});
