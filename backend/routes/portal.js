const fs = require('fs');
const express = require('express');
const { HttpError } = require('../lib/httpError');
const { parseSigner } = require('../lib/formParse');
const { buildProposalPdf, addSigningPage, buildSignedPdf, buildInvoicePdf } = require('../lib/pdf');
const { paymentsEnabled, createCheckoutSession, retrieveSession } = require('../lib/payments');
const { sendMail, notifyAddress, firstViewEmailsEnabled } = require('../lib/mailer');
const { limiter } = require('../middleware/auth');
const { renderPortal, renderMissing } = require('../views/portalPage');
const {
  findByToken, loadProposal, recordView, signProposal, storeSignedPdf,
  attachmentForProposal, safeJoin, markPaid,
} = require('../lib/store');

function wrap(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

function originOf(req) {
  const configured = process.env.PUBLIC_BASE_URL;
  if (configured) return configured.replace(/\/$/, '');
  return `${req.protocol}://${req.get('host')}`;
}

function sendPdf(res, bytes, filename) {
  const safe = String(filename).replace(/[^A-Za-z0-9._-]+/g, '_');
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${safe}"`);
  res.setHeader('Cache-Control', 'no-store');
  res.send(Buffer.from(bytes));
}

// Null unless the proposal can be signed, so other PDFs carry no signing button.
function signUrlFor(req, proposal) {
  if (proposal.status !== 'sent' && proposal.status !== 'viewed') return null;
  return `${originOf(req)}/portal/${proposal.token}#sign`;
}

const PORTAL_NOTICES = {
  signed: 'Signed. A copy is ready to download, and Prometheus has been notified.',
  already: 'This proposal was already signed.',
  paid: 'Payment received. Thank you.',
  cancelled: 'Payment cancelled. The invoice is still open.',
  processing: 'Payment submitted. Bank transfers can take a few days to clear.',
};

function createPortalRouter() {
  const router = express.Router();
  const signLimiter = limiter(20, 15 * 60 * 1000);
  const payLimiter = limiter(15, 15 * 60 * 1000);
  router.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  router.get('/:token/proposal.pdf', wrap(async (req, res) => {
    const found = openProposal(req);
    if (found.code !== 200) return res.status(found.code).type('html').send(renderMissing(found.code));
    const bytes = await buildProposalPdf(found.proposal, signUrlFor(req, found.proposal));
    sendPdf(res, bytes, 'Prometheus-Proposal.pdf');
  }));

  router.get('/:token/source.pdf', wrap(async (req, res) => {
    const found = openProposal(req);
    if (found.code !== 200) return res.status(found.code).type('html').send(renderMissing(found.code));
    if (!found.proposal.source_pdf_path) return res.status(404).type('html').send(renderMissing(404));
    const full = safeJoin(req.app.locals.dataDir, found.proposal.source_pdf_path);
    if (!full || !fs.existsSync(full)) return res.status(404).type('html').send(renderMissing(404));
    let bytes = fs.readFileSync(full);
    const signUrl = signUrlFor(req, found.proposal);
    if (signUrl) {
      try {
        bytes = await addSigningPage(bytes, signUrl);
      } catch (err) {
        console.error('Signing page skipped:', err.message);
      }
    }
    sendPdf(res, bytes, found.proposal.source_pdf_name || 'proposal.pdf');
  }));

  router.get('/:token/signed.pdf', wrap(async (req, res) => {
    const found = openProposal(req);
    if (found.code !== 200) return res.status(found.code).type('html').send(renderMissing(found.code));
    if (!found.proposal.signature) return res.status(404).type('html').send(renderMissing(404));
    sendPdf(res, await signedBytes(req, found.proposal), 'Prometheus-Signed-Proposal.pdf');
  }));

  router.get('/:token/invoices/:invoiceId/pdf', wrap(async (req, res) => {
    const found = openProposal(req);
    if (found.code !== 200) return res.status(found.code).type('html').send(renderMissing(found.code));
    const invoice = found.proposal.invoices.find((item) => item.id === Number(req.params.invoiceId));
    if (!invoice || invoice.status === 'draft') return res.status(404).type('html').send(renderMissing(404));
    const bytes = await buildInvoicePdf(found.proposal, invoice);
    sendPdf(res, bytes, `${invoice.number}.pdf`);
  }));

  router.post('/:token/invoices/:invoiceId/pay', payLimiter, wrap(async (req, res) => {
    const found = openProposal(req);
    if (found.code !== 200) return res.status(found.code).type('html').send(renderMissing(found.code));
    if (!paymentsEnabled()) throw new HttpError(501, 'Online payment is not set up. Prometheus can take payment directly.');
    const invoice = found.proposal.invoices.find((item) => item.id === Number(req.params.invoiceId));
    if (!invoice || invoice.status !== 'open') return res.status(404).type('html').send(renderMissing(404));
    const origin = originOf(req);
    const session = await createCheckoutSession({
      invoice,
      email: found.proposal.signature ? found.proposal.signature.signer_email : found.proposal.client_email,
      successUrl: `${origin}/portal/${found.proposal.token}?paid=1&session_id={CHECKOUT_SESSION_ID}`,
      cancelUrl: `${origin}/portal/${found.proposal.token}?paid=0`,
    });
    req.app.locals.db.prepare('UPDATE invoices SET stripe_session_id = ?, updated_at = ? WHERE id = ?')
      .run(session.id, new Date().toISOString(), invoice.id);
    res.redirect(303, session.url);
  }));

  router.get('/:token/attachments/:attachmentId', (req, res) => {
    const found = openProposal(req);
    if (found.code !== 200) return res.status(found.code).type('html').send(renderMissing(found.code));
    const file = attachmentForProposal(req.app.locals.db, found.proposal.id, Number(req.params.attachmentId));
    if (!file) return res.status(404).type('html').send(renderMissing(404));
    const full = safeJoin(req.app.locals.dataDir, file.stored_name);
    const safe = String(file.original_name).replace(/[^A-Za-z0-9._-]+/g, '_') || 'download';
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${safe}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    fs.createReadStream(full).pipe(res);
  });

  router.post('/:token/sign', signLimiter, wrap(async (req, res) => {
    const found = openProposal(req);
    if (found.code !== 200) return res.status(found.code).type('html').send(renderMissing(found.code));
    const proposal = found.proposal;
    if (proposal.status === 'signed') return res.redirect(`/portal/${proposal.token}?notice=already`);
    const parsed = parseSigner(req.body);
    if (parsed.errors.length || proposal.status === 'void' || proposal.status === 'draft') {
      const errors = parsed.errors.length ? parsed.errors : ['This proposal is not ready to sign yet.'];
      return res.status(400).type('html').send(renderPortal(proposal, {
        errors,
        signer: parsed.signer,
        paymentsEnabled: paymentsEnabled(),
        notice: '',
      }));
    }
    signProposal(req.app.locals.db, proposal, {
      ...parsed.signer,
      ip: req.ip,
      userAgent: req.get('user-agent') || '',
    });
    const locked = loadProposal(req.app.locals.db, proposal.id);
    try {
      const bytes = await buildSignedPdf(locked, locked.signature, req.app.locals.dataDir);
      storeSignedPdf(req.app.locals.db, req.app.locals.dataDir, locked.id, bytes);
    } catch (err) {
      console.error('Signed PDF failed:', err.message);
    }
    const to = notifyAddress();
    const link = `${originOf(req)}/portal/${locked.token}`;
    sendMail({
      to,
      subject: `Proposal signed: ${locked.prepared_for || locked.client_name}`,
      text: [
        `${locked.signature.signer_name} (${locked.signature.signer_title}, ${locked.signature.signer_company}) signed the proposal.`,
        `Email: ${locked.signature.signer_email}`,
        `When: ${locked.signature.signed_at} UTC`,
        `IP: ${locked.signature.ip}`,
        `SHA-256: ${locked.signature.content_hash}`,
        `Open: ${link}`,
        '',
        'The signed version is locked. You can start the work.',
      ].join('\n'),
    }).catch((err) => console.error('Sign notification failed:', err.message));
    res.redirect(`/portal/${locked.token}?notice=signed#confirmation`);
  }));

  router.get('/:token', wrap(async (req, res) => {
    const found = openProposal(req);
    if (found.code !== 200) return res.status(found.code).type('html').send(renderMissing(found.code));
    let proposal = found.proposal;
    const purpose = `${req.get('purpose') || ''} ${req.get('sec-purpose') || ''}`.toLowerCase();
    const prefetch = purpose.includes('prefetch');
    if (!req.admin && !prefetch) {
      const view = recordView(req.app.locals.db, proposal, {
        ip: req.ip,
        userAgent: req.get('user-agent') || '',
      });
      if (view.first && view.statusBefore !== 'draft' && firstViewEmailsEnabled()) {
        const link = `${originOf(req)}/portal/${proposal.token}`;
        sendMail({
          to: notifyAddress(),
          subject: `Proposal opened: ${proposal.prepared_for || proposal.client_name}`,
          text: [
            `${proposal.prepared_for || proposal.client_name} opened the proposal for the first time.`,
            `When: ${new Date().toISOString()}`,
            `IP: ${req.ip || ''}`,
            `Open: ${link}`,
          ].join('\n'),
        }).catch((err) => console.error('View notification failed:', err.message));
      }
      proposal = loadProposal(req.app.locals.db, proposal.id);
    }
    let notice = PORTAL_NOTICES[req.query.notice] || '';
    if (req.query.paid === '0') notice = PORTAL_NOTICES.cancelled;
    if (req.query.session_id && paymentsEnabled()) {
      try {
        const session = await retrieveSession(String(req.query.session_id));
        const invoiceId = Number(session && session.metadata && session.metadata.invoice_id);
        const owns = proposal.invoices.some((invoice) => invoice.id === invoiceId);
        if (owns && session.payment_status === 'paid') {
          markPaid(req.app.locals.db, invoiceId, 'stripe');
          proposal = loadProposal(req.app.locals.db, proposal.id);
          notice = PORTAL_NOTICES.paid;
        } else if (req.query.paid === '1') {
          notice = PORTAL_NOTICES.processing;
        }
      } catch (err) {
        console.error('Stripe return check failed:', err.message);
      }
    }
    res.type('html').send(renderPortal(proposal, {
      notice,
      errors: [],
      paymentsEnabled: paymentsEnabled(),
    }));
  }));

  return router;
}

function openProposal(req) {
  return findByToken(req.app.locals.db, req.params.token);
}

async function signedBytes(req, proposal) {
  if (proposal.signed_pdf_path) {
    const full = safeJoin(req.app.locals.dataDir, proposal.signed_pdf_path);
    if (full && fs.existsSync(full)) return fs.readFileSync(full);
  }
  const bytes = await buildSignedPdf(proposal, proposal.signature, req.app.locals.dataDir);
  storeSignedPdf(req.app.locals.db, req.app.locals.dataDir, proposal.id, bytes);
  return bytes;
}

module.exports = { createPortalRouter };
