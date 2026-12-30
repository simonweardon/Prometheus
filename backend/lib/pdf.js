const fs = require('fs');
const { PDFDocument, PDFString, StandardFonts, rgb } = require('pdf-lib');
const { formatMoney, lineAmountCents } = require('./money');
const { safeJoin } = require('./store');

const INK = rgb(0.08, 0.06, 0.04);
const EMBER = rgb(0.769, 0.384, 0.176);
const MUTED = rgb(0.35, 0.3, 0.26);

function pdfSafe(value) {
  return String(value || '')
    .replace(/\u2014/g, ' - ')
    .replace(/\u2013/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2026/g, '...')
    .replace(/\u00a0/g, ' ')
    .replace(/[^\x09\x0A\x0D\x20-\x7E]/g, '');
}

function wrap(text, font, size, maxWidth) {
  const clean = pdfSafe(text).replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const words = clean.split(' ');
  const lines = [];
  let line = '';
  function pushLong(word) {
    let rest = word;
    while (rest && font.widthOfTextAtSize(rest, size) > maxWidth) {
      let cut = rest.length;
      while (cut > 1 && font.widthOfTextAtSize(rest.slice(0, cut), size) > maxWidth) cut -= 1;
      lines.push(rest.slice(0, cut));
      rest = rest.slice(cut);
    }
    return rest;
  }
  for (const word of words) {
    const piece = font.widthOfTextAtSize(word, size) > maxWidth ? pushLong(word) : word;
    if (!piece) continue;
    const next = line ? `${line} ${piece}` : piece;
    if (font.widthOfTextAtSize(next, size) > maxWidth && line) {
      lines.push(line);
      line = piece;
    } else {
      line = next;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function writer(doc, font, bold) {
  const margin = 56;
  const width = 612 - margin * 2;
  let page = doc.addPage([612, 792]);
  let y = 742;
  const pages = [page];

  function newPage() {
    page = doc.addPage([612, 792]);
    pages.push(page);
    y = 742;
  }
  function ensure(height) {
    if (y - height < 52) newPage();
  }
  function text(value, options = {}) {
    const size = options.size || 11;
    const face = options.bold ? bold : font;
    const color = options.color || INK;
    const gap = options.gap ?? 3;
    const paragraphs = pdfSafe(value).split('\n');
    for (const paragraph of paragraphs) {
      const lines = wrap(paragraph, face, size, width);
      if (!lines.length) {
        y -= size;
        continue;
      }
      for (const line of lines) {
        ensure(size + gap);
        page.drawText(line, { x: margin, y, size, font: face, color });
        y -= size + gap;
      }
    }
  }
  function rule() {
    ensure(18);
    y -= 4;
    page.drawLine({
      start: { x: margin, y },
      end: { x: 612 - margin, y },
      thickness: 0.8,
      color: EMBER,
    });
    y -= 14;
  }
  function gap(n = 10) {
    y -= n;
  }
  function signButton(url) {
    const label = 'Click to review and sign';
    const height = 32;
    const buttonWidth = bold.widthOfTextAtSize(label, 13) + 40;
    ensure(height + 44);
    const bottom = y - height + 8;
    page.drawRectangle({ x: margin, y: bottom, width: buttonWidth, height, color: EMBER });
    page.drawText(label, { x: margin + 20, y: bottom + 11, size: 13, font: bold, color: rgb(1, 1, 1) });
    page.node.addAnnot(doc.context.register(doc.context.obj({
      Type: 'Annot',
      Subtype: 'Link',
      Rect: [margin, bottom, margin + buttonWidth, bottom + height],
      Border: [0, 0, 0],
      A: { Type: 'Action', S: 'URI', URI: PDFString.of(url) },
    })));
    y = bottom - 14;
    text(`Or open: ${url}`, { size: 8, color: MUTED });
    gap(8);
  }
  return { text, rule, gap, signButton, get pages() { return pages; } };
}

function drawProposalBody(doc, proposal, font, bold, signUrl) {
  const pen = writer(doc, font, bold);
  pen.text('PROMETHEUS SOLUTIONS INC.', { bold: true, size: 11, color: EMBER, gap: 10 });
  pen.text(proposal.subtitle ? `${proposal.title}  ·  ${proposal.subtitle}` : proposal.title, { bold: true, size: 18, gap: 4 });
  pen.text(`Prepared for ${proposal.prepared_for || proposal.client_company || proposal.client_name}`, { size: 12 });
  pen.rule();
  if (signUrl) pen.signButton(signUrl);
  if (proposal.problem_summary) {
    pen.text(proposal.problem_summary, { size: 11, gap: 4 });
    pen.gap(8);
  }
  if (proposal.work_items.length) {
    pen.text('The work the agent takes over', { bold: true, size: 14, color: EMBER });
    pen.gap(4);
    for (const item of proposal.work_items) {
      pen.text(item.area, { bold: true, size: 12, gap: 2 });
      pen.text(item.how_handled, { size: 11 });
      pen.gap(6);
    }
  }
  if (proposal.stages.length) {
    pen.text('The build, in stages', { bold: true, size: 14, color: EMBER });
    pen.gap(4);
    proposal.stages.forEach((stage, index) => {
      const fee = stage.fee_cents ? `  ·  ${formatMoney(stage.fee_cents)}` : '';
      const windowLabel = stage.window_label ? `  ·  ${stage.window_label}` : '';
      pen.text(`${index + 1}. ${stage.name}${windowLabel}${fee}`, { bold: true, size: 12, gap: 2 });
      if (stage.summary) pen.text(stage.summary, { size: 11 });
      if (stage.approved_when) pen.text(`Approved when: ${stage.approved_when}`, { size: 11 });
      pen.gap(6);
    });
  }
  if (proposal.needs.length || proposal.needs_intro) {
    pen.text("What we'll need from you", { bold: true, size: 14, color: EMBER });
    pen.gap(4);
    if (proposal.needs_intro) pen.text(proposal.needs_intro, { size: 11 });
    for (const need of proposal.needs) pen.text(`- ${need.text}`, { size: 11, gap: 2 });
    pen.gap(8);
  }
  pen.text('Investment', { bold: true, size: 14, color: EMBER });
  pen.gap(4);
  pen.text(`${proposal.build_label}: ${formatMoney(proposal.build_fee_cents)}`, { bold: true, size: 12, gap: 2 });
  if (proposal.build_detail) pen.text(proposal.build_detail, { size: 11 });
  pen.gap(4);
  pen.text(`${proposal.monthly_label}: ${formatMoney(proposal.monthly_cents)} / month`, { bold: true, size: 12, gap: 2 });
  if (proposal.monthly_detail) pen.text(proposal.monthly_detail, { size: 11 });
  if (proposal.addon_note) {
    pen.gap(4);
    pen.text(proposal.addon_note, { size: 11 });
  }
  pen.gap(8);
  if (proposal.terms.length) {
    pen.text('Terms', { bold: true, size: 14, color: EMBER });
    pen.gap(4);
    for (const term of proposal.terms) {
      pen.text(term.heading, { bold: true, size: 12, gap: 2 });
      if (term.body) pen.text(term.body, { size: 11 });
      pen.gap(6);
    }
  }
  if (proposal.changes_note) {
    pen.text('Changes during the build', { bold: true, size: 12, gap: 2 });
    pen.text(proposal.changes_note, { size: 11 });
  }
  if (signUrl) {
    pen.gap(10);
    pen.text('Ready to accept?', { bold: true, size: 14, color: EMBER });
    pen.gap(4);
    pen.signButton(signUrl);
  }
  return pen.pages;
}

function drawCertificate(doc, proposal, signature, font, bold) {
  const pen = writer(doc, font, bold);
  pen.text('PROMETHEUS SOLUTIONS INC.', { bold: true, size: 11, color: EMBER, gap: 2 });
  pen.text('Certificate of acceptance', { bold: true, size: 20 });
  pen.rule();
  pen.text(proposal.title, { bold: true, size: 13, gap: 2 });
  pen.text(`Prepared for ${proposal.prepared_for || proposal.client_name}`, { size: 11 });
  pen.gap(8);
  pen.text('The signer agreed to the proposal version identified by the SHA-256 hash below. That version is locked. The hash covers the structured proposal and, when one was attached, the exact source PDF.', { size: 11 });
  pen.gap(8);
  pen.text('Signed by', { bold: true, size: 12, color: EMBER, gap: 2 });
  pen.text(signature.signer_name || signature.name, { bold: true, size: 13, gap: 2 });
  pen.text(`${signature.signer_title || signature.title}, ${signature.signer_company || signature.company}`, { size: 11 });
  pen.text(signature.signer_email || signature.email, { size: 11 });
  pen.text(`Signed at ${signature.signed_at} (UTC)`, { size: 11 });
  pen.text(`IP address: ${signature.ip || 'unavailable'}`, { size: 10, color: MUTED });
  pen.text(`Browser: ${signature.user_agent || 'unavailable'}`, { size: 10, color: MUTED });
  pen.gap(8);
  pen.text('SHA-256 of the signed version', { bold: true, size: 12, color: EMBER, gap: 2 });
  const hash = signature.content_hash || proposal.content_hash || '';
  pen.text(hash, { size: 9 });
  pen.gap(10);
  pen.text('Issued by Prometheus Solutions Inc.', { bold: true, size: 11, gap: 2 });
  pen.text('This certificate records the client’s acceptance. It is not a countersignature.', { size: 10, color: MUTED });
  if (proposal.source_pdf_sha256) {
    pen.gap(6);
    pen.text(`Attached source PDF SHA-256: ${proposal.source_pdf_sha256}`, { size: 9, color: MUTED });
  }
  return pen.pages;
}

function stampPages(pages) {
  pages.forEach((page, index) => {
    page.drawText(`Prometheus Solutions Inc.   ${index + 1}`, {
      x: 56,
      y: 32,
      size: 8,
      color: MUTED,
    });
  });
}

async function loadFonts(doc) {
  const font = await doc.embedFont(StandardFonts.TimesRoman);
  const bold = await doc.embedFont(StandardFonts.TimesRomanBold);
  return { font, bold };
}

async function buildProposalPdf(proposal, signUrl) {
  const doc = await PDFDocument.create();
  const { font, bold } = await loadFonts(doc);
  const pages = drawProposalBody(doc, proposal, font, bold, signUrl);
  stampPages(pages);
  return Buffer.from(await doc.save());
}

// Adds a signing page to a copy of an uploaded PDF. The stored file, which the
// signature hash covers, is not changed.
async function addSigningPage(sourceBytes, signUrl) {
  const doc = await PDFDocument.load(sourceBytes);
  const { font, bold } = await loadFonts(doc);
  const pen = writer(doc, font, bold);
  pen.text('PROMETHEUS SOLUTIONS INC.', { bold: true, size: 11, color: EMBER, gap: 2 });
  pen.text('Ready to accept?', { bold: true, size: 20 });
  pen.rule();
  pen.text('Open the secure signing page to review this proposal and sign it. Both sides get a signed copy.', { size: 11 });
  pen.gap(10);
  pen.signButton(signUrl);
  return Buffer.from(await doc.save());
}

async function buildSignedPdf(proposal, signature, dataDir) {
  const doc = await PDFDocument.create();
  const generated = [];
  if (proposal.source_pdf_path && dataDir) {
    const full = safeJoin(dataDir, proposal.source_pdf_path);
    if (full && fs.existsSync(full)) {
      const src = await PDFDocument.load(fs.readFileSync(full));
      const copied = await doc.copyPages(src, src.getPageIndices());
      copied.forEach((page) => doc.addPage(page));
    }
  }
  const { font, bold } = await loadFonts(doc);
  if (!proposal.source_pdf_path) {
    generated.push(...drawProposalBody(doc, proposal, font, bold));
  }
  generated.push(...drawCertificate(doc, proposal, signature, font, bold));
  stampPages(generated);
  return Buffer.from(await doc.save());
}

async function buildInvoicePdf(proposal, invoice) {
  const doc = await PDFDocument.create();
  const { font, bold } = await loadFonts(doc);
  const pen = writer(doc, font, bold);
  pen.text('PROMETHEUS SOLUTIONS INC.', { bold: true, size: 11, color: EMBER, gap: 2 });
  pen.text('Invoice', { bold: true, size: 22 });
  pen.text(invoice.number, { bold: true, size: 14 });
  pen.rule();
  pen.text(`Bill to: ${proposal.client_name}${proposal.client_company ? `, ${proposal.client_company}` : ''}`, { size: 12 });
  if (proposal.client_address) pen.text(proposal.client_address, { size: 11 });
  pen.text(proposal.client_email, { size: 11 });
  pen.text(`Proposal: ${proposal.title}`, { size: 11 });
  pen.text(`Due: ${invoice.due_date}`, { size: 11 });
  pen.text(`Status: ${invoice.status}`, { bold: true, size: 12 });
  if (invoice.paid_at) pen.text(`Paid: ${invoice.paid_at}`, { size: 11 });
  pen.gap(8);
  for (const line of invoice.lines) {
    const amount = lineAmountCents(line.quantity, line.unit_amount_cents);
    pen.text(`${line.description}`, { bold: true, size: 11, gap: 1 });
    pen.text(`${line.quantity}  x  ${formatMoney(line.unit_amount_cents)}   =   ${formatMoney(amount)}`, { size: 11 });
    pen.gap(4);
  }
  pen.rule();
  pen.text(`Total ${formatMoney(invoice.amount_cents)}`, { bold: true, size: 16 });
  if (invoice.notes) {
    pen.gap(8);
    pen.text(invoice.notes, { size: 11 });
  }
  pen.gap(12);
  pen.text('Payable to Prometheus Solutions Inc.', { size: 10, color: MUTED });
  stampPages(pen.pages);
  return Buffer.from(await doc.save());
}

module.exports = { buildProposalPdf, addSigningPage, buildSignedPdf, buildInvoicePdf };
