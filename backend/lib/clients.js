const { HttpError } = require('./httpError');
const { loadProposal, saveProposal } = require('./store');

const CLIENT_STATUSES = { lead: 'Lead', active: 'Current client', paused: 'Paused', past: 'Past' };

function today() {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: process.env.DISPLAY_TIMEZONE || 'America/New_York',
  }).format(new Date());
}

function getClient(db, id) {
  return db.prepare('SELECT * FROM clients WHERE id = ?').get(id) || null;
}

function countByStatus(db) {
  return Object.fromEntries(db.prepare('SELECT status, COUNT(*) AS n FROM clients GROUP BY status').all().map((row) => [row.status, row.n]));
}

function listClients(db, search, status = '') {
  const term = `%${String(search || '').trim().replace(/[\\%_]/g, '\\$&')}%`;
  return db.prepare(`
    SELECT c.*,
      (SELECT COUNT(*) FROM proposals p WHERE p.client_id = c.id) AS proposal_count,
      (SELECT COALESCE(SUM(i.amount_cents), 0) FROM invoices i JOIN proposals p ON p.id = i.proposal_id
        WHERE p.client_id = c.id AND i.status = 'open') AS outstanding_cents,
      (SELECT COALESCE(SUM(i.amount_cents), 0) FROM invoices i JOIN proposals p ON p.id = i.proposal_id
        WHERE p.client_id = c.id AND i.status = 'open' AND i.due_date < ?) AS overdue_cents,
      MAX(c.updated_at, COALESCE((SELECT MAX(p.updated_at) FROM proposals p WHERE p.client_id = c.id), '')) AS last_activity
    FROM clients c
    WHERE (c.name LIKE ? ESCAPE '\\' OR c.company LIKE ? ESCAPE '\\' OR c.email LIKE ? ESCAPE '\\')
      AND (? = '' OR c.status = ?)
    ORDER BY last_activity DESC, c.id DESC
  `).all(today(), term, term, term, status, status);
}

// Creates or updates a client. Changing the email ends the old email's login,
// so a new address never inherits someone else's password.
function saveClient(db, id, client) {
  const now = new Date().toISOString();
  return db.transaction(() => {
    const clash = db.prepare('SELECT id FROM clients WHERE LOWER(TRIM(email)) = ? AND id IS NOT ?').get(client.email, id);
    if (clash) throw new HttpError(409, 'Another client already uses that email.');
    if (!id) {
      const info = db.prepare(`
        INSERT INTO clients (name, email, company, phone, address, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(client.name, client.email, client.company, client.phone, client.address, client.status, now, now);
      return { id: Number(info.lastInsertRowid), loginRemoved: false };
    }
    const before = getClient(db, id);
    if (!before) throw new HttpError(404, 'Client not found.');
    db.prepare(`
      UPDATE clients SET name = ?, email = ?, company = ?, phone = ?, address = ?, status = ?, updated_at = ?
      WHERE id = ?
    `).run(client.name, client.email, client.company, client.phone, client.address, client.status, now, id);
    const oldEmail = before.email.trim().toLowerCase();
    const loginRemoved = oldEmail !== client.email
      && db.prepare('DELETE FROM client_accounts WHERE email IN (?, ?)').run(oldEmail, client.email).changes > 0;
    return { id, loginRemoved };
  }).immediate();
}

function deleteClient(db, id) {
  const client = getClient(db, id);
  if (!client) throw new HttpError(404, 'Client not found.');
  if (db.prepare('SELECT 1 FROM proposals WHERE client_id = ?').get(id)) {
    throw new HttpError(409, 'This client has proposals, so the record stays. Set the status to Past instead.');
  }
  db.transaction(() => {
    db.prepare('DELETE FROM client_accounts WHERE email = ?').run(client.email.trim().toLowerCase());
    db.prepare('DELETE FROM clients WHERE id = ?').run(id);
  })();
}

function addNote(db, clientId, body) {
  if (!getClient(db, clientId)) throw new HttpError(404, 'Client not found.');
  const now = new Date().toISOString();
  db.prepare('INSERT INTO client_notes (client_id, body, created_at) VALUES (?, ?, ?)').run(clientId, body, now);
  db.prepare('UPDATE clients SET updated_at = ? WHERE id = ?').run(now, clientId);
}

function deleteNote(db, clientId, noteId) {
  const info = db.prepare('DELETE FROM client_notes WHERE id = ? AND client_id = ?').run(noteId, clientId);
  if (!info.changes) throw new HttpError(404, 'Note not found.');
}

// Approved stages with no live invoice, plus this month's service fee once every
// stage is approved. Only signed proposals can be billed from here.
function readyToBill(client, proposals, month) {
  const items = [];
  for (const proposal of proposals) {
    if (proposal.status !== 'signed') continue;
    const live = proposal.invoices.filter((invoice) => invoice.status !== 'void');
    for (const stage of proposal.stages) {
      if (stage.status !== 'approved' || !stage.fee_cents) continue;
      if (live.some((invoice) => invoice.stage_id === stage.id)) continue;
      items.push({ proposal, label: stage.name, amount_cents: stage.fee_cents, query: `stage=${stage.id}` });
    }
    const built = proposal.stages.every((stage) => stage.status === 'approved');
    const running = client.status === 'active' || client.status === 'lead';
    if (proposal.monthly_cents && built && running && !live.some((invoice) => invoice.billing_month === month)) {
      items.push({ proposal, label: `${proposal.monthly_label}, ${month}`, amount_cents: proposal.monthly_cents, query: `month=${month}` });
    }
  }
  return items;
}

function timeline(notes, proposals) {
  const events = notes.map((note) => ({ at: note.created_at, kind: 'Note', text: note.body, noteId: note.id }));
  for (const proposal of proposals) {
    const add = (at, kind, text) => { if (at) events.push({ at, kind, text }); };
    add(proposal.created_at, 'Proposal', `Created “${proposal.title}”`);
    add(proposal.first_viewed_at, 'Opened', `Client first opened “${proposal.title}”`);
    if (proposal.signature) add(proposal.signature.signed_at, 'Signed', `${proposal.signature.signer_name} signed “${proposal.title}”`);
    for (const invoice of proposal.invoices) {
      add(invoice.created_at, 'Invoice', `Created ${invoice.number}`);
      add(invoice.paid_at, 'Paid', `${invoice.number} was paid`);
    }
    for (const entry of proposal.entries) add(entry.created_at, 'Work', entry.description);
  }
  return events.sort((a, b) => b.at.localeCompare(a.at));
}

function loadClientProfile(db, id) {
  const client = getClient(db, id);
  if (!client) return null;
  const proposals = db.prepare('SELECT id FROM proposals WHERE client_id = ? ORDER BY created_at DESC, id DESC')
    .all(id).map((row) => loadProposal(db, row.id));
  const notes = db.prepare('SELECT * FROM client_notes WHERE client_id = ?').all(id);
  const account = db.prepare('SELECT password_hash FROM client_accounts WHERE email = ?').get(client.email.trim().toLowerCase());
  const day = today();
  const invoices = proposals.flatMap((proposal) => proposal.invoices.map((invoice) => ({ ...invoice, proposal_title: proposal.title })))
    .sort((a, b) => b.id - a.id);
  const entries = proposals.flatMap((proposal) => proposal.entries.map((entry) => ({ ...entry, proposal_title: proposal.title })))
    .sort((a, b) => b.entry_date.localeCompare(a.entry_date) || b.id - a.id);
  const sum = (rows, key) => rows.reduce((total, row) => total + (row[key] || 0), 0);
  const signed = proposals.filter((proposal) => proposal.status === 'signed');
  const open = invoices.filter((invoice) => invoice.status === 'open');
  const ready = readyToBill(client, proposals, day.slice(0, 7));
  return {
    client, proposals, invoices, entries, ready, today: day,
    hasLogin: Boolean(account && account.password_hash),
    timeline: timeline(notes, proposals),
    totals: {
      build_signed: sum(signed, 'build_fee_cents'),
      monthly_signed: sum(signed, 'monthly_cents'),
      paid: sum(invoices.filter((invoice) => invoice.status === 'paid'), 'amount_cents'),
      outstanding: sum(open, 'amount_cents'),
      overdue: sum(open.filter((invoice) => invoice.due_date < day), 'amount_cents'),
      ready: sum(ready, 'amount_cents'),
      hours: sum(entries, 'hours'),
    },
  };
}

// Copies the scope into a new editable draft. Work, invoices and any uploaded PDF stay behind.
function duplicateProposal(db, id) {
  const source = loadProposal(db, id);
  if (!source) throw new HttpError(404, 'Proposal not found.');
  return saveProposal(db, {
    clientId: source.client_id,
    draft: true,
    fields: { ...source, title: `${source.title} (copy)`.slice(0, 180) },
    workItems: source.work_items,
    stages: source.stages.map((stage) => ({ ...stage, id: null })),
    needs: source.needs,
  });
}

module.exports = {
  CLIENT_STATUSES, countByStatus, today, getClient, listClients, saveClient, deleteClient, addNote, deleteNote,
  loadClientProfile, duplicateProposal,
};
