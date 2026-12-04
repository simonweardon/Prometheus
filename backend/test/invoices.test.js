const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const { parseDollars, lineAmountCents, sumLinesCents } = require('../lib/money');
const { boot, login, csrfFrom } = require('./helpers');
const { saveProposal, outstandingCents } = require('../lib/store');

describe('invoice totals', { concurrency: 1 }, () => {
  test('line math uses integer cents', () => {
    assert.deepEqual(parseDollars('1,250.10', 'Fee'), { cents: 125010 });
    assert.deepEqual(parseDollars('$0.5', 'Fee'), { cents: 50 });
    assert.equal(lineAmountCents('2', 125000), 250000);
    assert.equal(lineAmountCents('1.5', 10000), 15000);
    assert.equal(lineAmountCents('0.25', 999), 250);
    assert.equal(sumLinesCents([
      { quantity: '2', unit_amount_cents: 125000 },
      { quantity: '1', unit_amount_cents: 80000 },
    ]), 330000);
  });

  test('creating an invoice stores the computed total and outstanding ignores paid and void', async () => {
    const ctx = boot();
    const proposalId = saveProposal(ctx.db, {
      client: { name: 'Invoice Tester', email: 'invoice@totals.example', company: 'Totals Co', phone: '' },
      fields: {
        title: 'AI Operations Proposal',
        subtitle: '',
        prepared_for: 'Totals Co',
        problem_summary: 'Test invoice totals.',
        needs_intro: '',
        build_label: 'Full Build-Out',
        build_fee_cents: 330000,
        build_detail: 'Paid per stage.',
        monthly_label: 'Monthly',
        monthly_cents: 0,
        monthly_detail: '',
        addon_note: '',
        changes_note: '',
        terms: [],
      },
      workItems: [],
      stages: [
        { name: 'Stage 1', window_label: '', summary: '', approved_when: 'Done.', fee_cents: 250000 },
      ],
      needs: [],
    });
    const stageId = ctx.db.prepare('SELECT id FROM proposal_stages WHERE proposal_id = ?').get(proposalId).id;
    const agent = await login(ctx.app);
    const page = await agent.get(`/admin/proposals/${proposalId}`);
    const created = await agent.post(`/admin/proposals/${proposalId}/invoices`).type('form').send({
      _csrf: csrfFrom(page.text),
      due_date: '2026-12-20',
      inv_status: 'open',
      stage_id: String(stageId),
      line_desc: ['Build, part one', 'Extra pass'],
      line_qty: ['2', '1'],
      line_amount: ['1250', '800'],
      notes: 'Tied to stage 1',
    });
    assert.equal(created.status, 302);

    const invoice = ctx.db.prepare('SELECT * FROM invoices WHERE proposal_id = ?').get(proposalId);
    assert.equal(invoice.amount_cents, 330000);
    assert.equal(invoice.stage_id, stageId);
    assert.equal(invoice.status, 'open');
    assert.match(invoice.number, /^PS-\d{4}-\d{4}$/);
    assert.equal(outstandingCents(ctx.db, proposalId), 330000);

    const lines = ctx.db.prepare('SELECT * FROM invoice_lines WHERE invoice_id = ? ORDER BY position').all(invoice.id);
    assert.equal(lines.length, 2);
    assert.equal(sumLinesCents(lines), 330000);

    const detail = await agent.get(`/admin/proposals/${proposalId}`);
    assert.match(detail.text, /\$3,300\.00/);

    const portalToken = ctx.db.prepare('SELECT token FROM proposals WHERE id = ?').get(proposalId).token;
    const pdf = await ctx.request(ctx.app).get(`/portal/${portalToken}/invoices/${invoice.id}/pdf`);
    assert.equal(pdf.status, 200);
    assert.equal(pdf.body.subarray(0, 4).toString(), '%PDF');

    const again = await agent.get(`/admin/proposals/${proposalId}`);
    await agent.post(`/admin/invoices/${invoice.id}/paid`).type('form').send({ _csrf: csrfFrom(again.text) });
    assert.equal(ctx.db.prepare('SELECT status FROM invoices WHERE id = ?').get(invoice.id).status, 'paid');
    assert.equal(outstandingCents(ctx.db, proposalId), 0);

    const secondPage = await agent.get(`/admin/proposals/${proposalId}`);
    await agent.post(`/admin/proposals/${proposalId}/invoices`).type('form').send({
      _csrf: csrfFrom(secondPage.text),
      due_date: '2026-12-28',
      inv_status: 'open',
      line_desc: 'Should be voided',
      line_qty: '1',
      line_amount: '50',
    });
    const extra = ctx.db.prepare("SELECT id FROM invoices WHERE proposal_id = ? AND status = 'open'").get(proposalId);
    assert.equal(outstandingCents(ctx.db, proposalId), 5000);
    const voidPage = await agent.get(`/admin/proposals/${proposalId}`);
    await agent.post(`/admin/invoices/${extra.id}/void`).type('form').send({ _csrf: csrfFrom(voidPage.text) });
    assert.equal(outstandingCents(ctx.db, proposalId), 0);
    assert.equal(ctx.db.prepare('SELECT status FROM invoices WHERE id = ?').get(extra.id).status, 'void');
  });

  test('online pay is unavailable until Stripe is configured', async () => {
    const ctx = boot();
    const proposalId = saveProposal(ctx.db, {
      client: { name: 'Pay Tester', email: 'pay@totals.example', company: 'Pay Co', phone: '' },
      fields: {
        title: 'Proposal', subtitle: '', prepared_for: 'Pay Co', problem_summary: 'Pay test.',
        needs_intro: '', build_label: 'Build', build_fee_cents: 100, build_detail: '',
        monthly_label: 'Monthly', monthly_cents: 0, monthly_detail: '', addon_note: '',
        changes_note: '', terms: [],
      },
      workItems: [],
      stages: [],
      needs: [],
    });
    const { createInvoice } = require('../lib/store');
    const invoiceId = createInvoice(ctx.db, proposalId, {
      stage_id: null,
      due_date: '2026-12-20',
      status: 'open',
      notes: '',
      lines: [{ description: 'Deposit', quantity: '1', unit_amount_cents: 100 }],
    });
    const token = ctx.db.prepare('SELECT token FROM proposals WHERE id = ?').get(proposalId).token;
    const pay = await ctx.request(ctx.app).post(`/portal/${token}/invoices/${invoiceId}/pay`);
    assert.equal(pay.status, 501);
  });
});
