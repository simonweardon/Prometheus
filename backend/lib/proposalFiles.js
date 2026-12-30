const fs = require('fs');
const { HttpError } = require('./httpError');
const { safeJoin, storeSignedPdf } = require('./store');
const { buildProposalPdf, addSigningPage, buildSignedPdf } = require('./pdf');

function originOf(req) {
  const configured = process.env.PUBLIC_BASE_URL;
  if (configured) return configured.replace(/\/$/, '');
  return `${req.protocol}://${req.get('host')}`;
}

// Null unless the client can sign right now, so other PDFs carry no signing button.
function signUrlFor(req, proposal) {
  if (proposal.revoked_at || (proposal.status !== 'sent' && proposal.status !== 'viewed')) return null;
  return `${originOf(req)}/portal/${proposal.token}#sign`;
}

function proposalBytes(req, proposal) {
  return buildProposalPdf(proposal, signUrlFor(req, proposal));
}

async function sourceBytes(req, proposal) {
  const full = safeJoin(req.app.locals.dataDir, proposal.source_pdf_path);
  if (!full || !fs.existsSync(full)) throw new HttpError(404, 'File not found.');
  const bytes = fs.readFileSync(full);
  const signUrl = signUrlFor(req, proposal);
  if (!signUrl) return bytes;
  try {
    return await addSigningPage(bytes, signUrl);
  } catch (err) {
    console.error('Signing page skipped:', err.message);
    return bytes;
  }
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

module.exports = { originOf, proposalBytes, sourceBytes, signedBytes };
