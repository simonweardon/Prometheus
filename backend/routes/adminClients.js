const express = require('express');
const { HttpError } = require('../lib/httpError');
const { parseClient, parseWork, cleanBlock } = require('../lib/formParse');
const { addWorkEntry } = require('../lib/store');
const { issueSetupToken } = require('../lib/clientAccounts');
const { originOf } = require('../lib/proposalFiles');
const { requireCsrf } = require('../middleware/auth');
const {
  CLIENT_STATUSES, countByStatus, listClients, saveClient, deleteClient, addNote, deleteNote, loadClientProfile,
} = require('../lib/clients');
const { renderClientList, renderNewClient, renderClientProfile } = require('../views/clientAdminPages');

const NOTICES = {
  saved: 'Client saved.',
  relogin: 'Client saved. The email changed, so the old login was removed. Create a new setup link below.',
  deleted: 'Client deleted.',
  note: 'Note added.',
  removed: 'Removed.',
  work: 'Added to the work log.',
  stage: 'Stage updated.',
  paid: 'Invoice marked paid.',
  voided: 'Invoice voided.',
};

// Mounted inside the admin router, after requireAdmin.
function createAdminClientsRouter({ uploadAttachment }) {
  const router = express.Router();

  function show(req, res, id, extra = {}, status = 200) {
    const profile = loadClientProfile(req.app.locals.db, id);
    if (!profile) throw new HttpError(404, 'Client not found.');
    res.status(status).type('html').send(renderClientProfile({
      csrf: req.session.csrf_token, profile, errors: [], origin: originOf(req),
      notice: NOTICES[req.query.notice] || '', ...extra,
    }));
  }

  router.get('/', (req, res) => {
    const search = String(req.query.q || '').slice(0, 100);
    const status = Object.hasOwn(CLIENT_STATUSES, req.query.status) ? req.query.status : '';
    res.type('html').send(renderClientList({
      clients: listClients(req.app.locals.db, search, status), search, status, counts: countByStatus(req.app.locals.db), notice: NOTICES[req.query.notice] || '',
    }));
  });

  router.get('/new', (req, res) => {
    res.type('html').send(renderNewClient({ csrf: req.session.csrf_token, client: { status: Object.hasOwn(CLIENT_STATUSES, req.query.status) ? req.query.status : 'lead' }, errors: [] }));
  });

  router.post('/', requireCsrf, (req, res) => {
    const { client, errors } = parseClient(req.body);
    try {
      if (!errors.length) {
        const saved = saveClient(req.app.locals.db, null, client);
        return res.redirect(`/admin/clients/${saved.id}?notice=saved`);
      }
    } catch (err) {
      if (err.status !== 409) throw err;
      errors.push(err.message);
    }
    res.status(400).type('html').send(renderNewClient({ csrf: req.session.csrf_token, client, errors }));
  });

  router.get('/:id', (req, res) => show(req, res, Number(req.params.id)));

  router.post('/:id', requireCsrf, (req, res) => {
    const id = Number(req.params.id);
    const { client, errors } = parseClient(req.body);
    try {
      if (!errors.length) {
        const saved = saveClient(req.app.locals.db, id, client);
        return res.redirect(`/admin/clients/${id}?notice=${saved.loginRemoved ? 'relogin' : 'saved'}`);
      }
    } catch (err) {
      if (err.status !== 409) throw err;
      errors.push(err.message);
    }
    show(req, res, id, { errors, draft: client }, 400);
  });

  router.post('/:id/delete', requireCsrf, (req, res) => {
    deleteClient(req.app.locals.db, Number(req.params.id));
    res.redirect('/admin/clients?notice=deleted');
  });

  router.post('/:id/notes', requireCsrf, (req, res) => {
    const id = Number(req.params.id);
    const body = cleanBlock(req.body.body, 8000);
    if (!body) return show(req, res, id, { errors: ['Write something in the note first.'] }, 400);
    addNote(req.app.locals.db, id, body);
    res.redirect(`/admin/clients/${id}?notice=note#activity`);
  });

  router.post('/:id/notes/:noteId/delete', requireCsrf, (req, res) => {
    deleteNote(req.app.locals.db, Number(req.params.id), Number(req.params.noteId));
    res.redirect(`/admin/clients/${Number(req.params.id)}?notice=removed#activity`);
  });

  router.post('/:id/work', uploadAttachment.single('attachment'), requireCsrf, (req, res) => {
    const id = Number(req.params.id);
    const db = req.app.locals.db;
    const parsed = parseWork(req.body);
    const proposalId = Number(req.body.proposal_id);
    if (!db.prepare('SELECT 1 FROM proposals WHERE id = ? AND client_id = ?').get(proposalId, id)) {
      parsed.errors.push('Choose one of this client’s proposals.');
    }
    if (parsed.errors.length) return show(req, res, id, { errors: parsed.errors }, 400);
    addWorkEntry(db, req.app.locals.dataDir, proposalId, parsed.entry, req.file);
    res.redirect(`/admin/clients/${id}?notice=work#work`);
  });

  router.post('/:id/login-link', requireCsrf, (req, res) => {
    const id = Number(req.params.id);
    const client = req.app.locals.db.prepare('SELECT email FROM clients WHERE id = ?').get(id);
    if (!client) throw new HttpError(404, 'Client not found.');
    const token = issueSetupToken(req.app.locals.db, client.email);
    show(req, res, id, {
      setupLink: `${originOf(req)}/portal/setup/${token}`,
      notice: 'Login link created under Details. Copy it now; it is shown only once.',
    });
  });

  return router;
}

module.exports = { createAdminClientsRouter };
