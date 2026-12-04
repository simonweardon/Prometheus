const path = require('path');
const { saveProposal, signProposal, addWorkEntry, createInvoice, setStageStatus, loadProposal } = require('../lib/store');

const DEMO_EMAIL = 'alex.morgan@harborpine.example';

function seedDemo(db, dataDir) {
  const dir = dataDir || path.join(__dirname, '..', 'data');
  const existing = db.prepare('SELECT id FROM clients WHERE email = ?').get(DEMO_EMAIL);
  if (existing) return;

  const signedId = saveProposal(db, {
    client: {
      name: 'Alex Morgan',
      email: DEMO_EMAIL,
      company: 'Harbor & Pine Studio',
      phone: '',
    },
    fields: {
      title: 'AI Operations Proposal',
      subtitle: 'Phased Build — sample, not a real client',
      prepared_for: 'Harbor & Pine Studio',
      problem_summary: 'Harbor & Pine is a fictional home-goods studio. Orders live in a shared inbox and a wall calendar. One person quotes, books the bench, and chases approvals, so the calendar is always a week behind the work.\n\nThis record is demo data for the portal. It is not a customer.',
      needs_intro: 'Connections are set up together on one short call. You approve each tool yourself, and any connection can be turned off later.',
      build_label: 'Full Build-Out',
      build_fee_cents: 480000,
      build_detail: 'Paid $1,200 when each of the four stages is approved.',
      monthly_label: 'Monthly License & Service',
      monthly_cents: 90000,
      monthly_detail: 'Starts once stage 4 is approved, not before. Hosting, monitoring, support, and upgrades are included.',
      addon_note: 'New capabilities beyond this proposal are quoted flat at $800, agreed in writing before that work begins.',
      changes_note: 'Small adjustments are included as the work proceeds. A written change order is required only for a system this proposal does not name.',
      terms: [
        { heading: 'Go-live & acceptance', body: 'The build is complete when you approve stage 4. Anything in this scope that is not working is fixed at no extra cost.' },
        { heading: 'Your data', body: 'Studio records stay Harbor & Pine’s. This demo stores nothing of theirs, because they are not real.' },
        { heading: 'Ownership', body: 'The system is proprietary to Prometheus Solutions Inc. and licensed while the monthly service is active.' },
        { heading: 'Cancellation', body: 'Either party may end the monthly service with 30 days’ written notice.' },
      ],
    },
    workItems: [
      { area: 'Inbox intake', how_handled: 'A request from the studio form becomes a job with the client’s details and an immediate reply.' },
      { area: 'Bench schedule', how_handled: 'The agent books the next open slot and tells the person who owns that step.' },
      { area: 'Approvals', how_handled: 'Proofs are followed up until the client answers, then the job moves to approved, edits, or hold.' },
      { area: 'Packing notes', how_handled: 'Each job keeps a running note of what shipped and what is still owed.' },
    ],
    stages: [
      { name: 'The calendar runs itself', window_label: 'Days 1–15', summary: 'Connect the inbox and the calendar. Jobs move, get assigned, and log themselves.', approved_when: 'Jobs move and log their history without anyone updating the calendar by hand.', fee_cents: 120000 },
      { name: 'Clients and the bench', window_label: 'Days 16–30', summary: 'Proof reminders and replies that move the job the right way.', approved_when: 'Reminders run on their own and replies land on the right job.', fee_cents: 120000 },
      { name: 'Quotes', window_label: 'Days 31–45', summary: 'Estimates drafted from the studio’s price list, held for a person to send.', approved_when: 'Quotes match the price list on real sample jobs.', fee_cents: 120000 },
      { name: 'Launch', window_label: 'Days 46–60', summary: 'New requests, repeat orders, and a walkthrough with the team.', approved_when: 'The whole path runs and the team signs off.', fee_cents: 120000 },
    ],
    needs: [
      { text: 'A seat on the shared inbox, approved by you.' },
      { text: 'The wall-calendar stages, written down once.' },
      { text: 'The price list, as a spreadsheet.' },
      { text: 'One person for a short weekly check-in.' },
    ],
  });

  signProposal(db, loadProposal(db, signedId), {
    name: 'Alex Morgan',
    title: 'Studio Manager',
    company: 'Harbor & Pine Studio',
    email: DEMO_EMAIL,
    ip: '203.0.113.20',
    userAgent: 'DemoSeed/1.0',
  });

  const stages = db.prepare('SELECT id, position FROM proposal_stages WHERE proposal_id = ? ORDER BY position').all(signedId);
  setStageStatus(db, stages[0].id, 'approved');
  setStageStatus(db, stages[1].id, 'in_progress');

  addWorkEntry(db, dir, signedId, {
    entry_date: '2026-11-03',
    description: 'Connected the sample inbox and calendar. Jobs in the test board now move on their own.',
    hours: 3,
    status: 'done',
  });
  addWorkEntry(db, dir, signedId, {
    entry_date: '2026-11-18',
    description: 'Shadow mode on a dozen fictional orders. Two reminder templates still sound like a form letter, so those stay off until the wording is right.',
    hours: 2.5,
    status: 'in_progress',
  });
  addWorkEntry(db, dir, signedId, {
    entry_date: '2026-12-01',
    description: 'Waiting on the sample price list before quotes can be checked.',
    hours: null,
    status: 'blocked',
  });

  createInvoice(db, signedId, {
    stage_id: stages[0].id,
    due_date: '2026-11-20',
    status: 'open',
    notes: 'Stage 1, approved. Demo invoice — fictional.',
    lines: [{ description: 'Stage 1 — The calendar runs itself', quantity: '1', unit_amount_cents: 120000 }],
  });
  const firstInvoice = db.prepare('SELECT id FROM invoices WHERE proposal_id = ? ORDER BY id LIMIT 1').get(signedId);
  db.prepare("UPDATE invoices SET status = 'paid', paid_at = ?, payment_method = 'manual' WHERE id = ?")
    .run('2026-11-16T15:00:00.000Z', firstInvoice.id);
  createInvoice(db, signedId, {
    stage_id: stages[1].id,
    due_date: '2026-12-18',
    status: 'open',
    notes: 'Due when stage 2 is approved. Demo invoice — fictional.',
    lines: [{ description: 'Stage 2 — Clients and the bench', quantity: '1', unit_amount_cents: 120000 }],
  });

  const firstView = '2026-11-02T18:12:00.000Z';
  const lastView = '2026-12-03T14:40:00.000Z';
  db.prepare('UPDATE proposals SET view_count = 4, first_viewed_at = ?, last_viewed_at = ? WHERE id = ?')
    .run(firstView, lastView, signedId);
  const insertView = db.prepare('INSERT INTO proposal_views (proposal_id, viewed_at, ip, user_agent) VALUES (?, ?, ?, ?)');
  insertView.run(signedId, firstView, '203.0.113.20', 'Demo browser');
  insertView.run(signedId, lastView, '203.0.113.24', 'Demo browser');

  saveProposal(db, {
    client: {
      name: 'Jordan Lee',
      email: 'jordan.lee@northline.example',
      company: 'Northline Supply Co.',
      phone: '',
    },
    fields: {
      title: 'AI Operations Proposal',
      subtitle: 'Phased Build — sample, not a real client',
      prepared_for: 'Northline Supply Co.',
      problem_summary: 'Northline Supply is fictional. Purchase orders sit in one inbox until someone has time to retype them into the order sheet. Deliveries slip because nobody sees the stalled ones until a customer calls.\n\nThis proposal is demo data so the sign button can be tried. It is not a customer.',
      needs_intro: 'Connections are set up together on one short call. You approve each tool yourself.',
      build_label: 'Full Build-Out',
      build_fee_cents: 640000,
      build_detail: 'Paid $1,600 when each of the four stages is approved.',
      monthly_label: 'Monthly License & Service',
      monthly_cents: 110000,
      monthly_detail: 'Starts once the final stage is approved. Hosting, monitoring, and support included.',
      addon_note: 'Anything beyond this proposal is a flat quote, agreed before the work starts.',
      changes_note: 'Small adjustments during the build are included. New systems need a written change order.',
      terms: [
        { heading: 'Go-live & acceptance', body: 'The build is complete when the final stage is approved.' },
        { heading: 'Your data', body: 'Order records stay yours. On request we export them and delete our copies within 30 days.' },
        { heading: 'Ownership', body: 'The system is proprietary to Prometheus Solutions Inc. and licensed with the monthly service.' },
        { heading: 'Cancellation', body: 'Either party may end the monthly service with 30 days’ written notice.' },
      ],
    },
    workItems: [
      { area: 'Order intake', how_handled: 'A purchase order from the inbox becomes a row on the order sheet, and the buyer gets a receipt.' },
      { area: 'Stalled orders', how_handled: 'Anything quiet for two days is flagged, with a note on who needs to move it.' },
      { area: 'Vendor follow-up', how_handled: 'The agent asks the vendor for a ship date and writes the answer back on the order.' },
    ],
    stages: [
      { name: 'The sheet updates itself', window_label: 'Days 1–15', summary: 'Inbox to order sheet, with a daily list of what is stuck.', approved_when: 'New orders appear on the sheet without retyping.', fee_cents: 160000 },
      { name: 'Vendors', window_label: 'Days 16–30', summary: 'Ship-date requests and replies land on the right order.', approved_when: 'A reply updates the order it belongs to.', fee_cents: 160000 },
      { name: 'Exceptions', window_label: 'Days 31–45', summary: 'A morning note of orders that will miss their date.', approved_when: 'The morning note matches what the team would have found by hand.', fee_cents: 160000 },
      { name: 'Launch', window_label: 'Days 46–60', summary: 'The team walks through a week of live orders.', approved_when: 'The team signs off on the full path.', fee_cents: 160000 },
    ],
    needs: [
      { text: 'Access to the order inbox, approved by you.' },
      { text: 'The order sheet, or a copy of its columns.' },
      { text: 'The names of the vendors you actually use.' },
    ],
  });

  const links = db.prepare(`
    SELECT c.company, p.token, p.status FROM proposals p
    JOIN clients c ON c.id = p.client_id
    WHERE c.email LIKE '%.example'
  `).all();
  for (const link of links) {
    console.log(`Demo proposal (${link.status}) ${link.company}: /portal/${link.token}`);
  }
}

module.exports = { seedDemo, DEMO_EMAIL };
