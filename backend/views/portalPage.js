const {
  escapeHtml, paragraphs, formatTimestamp, formatDay, formatHours, formatMoney,
  pill, logo, shell, errorList, noticeBanner,
} = require('./shared');

function renderPortal(proposal, options) {
  const token = proposal.token;
  const signed = proposal.status === 'signed' && proposal.signature;
  const withdrawn = proposal.status === 'void';
  const canSign = !signed && !withdrawn && (proposal.status === 'sent' || proposal.status === 'viewed');
  const signer = options.signer || {};
  const showPortal = signed;

  const workRows = proposal.work_items.map((item) => `
    <tr>
      <td class="area">${escapeHtml(item.area)}</td>
      <td>${paragraphs(item.how_handled)}</td>
    </tr>`).join('');

  const stages = proposal.stages.map((stage, index) => `
    <article>
      <p class="doc-kicker">Stage ${index + 1}${stage.window_label ? ` · ${escapeHtml(stage.window_label)}` : ''}${stage.fee_cents ? ` · ${formatMoney(stage.fee_cents)}` : ''}</p>
      <h3 style="font-family:var(--serif);font-size:1.6rem;margin:0.2rem 0">${escapeHtml(stage.name)}</h3>
      ${paragraphs(stage.summary)}
      ${stage.approved_when ? `<p><strong>Approved when:</strong> ${escapeHtml(stage.approved_when)}</p>` : ''}
    </article>`).join('');

  const needs = proposal.needs.map((need) => `<li>${escapeHtml(need.text)}</li>`).join('');
  const terms = proposal.terms.map((term) => `
    <article>
      <h3 style="font-family:var(--serif);font-size:1.35rem;margin:0">${escapeHtml(term.heading)}</h3>
      ${paragraphs(term.body)}
    </article>`).join('');

  const signatureBlock = signed ? `
    <div class="sign-grid">
      <div class="sign-box">
        <p class="doc-kicker">Accepted</p>
        <strong>${escapeHtml(proposal.signature.signer_name)}</strong>
        <p>${escapeHtml(proposal.signature.signer_title)}<br>${escapeHtml(proposal.signature.signer_company)}</p>
        <p>${escapeHtml(formatTimestamp(proposal.signature.signed_at))}</p>
      </div>
      <div class="sign-box">
        <p class="doc-kicker">Issued by</p>
        <strong>Prometheus Solutions Inc.</strong>
        <p>The offer was issued by Prometheus. This block records the client’s acceptance.</p>
      </div>
    </div>` : `
    <div class="sign-grid">
      <div class="sign-box">
        <p class="doc-kicker">Accepted on behalf of ${escapeHtml(proposal.client_company || proposal.prepared_for || 'the client')}</p>
        <p>Signature, name &amp; title</p>
      </div>
      <div class="sign-box">
        <p class="doc-kicker">Prometheus Solutions Inc.</p>
        <p>Offer issued with this proposal.</p>
      </div>
    </div>`;

  const signForm = canSign ? `
    <form id="sign" method="post" action="/portal/${escapeHtml(token)}/sign">
      <h2>Accept and sign</h2>
      <p>Type your name to accept this version of the proposal. One signature locks it.</p>
      ${errorList(options.errors)}
      <div class="grid-2">
        <div><label for="signer_name">Full name</label><input id="signer_name" name="signer_name" autocomplete="name" required value="${escapeHtml(signer.name || '')}"></div>
        <div><label for="signer_title">Title</label><input id="signer_title" name="signer_title" autocomplete="organization-title" required value="${escapeHtml(signer.title || '')}"></div>
      </div>
      <div class="grid-2">
        <div><label for="signer_company">Company</label><input id="signer_company" name="signer_company" autocomplete="organization" required value="${escapeHtml(signer.company || proposal.client_company || '')}"></div>
        <div><label for="signer_email">Email</label><input id="signer_email" name="signer_email" type="email" autocomplete="email" required value="${escapeHtml(signer.email || proposal.client_email || '')}"></div>
      </div>
      <label class="agree"><input type="checkbox" name="agree" value="on" ${signer.agreed ? 'checked' : ''}> I agree to this proposal and I am authorized to sign for the company.</label>
      <button class="btn" type="submit">Sign</button>
    </form>` : (proposal.status === 'draft' ? '<p class="hint">This proposal is not ready to sign yet.</p>' : '');

  const paper = `
    <article class="sheet">
      <p class="doc-kicker">Prometheus Solutions Inc. · AI Operations Proposal</p>
      <h1>${escapeHtml(proposal.title)}</h1>
      ${proposal.subtitle ? `<p class="for">${escapeHtml(proposal.subtitle)}</p>` : ''}
      <p class="for">Prepared for ${escapeHtml(proposal.prepared_for || proposal.client_company || proposal.client_name)}</p>
      <p class="noprint"><a href="/portal/${escapeHtml(token)}/proposal.pdf">Download PDF</a></p>
      ${paragraphs(proposal.problem_summary)}
      ${proposal.source_pdf_name ? `<p><a href="/portal/${escapeHtml(token)}/source.pdf">Download the attached PDF (${escapeHtml(proposal.source_pdf_name)})</a></p>` : ''}
      ${workRows ? `<h2>The work the agent takes over</h2><table><thead><tr><th>Area</th><th>How it’s handled</th></tr></thead><tbody>${workRows}</tbody></table>` : ''}
      ${stages ? `<h2>The build, in stages</h2>${stages}` : ''}
      ${(needs || proposal.needs_intro) ? `<h2>What we’ll need from you</h2>${paragraphs(proposal.needs_intro)}<ul class="checks">${needs}</ul>` : ''}
      <h2>Investment</h2>
      <div class="invest">
        <article>
          <p class="doc-kicker">${escapeHtml(proposal.build_label)}</p>
          <p class="fee">${formatMoney(proposal.build_fee_cents)}</p>
          ${paragraphs(proposal.build_detail)}
        </article>
        <article>
          <p class="doc-kicker">${escapeHtml(proposal.monthly_label)}</p>
          <p class="fee">${formatMoney(proposal.monthly_cents)}<span style="font-size:1rem"> / mo</span></p>
          ${paragraphs(proposal.monthly_detail)}
        </article>
      </div>
      ${proposal.addon_note ? paragraphs(proposal.addon_note) : ''}
      ${terms ? `<h2>Terms</h2><div class="terms">${terms}</div>` : ''}
      ${proposal.changes_note ? `<h2>Changes during the build</h2>${paragraphs(proposal.changes_note)}` : ''}
      <h2>Signatures</h2>
      ${signatureBlock}
      ${signForm}
      <p class="hint" style="margin-top:2rem">Prometheus Solutions Inc. · <a href="mailto:simon@getprometheussolutions.com">simon@getprometheussolutions.com</a></p>
    </article>`;

  const confirmation = signed ? `
    <section class="portal-block confirm" id="confirmation">
      <p class="kicker">Signed</p>
      <h2>Accepted. We can start.</h2>
      <p>${escapeHtml(proposal.signature.signer_name)}, ${escapeHtml(proposal.signature.signer_title)} at ${escapeHtml(proposal.signature.signer_company)}, signed on ${escapeHtml(formatTimestamp(proposal.signature.signed_at))}.</p>
      <p>A copy of the locked proposal is ready for both sides.</p>
      <p><a class="btn" href="/portal/${escapeHtml(token)}/signed.pdf">Download signed PDF</a></p>
      <p class="hash">SHA-256 ${escapeHtml(proposal.signature.content_hash)}</p>
    </section>` : '';

  const stagePortal = showPortal ? `
    <section class="portal-block" id="stages">
      <p class="kicker">The work</p>
      <h2>Stages</h2>
      <div class="stage-list">
        ${proposal.stages.map((stage, index) => `
          <article class="stage">
            <div class="idx">${String(index + 1).padStart(2, '0')}</div>
            <div>
              <header class="log" style="display:flex;justify-content:space-between;gap:1rem">
                <strong>${escapeHtml(stage.name)}</strong>${pill(stage.status)}
              </header>
              ${stage.window_label ? `<p class="muted">${escapeHtml(stage.window_label)}</p>` : ''}
              ${stage.approved_when ? `<p>Approved when: ${escapeHtml(stage.approved_when)}</p>` : ''}
            </div>
          </article>`).join('') || '<p class="muted">Stages will show here as the build is tracked.</p>'}
      </div>
    </section>` : '';

  const workLog = showPortal ? `
    <section class="portal-block log" id="work-log">
      <p class="kicker">Running log</p>
      <h2>What we’ve done</h2>
      ${proposal.entries.length ? proposal.entries.map((entry) => `
        <article>
          <header>
            <strong>${escapeHtml(formatDay(entry.entry_date))}</strong>
            ${pill(entry.status)}
          </header>
          ${paragraphs(entry.description)}
          ${entry.hours != null ? `<p class="muted">${escapeHtml(formatHours(entry.hours))} hours</p>` : ''}
          ${(entry.attachments || []).map((file) => `<p><a href="/portal/${escapeHtml(token)}/attachments/${file.id}">${escapeHtml(file.original_name)}</a></p>`).join('')}
        </article>`).join('') : '<p class="muted">Work notes will appear here as the build moves.</p>'}
    </section>` : '';

  const invoices = showPortal ? `
    <section class="portal-block" id="invoices">
      <p class="kicker">Billing</p>
      <h2>Invoices</h2>
      ${proposal.invoices.filter((invoice) => invoice.status !== 'draft').map((invoice) => `
        <article class="invoice">
          <header>
            <strong>${escapeHtml(invoice.number)}</strong>
            ${pill(invoice.status)}
          </header>
          <p>Due ${escapeHtml(formatDay(invoice.due_date))} · ${formatMoney(invoice.amount_cents)}</p>
          <ul>
            ${invoice.lines.map((line) => `<li>${escapeHtml(line.description)} — ${escapeHtml(line.quantity)} × ${formatMoney(line.unit_amount_cents)}</li>`).join('')}
          </ul>
          <p>
            <a class="btn ghost small" href="/portal/${escapeHtml(token)}/invoices/${invoice.id}/pdf">Download PDF</a>
            ${invoice.status === 'open' && options.paymentsEnabled ? `<form style="display:inline" method="post" action="/portal/${escapeHtml(token)}/invoices/${invoice.id}/pay"><button class="btn small" type="submit">Pay invoice</button></form>` : ''}
          </p>
        </article>`).join('') || '<p class="muted">No invoices yet.</p>'}
    </section>` : '';

  const bar = canSign ? `
    <div class="sign-bar noprint">
      <span>This link is private. Review the proposal, then sign.</span>
      <a class="btn" href="#sign">Sign</a>
    </div>` : '';

  const body = `
    <header class="topbar noprint">
      ${logo('/')}
      <div class="top-actions"><a href="/">Prometheus Solutions</a></div>
    </header>
    ${withdrawn ? '<div class="portal-block error">This proposal has been withdrawn.</div>' : ''}
    ${noticeBanner(options.notice)}
    ${confirmation}
    ${stagePortal}
    ${workLog}
    ${invoices}
    ${paper}
    ${bar}`;

  return shell({
    title: `${proposal.title} — Prometheus Solutions`,
    klass: 'portal',
    body,
  });
}

function renderMissing(status) {
  const revoked = status === 410;
  const body = `
    <header class="topbar">${logo('/')}</header>
    <main class="wrap narrow">
      <p class="kicker">Proposal</p>
      <h1>${revoked ? 'Link turned off' : 'Link not found'}</h1>
      <p class="lede">${revoked
        ? 'This proposal link has been revoked. Ask Prometheus Solutions for a new one.'
        : 'This link is not valid. Check it with the person who sent it.'}</p>
    </main>`;
  return shell({ title: revoked ? 'Link turned off' : 'Link not found', klass: 'portal', body });
}

module.exports = { renderPortal, renderMissing };
