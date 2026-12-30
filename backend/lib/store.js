const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { HttpError } = require('./httpError');
const { canonicalBody, contentHash, hasSubstance, nextStatus } = require('./proposalDoc');
const { sumLinesCents } = require('./money');

function nowIso() {
  return new Date().toISOString();
}

function mintToken(db) {
  for (let i = 0; i < 5; i += 1) {
    const token = crypto.randomBytes(32).toString('base64url');
    const existing = db.prepare('SELECT 1 FROM proposals WHERE token = ?').get(token);
    if (!existing) return token;
  }
  throw new HttpError(500, 'Could not issue a link.');
}

function safeJoin(dataDir, rel) {
  if (!rel) return null;
  const root = path.resolve(dataDir);
  const full = path.resolve(root, rel);
  if (full !== root && !full.startsWith(root + path.sep)) {
    throw new HttpError(400, 'Invalid file path.');
  }
  return full;
}

function loadProposal(db, id) {
  const proposal = db.prepare(`
    SELECT p.*, c.name AS client_name, c.email AS client_email,
           c.company AS client_company, c.phone AS client_phone, c.address AS client_address
    FROM proposals p
    JOIN clients c ON c.id = p.client_id
    WHERE p.id = ?
  `).get(id);
  if (!proposal) return null;
  proposal.terms = JSON.parse(proposal.terms_json || '[]');
  proposal.work_items = db.prepare(
    'SELECT * FROM proposal_work_items WHERE proposal_id = ? ORDER BY position, id'
  ).all(id);
  proposal.stages = db.prepare(
    'SELECT * FROM proposal_stages WHERE proposal_id = ? ORDER BY position, id'
  ).all(id);
  proposal.needs = db.prepare(
    'SELECT * FROM proposal_needs WHERE proposal_id = ? ORDER BY position, id'
  ).all(id);
  proposal.signature = db.prepare('SELECT * FROM signatures WHERE proposal_id = ?').get(id) || null;
  proposal.entries = db.prepare(
    'SELECT * FROM work_entries WHERE proposal_id = ? ORDER BY entry_date DESC, id DESC'
  ).all(id);
  for (const entry of proposal.entries) {
    entry.attachments = db.prepare(
      'SELECT id, original_name, mime, size_bytes, created_at FROM work_attachments WHERE entry_id = ? ORDER BY id'
    ).all(entry.id);
  }
  proposal.invoices = db.prepare(
    'SELECT * FROM invoices WHERE proposal_id = ? ORDER BY id DESC'
  ).all(id);
  for (const invoice of proposal.invoices) {
    invoice.lines = db.prepare(
      'SELECT * FROM invoice_lines WHERE invoice_id = ? ORDER BY position, id'
    ).all(invoice.id);
  }
  proposal.views = db.prepare(
    'SELECT * FROM proposal_views WHERE proposal_id = ? ORDER BY id DESC LIMIT 20'
  ).all(id);
  return proposal;
}

function findByToken(db, token) {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) return { code: 404 };
  const row = db.prepare('SELECT id, revoked_at FROM proposals WHERE token = ?').get(token);
  if (!row) return { code: 404 };
  if (row.revoked_at) return { code: 410, id: row.id };
  return { code: 200, proposal: loadProposal(db, row.id) };
}

function listProposals(db) {
  return db.prepare(`
    SELECT p.id, p.title, p.status, p.token, p.view_count, p.first_viewed_at, p.last_viewed_at,
           p.prepared_for, p.updated_at, p.revoked_at, p.build_fee_cents, p.monthly_cents, p.locked_at,
           c.name AS client_name, c.company AS client_company, c.email AS client_email,
           (SELECT COALESCE(SUM(amount_cents), 0) FROM invoices i
              WHERE i.proposal_id = p.id AND i.status = 'open') AS outstanding_cents
    FROM proposals p
    JOIN clients c ON c.id = p.client_id
    ORDER BY p.updated_at DESC, p.id DESC
  `).all();
}

function dashboardStats(db) {
  return {
    awaiting: db.prepare(
      "SELECT COUNT(*) AS n FROM proposals WHERE status IN ('sent', 'viewed') AND revoked_at IS NULL"
    ).get().n,
    signed: db.prepare("SELECT COUNT(*) AS n FROM proposals WHERE status = 'signed'").get().n,
    drafts: db.prepare("SELECT COUNT(*) AS n FROM proposals WHERE status = 'draft'").get().n,
    outstanding: db.prepare(
      "SELECT COALESCE(SUM(amount_cents), 0) AS n FROM invoices WHERE status = 'open'"
    ).get().n,
    views: db.prepare('SELECT COALESCE(SUM(view_count), 0) AS n FROM proposals').get().n,
  };
}

function replaceWorkAndNeeds(db, proposalId, workItems, needs) {
  db.prepare('DELETE FROM proposal_work_items WHERE proposal_id = ?').run(proposalId);
  const insertWork = db.prepare(
    'INSERT INTO proposal_work_items (proposal_id, position, area, how_handled) VALUES (?, ?, ?, ?)'
  );
  workItems.forEach((item, index) => insertWork.run(proposalId, index, item.area, item.how_handled));

  db.prepare('DELETE FROM proposal_needs WHERE proposal_id = ?').run(proposalId);
  const insertNeed = db.prepare(
    'INSERT INTO proposal_needs (proposal_id, position, text) VALUES (?, ?, ?)'
  );
  needs.forEach((need, index) => insertNeed.run(proposalId, index, need.text));
}

function saveStages(db, proposalId, stages) {
  const existing = db.prepare('SELECT id FROM proposal_stages WHERE proposal_id = ?').all(proposalId);
  const existingIds = new Set(existing.map((row) => row.id));
  const invoiced = new Set(
    db.prepare(
      'SELECT stage_id AS id FROM invoices WHERE proposal_id = ? AND stage_id IS NOT NULL'
    ).all(proposalId).map((row) => row.id)
  );
  const kept = new Set();
  const update = db.prepare(`
    UPDATE proposal_stages
    SET position = ?, name = ?, window_label = ?, summary = ?, approved_when = ?, fee_cents = ?
    WHERE id = ? AND proposal_id = ?
  `);
  const insert = db.prepare(`
    INSERT INTO proposal_stages
      (proposal_id, position, name, window_label, summary, approved_when, fee_cents, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'pending')
  `);
  stages.forEach((stage, index) => {
    if (stage.id && existingIds.has(stage.id)) {
      update.run(index, stage.name, stage.window_label, stage.summary, stage.approved_when, stage.fee_cents, stage.id, proposalId);
      kept.add(stage.id);
    } else {
      const info = insert.run(proposalId, index, stage.name, stage.window_label, stage.summary, stage.approved_when, stage.fee_cents);
      kept.add(Number(info.lastInsertRowid));
    }
  });
  const remove = db.prepare('DELETE FROM proposal_stages WHERE id = ? AND proposal_id = ?');
  for (const row of existing) {
    if (kept.has(row.id)) continue;
    if (invoiced.has(row.id)) {
      throw new HttpError(400, 'A stage that already has an invoice can’t be removed.');
    }
    remove.run(row.id, proposalId);
  }
}

function writeProposalColumns(fields) {
  return {
    title: fields.title,
    subtitle: fields.subtitle,
    prepared_for: fields.prepared_for,
    problem_summary: fields.problem_summary,
    needs_intro: fields.needs_intro,
    build_label: fields.build_label,
    build_fee_cents: fields.build_fee_cents,
    build_detail: fields.build_detail,
    monthly_label: fields.monthly_label,
    monthly_cents: fields.monthly_cents,
    monthly_detail: fields.monthly_detail,
    addon_note: fields.addon_note,
    terms_json: JSON.stringify(fields.terms || []),
    changes_note: fields.changes_note,
  };
}

// One client per email. A match keeps its details; only blanks are filled in.
function clientForProposal(db, client, now) {
  const found = db.prepare('SELECT id FROM clients WHERE LOWER(TRIM(email)) = ?').get(client.email.trim().toLowerCase());
  if (found) {
    db.prepare(`
      UPDATE clients SET company = CASE company WHEN '' THEN ? ELSE company END,
        phone = CASE phone WHEN '' THEN ? ELSE phone END, updated_at = ? WHERE id = ?
    `).run(client.company, client.phone, now, found.id);
    return found.id;
  }
  return db.prepare(`
    INSERT INTO clients (name, email, company, phone, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)
  `).run(client.name, client.email, client.company, client.phone, now, now).lastInsertRowid;
}

function saveProposal(db, input) {
  const now = nowIso();
  const substance = hasSubstance({
    problem_summary: input.fields.problem_summary,
    work_items: input.workItems,
    stages: input.stages,
    source_pdf_sha256: input.existingPdfSha || null,
  });
  const tx = db.transaction(() => {
    if (!input.id) {
      const clientId = input.clientId || clientForProposal(db, input.client, now);
      const token = mintToken(db);
      const status = nextStatus(null, substance && !input.draft);
      const cols = writeProposalColumns(input.fields);
      const info = db.prepare(`
        INSERT INTO proposals (
          client_id, token, status, title, subtitle, prepared_for, problem_summary, needs_intro,
          build_label, build_fee_cents, build_detail, monthly_label, monthly_cents, monthly_detail,
          addon_note, terms_json, changes_note, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        clientId, token, status,
        cols.title, cols.subtitle, cols.prepared_for, cols.problem_summary, cols.needs_intro,
        cols.build_label, cols.build_fee_cents, cols.build_detail, cols.monthly_label, cols.monthly_cents,
        cols.monthly_detail, cols.addon_note, cols.terms_json, cols.changes_note, now, now
      );
      const proposalId = Number(info.lastInsertRowid);
      replaceWorkAndNeeds(db, proposalId, input.workItems, input.needs);
      saveStages(db, proposalId, input.stages);
      return proposalId;
    }

    const existing = db.prepare('SELECT * FROM proposals WHERE id = ?').get(input.id);
    if (!existing) throw new HttpError(404, 'Proposal not found.');
    if (existing.locked_at || existing.status === 'signed') {
      throw new HttpError(409, 'This proposal is signed and locked.');
    }
    if (existing.status === 'void') throw new HttpError(400, 'This proposal was withdrawn.');
    const ready = !input.draft && (substance || Boolean(existing.source_pdf_sha256));
    const status = nextStatus(existing.status, ready);
    const cols = writeProposalColumns(input.fields);
    db.prepare(`
      UPDATE proposals SET
        status = ?, title = ?, subtitle = ?, prepared_for = ?, problem_summary = ?, needs_intro = ?,
        build_label = ?, build_fee_cents = ?, build_detail = ?, monthly_label = ?, monthly_cents = ?,
        monthly_detail = ?, addon_note = ?, terms_json = ?, changes_note = ?, updated_at = ?
      WHERE id = ?
    `).run(
      status, cols.title, cols.subtitle, cols.prepared_for, cols.problem_summary, cols.needs_intro,
      cols.build_label, cols.build_fee_cents, cols.build_detail, cols.monthly_label, cols.monthly_cents,
      cols.monthly_detail, cols.addon_note, cols.terms_json, cols.changes_note, now, input.id
    );
    replaceWorkAndNeeds(db, input.id, input.workItems, input.needs);
    saveStages(db, input.id, input.stages);
    return input.id;
  });
  return Number(tx.immediate());
}

function setPdf(db, dataDir, proposalId, file, keepDraft = false) {
  const proposal = db.prepare(
    'SELECT id, locked_at, source_pdf_path FROM proposals WHERE id = ?'
  ).get(proposalId);
  if (!proposal) throw new HttpError(404, 'Proposal not found.');
  if (proposal.locked_at) throw new HttpError(409, 'This proposal is signed and locked.');
  if (!file || !file.buffer || !file.buffer.length) return;
  const header = file.buffer.subarray(0, 5).toString('utf8');
  if (!header.startsWith('%PDF')) throw new HttpError(400, 'Upload a PDF file.');
  const sha = crypto.createHash('sha256').update(file.buffer).digest('hex');
  const stored = `proposal-${proposalId}-${crypto.randomBytes(8).toString('hex')}.pdf`;
  const rel = path.join('uploads', stored);
  fs.mkdirSync(path.join(dataDir, 'uploads'), { recursive: true });
  fs.writeFileSync(safeJoin(dataDir, rel), file.buffer);
  const display = path.basename(file.originalname || 'proposal.pdf').replace(/[^\w.\- ()]+/g, '').slice(0, 180) || 'proposal.pdf';
  db.prepare(`
    UPDATE proposals
    SET source_pdf_path = ?, source_pdf_sha256 = ?, source_pdf_name = ?, updated_at = ?,
        status = CASE WHEN status = 'draft' AND ? = 0 THEN 'sent' ELSE status END
    WHERE id = ?
  `).run(rel, sha, display, nowIso(), keepDraft ? 1 : 0, proposalId);
  if (proposal.source_pdf_path) {
    const old = safeJoin(dataDir, proposal.source_pdf_path);
    if (old && old !== safeJoin(dataDir, rel) && fs.existsSync(old)) fs.unlinkSync(old);
  }
}

function clearPdf(db, dataDir, proposalId) {
  const proposal = db.prepare(
    'SELECT locked_at, source_pdf_path FROM proposals WHERE id = ?'
  ).get(proposalId);
  if (!proposal) throw new HttpError(404, 'Proposal not found.');
  if (proposal.locked_at) throw new HttpError(409, 'This proposal is signed and locked.');
  if (proposal.source_pdf_path) {
    const full = safeJoin(dataDir, proposal.source_pdf_path);
    if (full && fs.existsSync(full)) fs.unlinkSync(full);
  }
  db.prepare(`
    UPDATE proposals
    SET source_pdf_path = NULL, source_pdf_sha256 = NULL, source_pdf_name = NULL, updated_at = ?
    WHERE id = ?
  `).run(nowIso(), proposalId);
}

function recordView(db, proposal, meta) {
  const now = nowIso();
  let first = false;
  const tx = db.transaction(() => {
    const current = db.prepare(
      'SELECT view_count, first_viewed_at, status FROM proposals WHERE id = ?'
    ).get(proposal.id);
    first = !current.first_viewed_at;
    db.prepare(`
      UPDATE proposals SET
        view_count = view_count + 1,
        first_viewed_at = COALESCE(first_viewed_at, ?),
        last_viewed_at = ?,
        status = CASE WHEN status = 'sent' THEN 'viewed' ELSE status END,
        updated_at = ?
      WHERE id = ?
    `).run(now, now, now, proposal.id);
    db.prepare(
      'INSERT INTO proposal_views (proposal_id, viewed_at, ip, user_agent) VALUES (?, ?, ?, ?)'
    ).run(proposal.id, now, (meta.ip || '').slice(0, 80), (meta.userAgent || '').slice(0, 500));
  });
  tx.immediate();
  return { first, statusBefore: proposal.status };
}

function signProposal(db, proposal, signature) {
  if (proposal.status === 'draft') {
    throw new HttpError(400, 'This proposal is not ready to sign yet.');
  }
  if (proposal.status === 'void') throw new HttpError(410, 'This proposal has been withdrawn.');
  if (!hasSubstance(proposal)) throw new HttpError(400, 'This proposal is not ready to sign yet.');
  const hash = contentHash(proposal);
  const snapshot = JSON.stringify(canonicalBody(proposal));
  const signedAt = nowIso();
  const tx = db.transaction(() => {
    const current = db.prepare('SELECT status, locked_at FROM proposals WHERE id = ?').get(proposal.id);
    if (!current) throw new HttpError(404, 'Proposal not found.');
    if (current.locked_at || current.status === 'signed') {
      throw new HttpError(409, 'This proposal has already been signed.');
    }
    if (current.status === 'draft' || current.status === 'void') {
      throw new HttpError(400, 'This proposal is not ready to sign yet.');
    }
    db.prepare(`
      INSERT INTO signatures (
        proposal_id, signer_name, signer_title, signer_company, signer_email,
        agreed, signed_at, ip, user_agent, content_hash
      ) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?)
    `).run(
      proposal.id, signature.name, signature.title, signature.company, signature.email,
      signedAt, (signature.ip || '').slice(0, 80), (signature.userAgent || '').slice(0, 500), hash
    );
    db.prepare(`
      UPDATE proposals
      SET status = 'signed', content_hash = ?, content_snapshot = ?, locked_at = ?, updated_at = ?
      WHERE id = ?
    `).run(hash, snapshot, signedAt, signedAt, proposal.id);
    db.prepare(`
      UPDATE clients SET status = 'active'
      WHERE status = 'lead' AND id = (SELECT client_id FROM proposals WHERE id = ?)
    `).run(proposal.id);
  });
  tx.immediate();
  return { hash, signedAt };
}

function storeSignedPdf(db, dataDir, proposalId, bytes) {
  const rel = path.join('signed', `proposal-${proposalId}.pdf`);
  fs.mkdirSync(path.join(dataDir, 'signed'), { recursive: true });
  fs.writeFileSync(safeJoin(dataDir, rel), bytes);
  db.prepare('UPDATE proposals SET signed_pdf_path = ? WHERE id = ?').run(rel, proposalId);
  return rel;
}

function revokeProposal(db, id) {
  const info = db.prepare(
    'UPDATE proposals SET revoked_at = ?, updated_at = ? WHERE id = ? AND revoked_at IS NULL'
  ).run(nowIso(), nowIso(), id);
  if (!info.changes) {
    const row = db.prepare('SELECT id FROM proposals WHERE id = ?').get(id);
    if (!row) throw new HttpError(404, 'Proposal not found.');
  }
}

function restoreProposal(db, id) {
  const info = db.prepare(
    'UPDATE proposals SET revoked_at = NULL, updated_at = ? WHERE id = ?'
  ).run(nowIso(), id);
  if (!info.changes) throw new HttpError(404, 'Proposal not found.');
}

function rotateToken(db, id) {
  const row = db.prepare('SELECT id FROM proposals WHERE id = ?').get(id);
  if (!row) throw new HttpError(404, 'Proposal not found.');
  const token = mintToken(db);
  db.prepare(
    'UPDATE proposals SET token = ?, revoked_at = NULL, updated_at = ? WHERE id = ?'
  ).run(token, nowIso(), id);
  return token;
}

function voidProposal(db, id) {
  const row = db.prepare('SELECT status, locked_at FROM proposals WHERE id = ?').get(id);
  if (!row) throw new HttpError(404, 'Proposal not found.');
  if (row.locked_at || row.status === 'signed') {
    throw new HttpError(409, 'A signed proposal stays on record. Revoke the link instead.');
  }
  db.prepare("UPDATE proposals SET status = 'void', updated_at = ? WHERE id = ?").run(nowIso(), id);
}

function deleteDraft(db, dataDir, id) {
  const row = db.prepare('SELECT status, locked_at, source_pdf_path, signed_pdf_path FROM proposals WHERE id = ?').get(id);
  if (!row) throw new HttpError(404, 'Proposal not found.');
  if (row.status !== 'draft' || row.locked_at) {
    throw new HttpError(400, 'Only an unsigned draft can be deleted.');
  }
  db.prepare('DELETE FROM proposals WHERE id = ? AND status = \'draft\'').run(id);
  for (const rel of [row.source_pdf_path, row.signed_pdf_path]) {
    if (!rel) continue;
    const full = safeJoin(dataDir, rel);
    if (full && fs.existsSync(full)) fs.unlinkSync(full);
  }
}

function setStageStatus(db, stageId, status) {
  const allowed = new Set(['pending', 'in_progress', 'approved']);
  if (!allowed.has(status)) throw new HttpError(400, 'Unknown stage status.');
  const info = db.prepare('UPDATE proposal_stages SET status = ? WHERE id = ?').run(status, stageId);
  if (!info.changes) throw new HttpError(404, 'Stage not found.');
  const stage = db.prepare('SELECT proposal_id FROM proposal_stages WHERE id = ?').get(stageId);
  db.prepare('UPDATE proposals SET updated_at = ? WHERE id = ?').run(nowIso(), stage.proposal_id);
}

function addWorkEntry(db, dataDir, proposalId, entry, file) {
  const proposal = db.prepare('SELECT id FROM proposals WHERE id = ?').get(proposalId);
  if (!proposal) throw new HttpError(404, 'Proposal not found.');
  const now = nowIso();
  const tx = db.transaction(() => {
    const info = db.prepare(`
      INSERT INTO work_entries (proposal_id, entry_date, description, hours, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(proposalId, entry.entry_date, entry.description, entry.hours, entry.status, now);
    const entryId = Number(info.lastInsertRowid);
    if (file && file.buffer && file.buffer.length) saveAttachment(db, dataDir, entryId, file, now);
    db.prepare('UPDATE proposals SET updated_at = ? WHERE id = ?').run(now, proposalId);
    return entryId;
  });
  return tx.immediate();
}

const ATTACHMENT_EXT = {
  'application/pdf': '.pdf',
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
  'text/plain': '.txt',
};

function saveAttachment(db, dataDir, entryId, file, now) {
  const mime = ATTACHMENT_EXT[file.mimetype] ? file.mimetype : '';
  if (!mime) throw new HttpError(400, 'Attachments must be a PDF, PNG, JPEG, WebP, or text file.');
  const stored = `att-${crypto.randomBytes(12).toString('hex')}${ATTACHMENT_EXT[mime]}`;
  const rel = path.join('uploads', stored);
  fs.mkdirSync(path.join(dataDir, 'uploads'), { recursive: true });
  fs.writeFileSync(safeJoin(dataDir, rel), file.buffer);
  const original = path.basename(file.originalname || `attachment${ATTACHMENT_EXT[mime]}`)
    .replace(/[^\w.\- ()]+/g, '')
    .slice(0, 180) || `attachment${ATTACHMENT_EXT[mime]}`;
  db.prepare(`
    INSERT INTO work_attachments (entry_id, stored_name, original_name, mime, size_bytes, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(entryId, rel, original, mime, file.buffer.length, now);
}

function deleteWorkEntry(db, dataDir, entryId) {
  const entry = db.prepare('SELECT id, proposal_id FROM work_entries WHERE id = ?').get(entryId);
  if (!entry) throw new HttpError(404, 'Work entry not found.');
  const files = db.prepare('SELECT stored_name FROM work_attachments WHERE entry_id = ?').all(entryId);
  db.prepare('DELETE FROM work_entries WHERE id = ?').run(entryId);
  db.prepare('UPDATE proposals SET updated_at = ? WHERE id = ?').run(nowIso(), entry.proposal_id);
  for (const file of files) {
    const full = safeJoin(dataDir, file.stored_name);
    if (full && fs.existsSync(full)) fs.unlinkSync(full);
  }
}

function attachmentForProposal(db, proposalId, attachmentId) {
  return db.prepare(`
    SELECT a.*
    FROM work_attachments a
    JOIN work_entries e ON e.id = a.entry_id
    WHERE a.id = ? AND e.proposal_id = ?
  `).get(attachmentId, proposalId);
}

function nextInvoiceNumber(db) {
  const year = new Date().getFullYear();
  const prefix = `PS-${year}-`;
  const row = db.prepare(
    'SELECT number FROM invoices WHERE number LIKE ? ORDER BY number DESC LIMIT 1'
  ).get(`${prefix}%`);
  const current = row ? Number(row.number.slice(prefix.length)) : 0;
  return prefix + String(current + 1).padStart(4, '0');
}

function createInvoice(db, proposalId, invoice) {
  const proposal = db.prepare('SELECT id FROM proposals WHERE id = ?').get(proposalId);
  if (!proposal) throw new HttpError(404, 'Proposal not found.');
  if (invoice.stage_id) {
    const stage = db.prepare(
      'SELECT id FROM proposal_stages WHERE id = ? AND proposal_id = ?'
    ).get(invoice.stage_id, proposalId);
    if (!stage) throw new HttpError(400, 'That stage is not on this proposal.');
  }
  const amount = sumLinesCents(invoice.lines);
  if (amount < 0) throw new HttpError(400, 'Invoice total can’t be negative.');
  const now = nowIso();
  const tx = db.transaction(() => {
    const number = nextInvoiceNumber(db);
    const info = db.prepare(`
      INSERT INTO invoices (
        proposal_id, stage_id, billing_month, number, status, due_date, notes, amount_cents, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      proposalId, invoice.stage_id, invoice.billing_month || null, number, invoice.status, invoice.due_date,
      invoice.notes || '', amount, now, now
    );
    const invoiceId = Number(info.lastInsertRowid);
    const insert = db.prepare(`
      INSERT INTO invoice_lines (invoice_id, position, description, quantity, unit_amount_cents)
      VALUES (?, ?, ?, ?, ?)
    `);
    invoice.lines.forEach((line, index) => {
      insert.run(invoiceId, index, line.description, String(line.quantity), line.unit_amount_cents);
    });
    db.prepare('UPDATE proposals SET updated_at = ? WHERE id = ?').run(now, proposalId);
    return invoiceId;
  });
  return tx.immediate();
}

function markPaid(db, invoiceId, method) {
  const now = nowIso();
  return db.prepare(`
    UPDATE invoices
    SET status = 'paid', paid_at = COALESCE(paid_at, ?), payment_method = COALESCE(payment_method, ?), updated_at = ?
    WHERE id = ? AND status = 'open'
  `).run(now, method || 'manual', now, invoiceId).changes;
}

function voidInvoice(db, invoiceId) {
  const row = db.prepare('SELECT status FROM invoices WHERE id = ?').get(invoiceId);
  if (!row) throw new HttpError(404, 'Invoice not found.');
  if (row.status === 'paid') throw new HttpError(400, 'A paid invoice can’t be voided here.');
  db.prepare(
    "UPDATE invoices SET status = 'void', updated_at = ? WHERE id = ? AND status != 'paid'"
  ).run(nowIso(), invoiceId);
}

function outstandingCents(db, proposalId) {
  const row = proposalId
    ? db.prepare("SELECT COALESCE(SUM(amount_cents), 0) AS n FROM invoices WHERE proposal_id = ? AND status = 'open'").get(proposalId)
    : db.prepare("SELECT COALESCE(SUM(amount_cents), 0) AS n FROM invoices WHERE status = 'open'").get();
  return row.n;
}

module.exports = {
  nowIso,
  safeJoin,
  loadProposal,
  findByToken,
  listProposals,
  dashboardStats,
  saveProposal,
  setPdf,
  clearPdf,
  recordView,
  signProposal,
  storeSignedPdf,
  revokeProposal,
  restoreProposal,
  rotateToken,
  voidProposal,
  deleteDraft,
  setStageStatus,
  addWorkEntry,
  deleteWorkEntry,
  attachmentForProposal,
  createInvoice,
  markPaid,
  voidInvoice,
  outstandingCents,
  ATTACHMENT_EXT,
  contentHash,
};
