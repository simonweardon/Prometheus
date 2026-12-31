const express = require('express');
const bcrypt = require('bcryptjs');
const { rounds } = require('../db/adminUser');
const { passwordProblem } = require('../lib/clientAccounts');
const multer = require('multer');
const { HttpError } = require('../lib/httpError');
const { parseProposal, parseInvoice, parseWork } = require('../lib/formParse');
const { centsToInput } = require('../lib/money');
const { buildInvoicePdf } = require('../lib/pdf');
const {
  loadProposal, listProposals, dashboardStats, saveProposal, setPdf, clearPdf,
  revokeProposal, restoreProposal, rotateToken, voidProposal, deleteDraft,
  setStageStatus, addWorkEntry, deleteWorkEntry, attachmentForProposal,
  createInvoice, markPaid, voidInvoice, safeJoin, ATTACHMENT_EXT,
} = require('../lib/store');
const { getClient, duplicateProposal } = require('../lib/clients');
const { originOf, proposalBytes, sourceBytes, signedBytes } = require('../lib/proposalFiles');
const { createAdminClientsRouter } = require('./adminClients');
const {
  ensureCsrfSession, requireAdmin, requireCsrf, rotateSession, clearSession,
  limiter, sessionSecret, configPage,
} = require('../middleware/auth');
const { blankModel, modelFromProposal, renderLogin, renderPassword, renderDashboard, renderProposal } = require('../views/adminPages');
const { plusDays } = require('../views/shared');
const fs = require('fs');

const NOTICES = {
  saved: 'Proposal saved. Copy the client link and send it.',
  draft: 'Draft saved. The client can’t sign it, and it isn’t listed in their login, until you make it ready.',
  password: 'Password changed. Any other devices were signed out.',
  duplicated: 'Copied into a new draft. Edit it, then make it ready.',
  revoked: 'Link revoked. That address no longer opens.',
  restored: 'Link restored.',
  rotated: 'New link issued. The previous one no longer works.',
  withdrawn: 'Proposal withdrawn. It can no longer be signed.',
  deleted: 'Draft deleted.',
  work: 'Added to the work log.',
  removed: 'Removed.',
  invoice: 'Invoice created.',
  paid: 'Invoice marked paid.',
  voided: 'Invoice voided.',
  stage: 'Stage updated.',
  pdf: 'PDF removed.',
};

function wrap(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

function noticeOf(query) {
  return NOTICES[query && query.notice] || '';
}

function modelFromParsed(parsed) {
  const model = blankModel();
  model.client_name = parsed.client.name;
  model.client_email = parsed.client.email;
  model.client_company = parsed.client.company;
  model.client_phone = parsed.client.phone;
  Object.assign(model, {
    title: parsed.fields.title,
    subtitle: parsed.fields.subtitle,
    prepared_for: parsed.fields.prepared_for,
    problem_summary: parsed.fields.problem_summary,
    needs_intro: parsed.fields.needs_intro,
    build_label: parsed.fields.build_label,
    build_fee: centsToInput(parsed.fields.build_fee_cents),
    build_detail: parsed.fields.build_detail,
    monthly_label: parsed.fields.monthly_label,
    monthly_fee: centsToInput(parsed.fields.monthly_cents),
    monthly_detail: parsed.fields.monthly_detail,
    addon_note: parsed.fields.addon_note,
    changes_note: parsed.fields.changes_note,
  });
  if (parsed.workItems.length) {
    model.work_items = parsed.workItems.map((item) => ({ area: item.area, how_handled: item.how_handled }));
  }
  if (parsed.stages.length) {
    model.stages = parsed.stages.map((stage) => ({
      id: stage.id || '',
      name: stage.name,
      window_label: stage.window_label,
      summary: stage.summary,
      approved_when: stage.approved_when,
      fee: centsToInput(stage.fee_cents),
    }));
  }
  if (parsed.needs.length) model.needs = parsed.needs.map((need) => need.text);
  if (parsed.fields.terms.length) model.terms = parsed.fields.terms;
  return model;
}

function invoicePrefill(proposal, query) {
  const base = { due_date: plusDays(14), quantity: '1', description: '', amount: '', stage_id: '' };
  if (proposal && /^\d{4}-(0[1-9]|1[0-2])$/.test(query.month || '')) {
    return {
      ...base,
      billing_month: query.month,
      description: `${proposal.monthly_label}, ${query.month}`,
      amount: centsToInput(proposal.monthly_cents),
    };
  }
  if (!proposal || !query.stage) return base;
  const stage = proposal.stages.find((item) => String(item.id) === String(query.stage));
  if (!stage) return base;
  return {
    ...base,
    stage_id: stage.id,
    description: stage.window_label ? `${stage.name} — ${stage.window_label}` : stage.name,
    amount: centsToInput(stage.fee_cents),
  };
}

// Actions taken on a client profile return there; others return to the proposal.
function backTo(req, proposalId, notice, hash) {
  const row = req.app.locals.db.prepare('SELECT client_id FROM proposals WHERE id = ?').get(proposalId);
  if (!row) return '/admin';
  if (req.body.from !== 'client') return `/admin/proposals/${proposalId}?notice=${notice}#${hash}`;
  const section = { 'stages-admin': 'progress', invoice: 'billing' }[hash] || hash;
  return `/admin/clients/${row.client_id}?notice=${notice}#${section}`;
}

function sendPdf(res, bytes, filename, disposition = 'inline') {
  const safe = String(filename).replace(/[^A-Za-z0-9._-]+/g, '_');
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `${disposition}; filename="${safe}"`);
  res.setHeader('Cache-Control', 'no-store');
  res.send(Buffer.from(bytes));
}

function sendDownload(res, fullPath, filename) {
  const safe = String(filename).replace(/[^A-Za-z0-9._-]+/g, '_') || 'download';
  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Content-Disposition', `attachment; filename="${safe}"`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  fs.createReadStream(fullPath).pipe(res);
}

const uploadPdf = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024 } });
const uploadAttachment = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter(req, file, cb) {
    if (ATTACHMENT_EXT[file.mimetype]) cb(null, true);
    else cb(Object.assign(new Error('Attachments must be a PDF, PNG, JPEG, WebP, or text file.'), { status: 400 }));
  },
});

function createAdminRouter() {
  const router = express.Router();
  const loginLimiter = limiter(8, 15 * 60 * 1000);
  router.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  router.get('/login', (req, res) => {
    if (!sessionSecret()) return res.status(503).type('html').send(configPage());
    if (req.admin) return res.redirect('/admin');
    const session = ensureCsrfSession(req, res);
    res.type('html').send(renderLogin({ csrf: session.csrf_token, error: '' }));
  });

  router.post('/login', loginLimiter, requireCsrf, (req, res) => {
    if (!sessionSecret()) return res.status(503).type('html').send(configPage());
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    const user = req.app.locals.db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    const ok = user && bcrypt.compareSync(password, user.password_hash);
    if (!ok) {
      return res.status(401).type('html').send(renderLogin({
        csrf: req.session.csrf_token,
        error: 'Email or password is wrong.',
      }));
    }
    req.app.locals.db.prepare('DELETE FROM admin_sessions WHERE id = ?').run(req.session.id);
    rotateSession(req.app.locals.db, res, user.id);
    res.redirect('/admin');
  });

  router.use(requireAdmin);
  router.use('/clients', createAdminClientsRouter({ uploadAttachment }));

  router.post('/logout', requireCsrf, (req, res) => {
    clearSession(req, res);
    res.redirect('/admin/login');
  });

  router.get('/', (req, res) => {
    const db = req.app.locals.db;
    res.type('html').send(renderDashboard({
      proposals: listProposals(db),
      stats: dashboardStats(db),
      notice: noticeOf(req.query),
      csrf: req.session.csrf_token,
    }));
  });

  router.get('/password', (req, res) => {
    res.type('html').send(renderPassword({ csrf: req.session.csrf_token, email: req.admin.email, error: '' }));
  });

  router.post('/password', limiter(8, 15 * 60 * 1000), requireCsrf, (req, res) => {
    const db = req.app.locals.db;
    const next = String(req.body.password || '');
    const user = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.admin.id);
    const error = bcrypt.compareSync(String(req.body.current || ''), user.password_hash)
      ? passwordProblem(next, String(req.body.confirm || ''))
      : 'Your current password is wrong.';
    if (error) {
      return res.status(400).type('html').send(renderPassword({ csrf: req.session.csrf_token, email: req.admin.email, error }));
    }
    const hash = bcrypt.hashSync(next, rounds());
    db.transaction(() => {
      db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hash, req.admin.id);
      db.prepare('DELETE FROM admin_sessions WHERE user_id = ?').run(req.admin.id);
    })();
    rotateSession(db, res, req.admin.id);
    res.redirect('/admin?notice=password');
  });

  router.get('/proposals/new', (req, res) => {
    const client = getClient(req.app.locals.db, Number(req.query.client) || 0);
    const model = blankModel();
    if (client) {
      applyClient(model, client);
      model.prepared_for = client.company || client.name;
    }
    res.type('html').send(renderProposal({
      csrf: req.session.csrf_token,
      model,
      client,
      errors: [],
      proposal: null,
      origin: originOf(req),
      notice: '',
    }));
  });

  router.post('/proposals', uploadPdf.single('source_pdf'), requireCsrf, wrap(async (req, res) => {
    await saveFromForm(req, res, null);
  }));

  router.get('/proposals/:id', (req, res, next) => {
    const proposal = loadProposal(req.app.locals.db, Number(req.params.id));
    if (!proposal) return next(new HttpError(404, 'Proposal not found.'));
    res.type('html').send(renderProposal({
      csrf: req.session.csrf_token,
      model: modelFromProposal(proposal),
      errors: [],
      proposal,
      origin: originOf(req),
      notice: noticeOf(req.query),
      invoicePrefill: invoicePrefill(proposal, req.query),
    }));
  });

  router.post('/proposals/:id', uploadPdf.single('source_pdf'), requireCsrf, wrap(async (req, res) => {
    await saveFromForm(req, res, Number(req.params.id));
  }));

  router.post('/proposals/:id/revoke', requireCsrf, (req, res) => {
    revokeProposal(req.app.locals.db, Number(req.params.id));
    res.redirect(`/admin/proposals/${req.params.id}?notice=revoked`);
  });

  router.post('/proposals/:id/restore', requireCsrf, (req, res) => {
    restoreProposal(req.app.locals.db, Number(req.params.id));
    res.redirect(`/admin/proposals/${req.params.id}?notice=restored`);
  });

  router.post('/proposals/:id/rotate', requireCsrf, (req, res) => {
    rotateToken(req.app.locals.db, Number(req.params.id));
    res.redirect(`/admin/proposals/${req.params.id}?notice=rotated`);
  });

  router.post('/proposals/:id/duplicate', requireCsrf, (req, res) => {
    const id = duplicateProposal(req.app.locals.db, Number(req.params.id));
    res.redirect(`/admin/proposals/${id}?notice=duplicated`);
  });

  router.post('/proposals/:id/void', requireCsrf, (req, res) => {
    voidProposal(req.app.locals.db, Number(req.params.id));
    res.redirect(`/admin/proposals/${req.params.id}?notice=withdrawn`);
  });

  router.post('/proposals/:id/delete', requireCsrf, (req, res) => {
    deleteDraft(req.app.locals.db, req.app.locals.dataDir, Number(req.params.id));
    res.redirect('/admin?notice=deleted');
  });

  router.post('/proposals/:id/remove-pdf', requireCsrf, (req, res) => {
    clearPdf(req.app.locals.db, req.app.locals.dataDir, Number(req.params.id));
    res.redirect(`/admin/proposals/${req.params.id}?notice=pdf`);
  });

  router.post('/proposals/:id/work', uploadAttachment.single('attachment'), requireCsrf, wrap(async (req, res) => {
    const id = Number(req.params.id);
    const parsed = parseWork(req.body);
    if (parsed.errors.length) {
      const proposal = loadProposal(req.app.locals.db, id);
      if (!proposal) throw new HttpError(404, 'Proposal not found.');
      return res.status(400).type('html').send(renderProposal({
        csrf: req.session.csrf_token,
        model: modelFromProposal(proposal),
        errors: parsed.errors,
        proposal,
        origin: originOf(req),
        notice: '',
      }));
    }
    addWorkEntry(req.app.locals.db, req.app.locals.dataDir, id, parsed.entry, req.file);
    res.redirect(`/admin/proposals/${id}?notice=work#work`);
  }));

  router.post('/work/:id/delete', requireCsrf, (req, res) => {
    const entry = req.app.locals.db.prepare('SELECT proposal_id FROM work_entries WHERE id = ?').get(Number(req.params.id));
    deleteWorkEntry(req.app.locals.db, req.app.locals.dataDir, Number(req.params.id));
    res.redirect(entry ? backTo(req, entry.proposal_id, 'removed', 'work') : '/admin');
  });

  router.post('/stages/:id/status', requireCsrf, (req, res) => {
    const stage = req.app.locals.db.prepare('SELECT proposal_id FROM proposal_stages WHERE id = ?').get(Number(req.params.id));
    setStageStatus(req.app.locals.db, Number(req.params.id), req.body.status);
    res.redirect(stage ? backTo(req, stage.proposal_id, 'stage', 'stages-admin') : '/admin');
  });

  router.post('/proposals/:id/invoices', requireCsrf, wrap(async (req, res) => {
    const id = Number(req.params.id);
    const db = req.app.locals.db;
    const parsed = parseInvoice(req.body);
    const proposal = loadProposal(db, id);
    if (!proposal) throw new HttpError(404, 'Proposal not found.');
    if (parsed.errors.length) {
      return res.status(400).type('html').send(renderProposal({
        csrf: req.session.csrf_token,
        model: modelFromProposal(proposal),
        errors: parsed.errors,
        proposal,
        origin: originOf(req),
        notice: '',
        invoicePrefill: {
          stage_id: parsed.invoice.stage_id || '',
          billing_month: parsed.invoice.billing_month || '',
          description: '',
          amount: '',
          due_date: parsed.invoice.due_date,
          quantity: '1',
        },
      }));
    }
    createInvoice(db, id, parsed.invoice);
    res.redirect(`/admin/proposals/${id}?notice=invoice#invoice`);
  }));

  router.post('/invoices/:id/paid', requireCsrf, (req, res) => {
    const row = req.app.locals.db.prepare('SELECT proposal_id FROM invoices WHERE id = ?').get(Number(req.params.id));
    markPaid(req.app.locals.db, Number(req.params.id), 'manual');
    res.redirect(row ? backTo(req, row.proposal_id, 'paid', 'invoice') : '/admin');
  });

  router.post('/invoices/:id/void', requireCsrf, (req, res) => {
    const row = req.app.locals.db.prepare('SELECT proposal_id FROM invoices WHERE id = ?').get(Number(req.params.id));
    voidInvoice(req.app.locals.db, Number(req.params.id));
    res.redirect(row ? backTo(req, row.proposal_id, 'voided', 'invoice') : '/admin');
  });

  // These work whatever the proposal's status, even with the client link off.
  router.get('/proposals/:id/:file(proposal|source|signed).pdf', wrap(async (req, res) => {
    const proposal = loadProposal(req.app.locals.db, Number(req.params.id));
    if (!proposal) throw new HttpError(404, 'Proposal not found.');
    const name = `${proposal.client_company || proposal.client_name}-${proposal.title}`;
    if (req.params.file === 'proposal') return sendPdf(res, await proposalBytes(req, proposal), `${name}.pdf`, 'attachment');
    if (req.params.file === 'source' && proposal.source_pdf_path) {
      return sendPdf(res, await sourceBytes(req, proposal), proposal.source_pdf_name || `${name}.pdf`, 'attachment');
    }
    if (req.params.file === 'signed' && proposal.signature) {
      return sendPdf(res, await signedBytes(req, proposal), `${name}-signed.pdf`, 'attachment');
    }
    throw new HttpError(404, 'File not found.');
  }));

  router.get('/invoices/:id/pdf', wrap(async (req, res) => {
    const db = req.app.locals.db;
    const invoiceRow = db.prepare('SELECT * FROM invoices WHERE id = ?').get(Number(req.params.id));
    if (!invoiceRow) throw new HttpError(404, 'Invoice not found.');
    const proposal = loadProposal(db, invoiceRow.proposal_id);
    const invoice = proposal.invoices.find((item) => item.id === invoiceRow.id);
    const bytes = await buildInvoicePdf(proposal, invoice);
    sendPdf(res, bytes, `${invoice.number}.pdf`);
  }));

  router.get('/attachments/:id', (req, res, next) => {
    const db = req.app.locals.db;
    const row = db.prepare(`
      SELECT a.*, e.proposal_id FROM work_attachments a
      JOIN work_entries e ON e.id = a.entry_id WHERE a.id = ?
    `).get(Number(req.params.id));
    if (!row) return next(new HttpError(404, 'File not found.'));
    const owned = attachmentForProposal(db, row.proposal_id, row.id);
    if (!owned) return next(new HttpError(404, 'File not found.'));
    sendDownload(res, safeJoin(req.app.locals.dataDir, owned.stored_name), owned.original_name);
  });

  return router;
}

function applyClient(target, client) {
  target.client_name = client.name;
  target.client_email = client.email;
  target.client_company = client.company;
  target.client_phone = client.phone;
}

async function saveFromForm(req, res, id) {
  const db = req.app.locals.db;
  let existing = null;
  if (id) {
    existing = loadProposal(db, id);
    if (!existing) throw new HttpError(404, 'Proposal not found.');
    if (existing.locked_at) throw new HttpError(409, 'This proposal is signed and locked.');
  }
  // A known client's details come from their profile, never from this form.
  const client = getClient(db, existing ? existing.client_id : Number(req.body.client_id) || 0);
  if (client) applyClient(req.body, client);
  const draft = req.body.intent === 'draft';
  const parsed = parseProposal(req.body);
  if (req.file && !req.file.buffer.subarray(0, 5).toString('utf8').startsWith('%PDF')) {
    parsed.errors.push('Upload a PDF file.');
  }
  if (parsed.errors.length) {
    return res.status(400).type('html').send(renderProposal({
      csrf: req.session.csrf_token,
      model: modelFromParsed(parsed),
      client,
      errors: parsed.errors,
      proposal: existing,
      origin: originOf(req),
      notice: '',
      invoicePrefill: existing ? invoicePrefill(existing, {}) : {},
    }));
  }
  const proposalId = saveProposal(db, {
    id,
    clientId: client ? client.id : null,
    draft,
    client: parsed.client,
    fields: parsed.fields,
    workItems: parsed.workItems,
    stages: parsed.stages,
    needs: parsed.needs,
    existingPdfSha: existing ? existing.source_pdf_sha256 : null,
  });
  if (req.file) setPdf(db, req.app.locals.dataDir, proposalId, req.file, draft);
  const status = db.prepare('SELECT status FROM proposals WHERE id = ?').get(proposalId).status;
  res.redirect(`/admin/proposals/${proposalId}?notice=${status === 'draft' ? 'draft' : 'saved'}`);
}

module.exports = { createAdminRouter };
