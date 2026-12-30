const {
  escapeHtml, formatTimestamp, formatDay, formatMoney, centsToInput, pill, logo, shell,
  errorList, noticeBanner, todayInput, plusDays,
} = require('./shared');
const { DEFAULT_TERMS, DEFAULT_CHANGES, DEFAULT_NEEDS_INTRO } = require('../lib/proposalDoc');

const ADMIN_SCRIPT = `<script>
document.querySelectorAll('[data-add-row]').forEach(function (btn) {
  btn.addEventListener('click', function () {
    var host = document.querySelector(btn.getAttribute('data-add-row'));
    var row = host && host.querySelector('[data-row]');
    if (!row) return;
    var copy = row.cloneNode(true);
    copy.querySelectorAll('input, textarea, select').forEach(function (el) {
      if (el.type === 'checkbox') el.checked = false;
      else el.value = '';
    });
    host.appendChild(copy);
  });
});
document.querySelectorAll('[data-copy]').forEach(function (copyBtn) {
  copyBtn.addEventListener('click', function () {
    var input = document.querySelector(copyBtn.getAttribute('data-copy'));
    if (!input) return;
    function select() { input.focus(); input.select(); }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(input.value).then(function () { copyBtn.textContent = 'Copied'; }).catch(select);
    } else select();
  });
});
</script>`;

function field(name, label, value, attrs = '') {
  return `<label for="${escapeHtml(name)}">${escapeHtml(label)}</label><input id="${escapeHtml(name)}" name="${escapeHtml(name)}" value="${escapeHtml(value || '')}" ${attrs}>`;
}

function area(name, label, value) {
  return `<label for="${escapeHtml(name)}">${escapeHtml(label)}</label><textarea id="${escapeHtml(name)}" name="${escapeHtml(name)}">${escapeHtml(value || '')}</textarea>`;
}

function blankModel() {
  return {
    client_name: '',
    client_email: '',
    client_company: '',
    client_phone: '',
    title: 'AI Operations Proposal',
    subtitle: 'Phased Build',
    prepared_for: '',
    problem_summary: '',
    needs_intro: DEFAULT_NEEDS_INTRO,
    work_items: [{ area: '', how_handled: '' }, { area: '', how_handled: '' }, { area: '', how_handled: '' }],
    stages: [1, 2, 3, 4].map(() => ({ id: '', name: '', window_label: '', summary: '', approved_when: '', fee: '' })),
    needs: ['', '', '', ''],
    build_label: 'Full Build-Out',
    build_fee: '',
    build_detail: 'Paid in equal parts when each stage is approved.',
    monthly_label: 'Monthly License & Service',
    monthly_fee: '',
    monthly_detail: 'Starts once the final stage is approved, not before. Hosting, monitoring, support, and upgrades are included.',
    addon_note: 'New capabilities beyond this proposal are quoted flat and agreed in writing before that work begins.',
    terms: DEFAULT_TERMS.map((term) => ({ ...term })),
    changes_note: DEFAULT_CHANGES,
  };
}

function modelFromProposal(proposal) {
  const model = blankModel();
  model.client_name = proposal.client_name;
  model.client_email = proposal.client_email;
  model.client_company = proposal.client_company;
  model.client_phone = proposal.client_phone;
  model.title = proposal.title;
  model.subtitle = proposal.subtitle;
  model.prepared_for = proposal.prepared_for;
  model.problem_summary = proposal.problem_summary;
  model.needs_intro = proposal.needs_intro;
  model.work_items = proposal.work_items.length
    ? proposal.work_items.map((item) => ({ area: item.area, how_handled: item.how_handled }))
    : model.work_items;
  model.stages = proposal.stages.length
    ? proposal.stages.map((stage) => ({
      id: stage.id,
      name: stage.name,
      window_label: stage.window_label,
      summary: stage.summary,
      approved_when: stage.approved_when,
      fee: centsToInput(stage.fee_cents),
    }))
    : model.stages;
  model.needs = proposal.needs.length ? proposal.needs.map((need) => need.text) : model.needs;
  model.build_label = proposal.build_label;
  model.build_fee = centsToInput(proposal.build_fee_cents);
  model.build_detail = proposal.build_detail;
  model.monthly_label = proposal.monthly_label;
  model.monthly_fee = centsToInput(proposal.monthly_cents);
  model.monthly_detail = proposal.monthly_detail;
  model.addon_note = proposal.addon_note;
  model.terms = proposal.terms.length ? proposal.terms : model.terms;
  model.changes_note = proposal.changes_note;
  return model;
}

function proposalForm(model, csrf, locked, client, status) {
  if (locked) return '';
  const work = model.work_items.map((item) => `
    <div class="repeat" data-row>
      <div class="grid-2">
        <div><label>Area</label><input name="work_area" value="${escapeHtml(item.area)}" placeholder="Order intake"></div>
        <div><label>How it’s handled</label><textarea name="work_how" placeholder="What the agent does">${escapeHtml(item.how_handled)}</textarea></div>
      </div>
    </div>`).join('');
  const stages = model.stages.map((stage) => `
    <div class="repeat" data-row>
      <input type="hidden" name="stage_id" value="${escapeHtml(stage.id || '')}">
      <div class="grid-2">
        <div><label>Stage</label><input name="stage_name" value="${escapeHtml(stage.name)}" placeholder="Stage 1"></div>
        <div><label>Window</label><input name="stage_window" value="${escapeHtml(stage.window_label)}" placeholder="Days 1–15"></div>
      </div>
      <label>What gets built</label><textarea name="stage_summary">${escapeHtml(stage.summary)}</textarea>
      <div class="grid-2">
        <div><label>Approved when</label><input name="stage_approved" value="${escapeHtml(stage.approved_when)}" placeholder="The board updates on live orders"></div>
        <div><label>Fee at completion (USD)</label><input name="stage_fee" value="${escapeHtml(stage.fee)}" placeholder="1200"></div>
      </div>
    </div>`).join('');
  const needs = model.needs.map((need) => `
    <div class="repeat" data-row><label>Checklist item</label><input name="need" value="${escapeHtml(need)}" placeholder="Access to the tools the agent will use"></div>`).join('');
  const terms = model.terms.map((term) => `
    <div class="repeat" data-row>
      <label>Heading</label><input name="term_heading" value="${escapeHtml(term.heading)}">
      <label>Body</label><textarea name="term_body">${escapeHtml(term.body)}</textarea>
    </div>`).join('');

  return `<form method="post" enctype="multipart/form-data">
    <input type="hidden" name="_csrf" value="${escapeHtml(csrf)}">
    <section class="section">
      <h2>Client</h2>
      ${client ? `<input type="hidden" name="client_id" value="${client.id}">
      <p><strong>${escapeHtml(client.name)}</strong>${client.company ? ` · ${escapeHtml(client.company)}` : ''} · ${escapeHtml(client.email)}</p>
      <p class="hint"><a href="/admin/clients/${client.id}#details">Edit these details on the client profile</a></p>` : `
      <p class="hint">If this email already belongs to a client, the proposal is added to their profile.</p>
      <div class="grid-2">
        <div>${field('client_name', 'Name', model.client_name, 'required')}</div>
        <div>${field('client_email', 'Email', model.client_email, 'type="email" required')}</div>
      </div>
      <div class="grid-2">
        <div>${field('client_company', 'Company', model.client_company)}</div>
        <div>${field('client_phone', 'Phone', model.client_phone)}</div>
      </div>`}
    </section>
    <section class="section">
      <h2>Proposal</h2>
      <div class="grid-2">
        <div>${field('title', 'Title', model.title, 'required')}</div>
        <div>${field('subtitle', 'Subtitle', model.subtitle)}</div>
      </div>
      ${field('prepared_for', 'Prepared for', model.prepared_for)}
      ${area('problem_summary', 'Problem summary', model.problem_summary)}
      <label>Source PDF (optional)</label>
      <input type="file" name="source_pdf" accept="application/pdf,.pdf">
      <p class="hint">Upload a PDF, write the proposal here, or both. The client sees this page either way.</p>
    </section>
    <section class="section">
      <h2>The work the agent takes over</h2>
      <div id="work-rows">${work}</div>
      <button class="btn ghost small" type="button" data-add-row="#work-rows">Add row</button>
    </section>
    <section class="section">
      <h2>Stages</h2>
      <p class="hint">Each stage can carry the fee due when it is approved. A typical build is four stages.</p>
      <div id="stage-rows">${stages}</div>
      <button class="btn ghost small" type="button" data-add-row="#stage-rows">Add stage</button>
    </section>
    <section class="section">
      <h2>What we’ll need from you</h2>
      ${area('needs_intro', 'Intro', model.needs_intro)}
      <div id="need-rows">${needs}</div>
      <button class="btn ghost small" type="button" data-add-row="#need-rows">Add item</button>
    </section>
    <section class="section">
      <h2>Investment</h2>
      <div class="grid-2">
        <div>${field('build_label', 'Build label', model.build_label)}${field('build_fee', 'Build fee (USD)', model.build_fee)}${area('build_detail', 'How the build is paid', model.build_detail)}</div>
        <div>${field('monthly_label', 'Monthly label', model.monthly_label)}${field('monthly_fee', 'Monthly license (USD)', model.monthly_fee)}${area('monthly_detail', 'What the license includes', model.monthly_detail)}</div>
      </div>
      ${area('addon_note', 'Add-on note', model.addon_note)}
    </section>
    <section class="section">
      <h2>Terms</h2>
      <div id="term-rows">${terms}</div>
      <button class="btn ghost small" type="button" data-add-row="#term-rows">Add term</button>
      ${area('changes_note', 'Changes during the build', model.changes_note)}
    </section>
    ${!status || status === 'draft' ? `<div class="row-actions">
      <button class="btn" type="submit" name="intent" value="ready">Save and make ready to sign</button>
      <button class="btn ghost" type="submit" name="intent" value="draft">Save as draft</button>
    </div>
    <p class="hint">A draft can’t be signed and isn’t listed in the client’s login.</p>` : '<button class="btn" type="submit">Save proposal</button>'}
  </form>`;
}

function renderLogin({ csrf, error }) {
  const body = `
    <header class="topbar">${logo('/')}<div class="top-actions"><a href="/">Back to the site</a></div></header>
    <main class="wrap narrow">
      <p class="kicker">Prometheus Solutions</p>
      <h1>Admin</h1>
      <p class="lede">Simon’s desk. Proposals, signatures, the work log, and invoices.</p>
      <div class="login-card">
        ${error ? `<div class="error">${escapeHtml(error)}</div>` : ''}
        <form method="post" action="/admin/login">
          <input type="hidden" name="_csrf" value="${escapeHtml(csrf)}">
          ${field('email', 'Email', '', 'type="email" autocomplete="username" required')}
          <label for="password">Password</label>
          <input id="password" name="password" type="password" autocomplete="current-password" required>
          <p><button class="btn" type="submit">Sign in</button></p>
        </form>
      </div>
    </main>`;
  return shell({ title: 'Admin sign in — Prometheus', body });
}

function renderPassword({ csrf, email, error }) {
  const input = (name, label, complete, attrs = '') => `<label for="${name}">${label}</label><input id="${name}" name="${name}" type="password" autocomplete="${complete}" ${attrs} required>`;
  return shell({
    title: 'Change password — Admin',
    body: `<header class="topbar">${logo('/admin')}<div class="top-actions"><a href="/admin/clients">Clients</a><a href="/admin">Proposals</a></div></header>
    <main class="wrap narrow">
      <h1>Change password</h1>
      ${error ? `<div class="error">${escapeHtml(error)}</div>` : ''}
      <form method="post" action="/admin/password">
        <input type="hidden" name="_csrf" value="${escapeHtml(csrf)}">
        <input type="hidden" name="username" autocomplete="username" value="${escapeHtml(email)}">
        ${input('current', 'Current password', 'current-password')}
        ${input('password', 'New password (at least 12 characters)', 'new-password', 'minlength="12"')}
        ${input('confirm', 'Repeat new password', 'new-password', 'minlength="12"')}
        <p><button class="btn" type="submit">Change password</button></p>
      </form>
      <p class="hint">Any other devices will be signed out.</p>
    </main>`,
  });
}

function renderDashboard({ proposals, stats, notice, csrf }) {
  const rows = proposals.map((proposal) => {
    const sample = String(proposal.client_email || '').endsWith('.example') ? ' <span class="pill sample">Sample</span>' : '';
    return `<tr>
      <td><a class="rowlink" href="/admin/proposals/${proposal.id}">${escapeHtml(proposal.prepared_for || proposal.client_company || proposal.client_name)}</a>${sample}<div class="muted">${escapeHtml(proposal.title)}</div></td>
      <td>${pill(proposal.status)}${proposal.revoked_at ? ' <span class="pill void">Revoked</span>' : ''}</td>
      <td>${proposal.view_count || 0}<div class="muted">${proposal.first_viewed_at ? escapeHtml(formatTimestamp(proposal.first_viewed_at)) : 'Not opened'}</div></td>
      <td>${proposal.last_viewed_at ? escapeHtml(formatTimestamp(proposal.last_viewed_at)) : '—'}</td>
      <td>${formatMoney(proposal.outstanding_cents)}</td>
    </tr>`;
  }).join('');
  const body = `
    <header class="topbar">
      ${logo('/admin')}
      <div class="top-actions">
        <a href="/admin/clients">Clients</a>
        <a href="/admin/proposals/new">New proposal</a>
        <a href="/admin/password">Password</a>
        <a href="/">Site</a>
        <form method="post" action="/admin/logout" style="display:inline"><input type="hidden" name="_csrf" value="${escapeHtml(csrf)}"><button class="ghost small" type="submit">Log out</button></form>
      </div>
    </header>
    <main class="wrap">
      <p class="kicker">Admin</p>
      <h1>Proposals</h1>
      <p class="lede">Send a private link. You’ll see the first open, the latest open, and when it’s signed.</p>
      ${noticeBanner(notice)}
      <div class="stats">
        <div class="stat"><b>${stats.awaiting}</b><span>Awaiting signature</span></div>
        <div class="stat"><b>${stats.signed}</b><span>Signed</span></div>
        <div class="stat"><b>${stats.views}</b><span>Views</span></div>
        <div class="stat"><b>${formatMoney(stats.outstanding)}</b><span>Outstanding</span></div>
      </div>
      <p><a class="btn" href="/admin/proposals/new">New proposal</a></p>
      <div class="table-scroll">
        <table>
          <thead><tr><th>Client</th><th>Status</th><th>Views</th><th>Last open</th><th>Outstanding</th></tr></thead>
          <tbody>${rows || '<tr><td colspan="5">No proposals yet.</td></tr>'}</tbody>
        </table>
      </div>
    </main>`;
  return shell({ title: 'Admin — Prometheus', body });
}

function renderProposal(options) {
  const { csrf, model, errors, proposal, origin, notice } = options;
  const invoicePrefill = options.invoicePrefill || {};
  const client = options.client || (proposal ? {
    id: proposal.client_id, name: proposal.client_name, company: proposal.client_company, email: proposal.client_email,
  } : null);
  const locked = proposal && (proposal.locked_at || proposal.status === 'signed');
  const link = proposal ? `${origin}/portal/${proposal.token}` : '';
  const sample = proposal && String(proposal.client_email).endsWith('.example');
  const header = proposal ? `
    <p class="kicker">Proposal ${sample ? '· sample data' : ''}</p>
    <h1>${escapeHtml(proposal.prepared_for || proposal.client_name)}</h1>
    <p><a href="/admin/clients/${proposal.client_id}">Open client profile</a></p>
    <p>${pill(proposal.status)} ${proposal.revoked_at ? pill('void') : ''} ${sample ? '<span class="pill sample">Sample</span>' : ''}</p>
    <div class="card" style="padding:1rem;margin:1rem 0">
      <p class="kicker">Client link</p>
      <div class="linkbox grid-2">
        <input id="share-link" readonly value="${escapeHtml(link)}">
        <div class="row-actions" style="align-items:end">
          <button class="btn ghost" type="button" data-copy="#share-link">Copy link</button>
          <a class="btn ghost" href="${escapeHtml(link)}">Open</a>
        </div>
      </div>
      <p class="hint">No account or password needed. The link is the key. Opening it while you are signed in here does not count as a client view.</p>
      ${proposal.status === 'draft' ? '<p class="hint">This is still a draft, so the client can’t sign it. Add a summary, a stage, a work row, or a PDF, then choose “Save and make ready to sign”.</p>' : ''}
      <div class="row-actions">
        <a class="btn ghost small" href="/admin/proposals/${proposal.id}/proposal.pdf">Download PDF</a>
        ${proposal.source_pdf_path ? `<a class="btn ghost small" href="/admin/proposals/${proposal.id}/source.pdf">Uploaded PDF</a>` : ''}
        <form method="post" action="/admin/proposals/${proposal.id}/duplicate"><input type="hidden" name="_csrf" value="${escapeHtml(csrf)}"><button class="btn ghost small" type="submit">Duplicate</button></form>
      </div>
      ${!proposal.revoked_at && (proposal.status === 'sent' || proposal.status === 'viewed') ? '<p class="hint">The PDF includes a “Click to review and sign” button. Issuing a new link stops the button in copies you already sent.</p>' : ''}
      <div class="stats">
        <div class="stat"><b>${proposal.view_count || 0}</b><span>Views</span></div>
        <div class="stat"><b style="font-size:1.15rem">${proposal.first_viewed_at ? escapeHtml(formatTimestamp(proposal.first_viewed_at)) : '—'}</b><span>First view</span></div>
        <div class="stat"><b style="font-size:1.15rem">${proposal.last_viewed_at ? escapeHtml(formatTimestamp(proposal.last_viewed_at)) : '—'}</b><span>Last view</span></div>
        <div class="stat"><b>${formatMoney(proposal.invoices.filter((invoice) => invoice.status === 'open').reduce((sum, invoice) => sum + invoice.amount_cents, 0))}</b><span>Outstanding</span></div>
      </div>
      ${proposal.views.length ? `<div class="table-scroll"><table><thead><tr><th>When</th><th>IP</th><th>Browser</th></tr></thead><tbody>
        ${proposal.views.map((view) => `<tr><td>${escapeHtml(formatTimestamp(view.viewed_at))}</td><td>${escapeHtml(view.ip)}</td><td>${escapeHtml(view.user_agent)}</td></tr>`).join('')}
      </tbody></table></div>` : '<p class="muted">No client views yet.</p>'}
    </div>` : `
    <p class="kicker">New proposal</p>
    <h1>Write the offer</h1>
    <p class="lede">Same shape as a Prometheus proposal: the problem, the work table, stages with an “approved when” line, what you need, the investment, terms, and a signature.</p>`;

  const controls = proposal ? `
    <div class="row-actions noprint" style="margin:0.6rem 0 1rem">
      ${proposal.revoked_at
        ? `<form method="post" action="/admin/proposals/${proposal.id}/restore"><input type="hidden" name="_csrf" value="${escapeHtml(csrf)}"><button class="btn ghost small" type="submit">Restore link</button></form>`
        : `<form method="post" action="/admin/proposals/${proposal.id}/revoke"><input type="hidden" name="_csrf" value="${escapeHtml(csrf)}"><button class="btn ghost small" type="submit">Revoke link</button></form>`}
      <form method="post" action="/admin/proposals/${proposal.id}/rotate"><input type="hidden" name="_csrf" value="${escapeHtml(csrf)}"><button class="btn ghost small" type="submit">New link</button></form>
      ${proposal.status !== 'signed' && proposal.status !== 'void' ? `<form method="post" action="/admin/proposals/${proposal.id}/void"><input type="hidden" name="_csrf" value="${escapeHtml(csrf)}"><button class="ghost small danger" type="submit">Withdraw</button></form>` : ''}
      ${proposal.status === 'draft' ? `<form method="post" action="/admin/proposals/${proposal.id}/delete"><input type="hidden" name="_csrf" value="${escapeHtml(csrf)}"><button class="ghost small danger" type="submit">Delete draft</button></form>` : ''}
      ${proposal.source_pdf_path && !locked ? `<form method="post" action="/admin/proposals/${proposal.id}/remove-pdf"><input type="hidden" name="_csrf" value="${escapeHtml(csrf)}"><button class="ghost small" type="submit">Remove PDF</button></form>` : ''}
    </div>
    ${proposal.source_pdf_name ? `<p class="hint">Attached PDF: ${escapeHtml(proposal.source_pdf_name)}</p>` : ''}` : '';

  const audit = proposal && proposal.signature ? `
    <section class="section card" style="padding:1rem">
      <h2>Signature</h2>
      <p><strong>${escapeHtml(proposal.signature.signer_name)}</strong>, ${escapeHtml(proposal.signature.signer_title)}, ${escapeHtml(proposal.signature.signer_company)}</p>
      <p>${escapeHtml(proposal.signature.signer_email)} · ${escapeHtml(formatTimestamp(proposal.signature.signed_at))}</p>
      <p class="muted">IP ${escapeHtml(proposal.signature.ip)} · ${escapeHtml(proposal.signature.user_agent)}</p>
      <p class="hash">${escapeHtml(proposal.signature.content_hash)}</p>
      <p><a class="btn small" href="/admin/proposals/${proposal.id}/signed.pdf">Download signed PDF</a></p>
    </section>` : '';

  const activity = proposal ? `
    <section class="section" id="stages-admin">
      <h2>Stage progress</h2>
      ${proposal.stages.map((stage) => `
        <form method="post" action="/admin/stages/${stage.id}/status" class="repeat">
          <input type="hidden" name="_csrf" value="${escapeHtml(csrf)}">
          <strong>${escapeHtml(stage.name)}</strong>
          <span class="muted">${escapeHtml(stage.window_label || '')} ${stage.fee_cents ? `· ${formatMoney(stage.fee_cents)} when approved` : ''}</span>
          <div class="grid-2">
            <select name="status">
              ${['pending', 'in_progress', 'approved'].map((status) => `<option value="${status}" ${stage.status === status ? 'selected' : ''}>${status === 'pending' ? 'Not started' : status === 'in_progress' ? 'In progress' : 'Approved'}</option>`).join('')}
            </select>
            <div class="row-actions">
              <button class="btn small" type="submit">Update</button>
              <a class="btn ghost small" href="/admin/proposals/${proposal.id}?stage=${stage.id}#invoice">Invoice this stage</a>
            </div>
          </div>
        </form>`).join('') || '<p class="muted">No stages yet.</p>'}
    </section>
    <section class="section" id="work">
      <h2>Work log</h2>
      <form method="post" action="/admin/proposals/${proposal.id}/work" enctype="multipart/form-data" class="card" style="padding:1rem">
        <input type="hidden" name="_csrf" value="${escapeHtml(csrf)}">
        <div class="grid-3">
          <div><label>Date</label><input type="date" name="entry_date" value="${todayInput()}" required></div>
          <div><label>Hours</label><input name="hours" placeholder="optional"></div>
          <div><label>Status</label><select name="entry_status"><option value="done">Done</option><option value="in_progress">In progress</option><option value="blocked">Blocked</option><option value="note">Note</option></select></div>
        </div>
        <label>What you did</label><textarea name="description" required placeholder="Connected the inbox and ran the first shadow pass."></textarea>
        <label>Attachment</label><input type="file" name="attachment" accept=".pdf,.png,.jpg,.jpeg,.webp,.txt,application/pdf,image/png,image/jpeg,image/webp,text/plain">
        <p><button class="btn" type="submit">Add to the log</button></p>
      </form>
      ${proposal.entries.map((entry) => `
        <article class="repeat">
          <header style="display:flex;justify-content:space-between;gap:1rem"><strong>${escapeHtml(formatDay(entry.entry_date))}</strong>${pill(entry.status)}</header>
          <p>${escapeHtml(entry.description)}</p>
          ${entry.hours != null ? `<p class="muted">${escapeHtml(String(entry.hours))} hours</p>` : ''}
          ${(entry.attachments || []).map((file) => `<p><a href="/admin/attachments/${file.id}">${escapeHtml(file.original_name)}</a></p>`).join('')}
          <form method="post" action="/admin/work/${entry.id}/delete"><input type="hidden" name="_csrf" value="${escapeHtml(csrf)}"><button class="ghost small" type="submit">Remove</button></form>
        </article>`).join('')}
    </section>
    <section class="section" id="invoice">
      <h2>Invoices</h2>
      ${proposal.invoices.map((invoice) => `
        <article class="repeat">
          <header style="display:flex;justify-content:space-between"><strong>${escapeHtml(invoice.number)}</strong>${pill(invoice.status)}</header>
          <p>Due ${escapeHtml(formatDay(invoice.due_date))} · ${formatMoney(invoice.amount_cents)}</p>
          <ul>${invoice.lines.map((line) => `<li>${escapeHtml(line.description)} — ${escapeHtml(line.quantity)} × ${formatMoney(line.unit_amount_cents)}</li>`).join('')}</ul>
          <div class="row-actions">
            <a class="btn ghost small" href="/admin/invoices/${invoice.id}/pdf">PDF</a>
            ${invoice.status === 'open' ? `<form method="post" action="/admin/invoices/${invoice.id}/paid"><input type="hidden" name="_csrf" value="${escapeHtml(csrf)}"><button class="btn small" type="submit">Mark paid</button></form>` : ''}
            ${invoice.status === 'open' || invoice.status === 'draft' ? `<form method="post" action="/admin/invoices/${invoice.id}/void"><input type="hidden" name="_csrf" value="${escapeHtml(csrf)}"><button class="ghost small" type="submit">Void</button></form>` : ''}
          </div>
        </article>`).join('') || '<p class="muted">Nothing invoiced yet.</p>'}
      <form method="post" action="/admin/proposals/${proposal.id}/invoices" class="card" style="padding:1rem;margin-top:1rem">
        <input type="hidden" name="_csrf" value="${escapeHtml(csrf)}">
        <input type="hidden" name="stage_id" value="${escapeHtml(invoicePrefill.stage_id || '')}">
        <input type="hidden" name="billing_month" value="${escapeHtml(invoicePrefill.billing_month || '')}">
        <h3>New invoice</h3>
        <div class="grid-2">
          <div><label>Due date</label><input type="date" name="due_date" required value="${escapeHtml(invoicePrefill.due_date || plusDays(14))}"></div>
          <div><label>Status</label><select name="inv_status"><option value="open">Send to the client</option><option value="draft">Keep as draft</option></select></div>
        </div>
        <div id="line-rows">
          <div class="repeat" data-row>
            <label>Description</label><input name="line_desc" value="${escapeHtml(invoicePrefill.description || '')}" placeholder="Stage 1, approved">
            <div class="grid-2">
              <div><label>Quantity</label><input name="line_qty" value="${escapeHtml(invoicePrefill.quantity || '1')}"></div>
              <div><label>Price (USD)</label><input name="line_amount" value="${escapeHtml(invoicePrefill.amount || '')}" placeholder="1200"></div>
            </div>
          </div>
        </div>
        <button class="btn ghost small" type="button" data-add-row="#line-rows">Add line</button>
        <label>Note</label><textarea name="notes" placeholder="Optional note on the invoice"></textarea>
        <p><button class="btn" type="submit">Create invoice</button></p>
        <p class="hint">Card and ACH checkout appear on the client page only when Stripe keys are set. Without them, mark invoices paid here.</p>
      </form>
    </section>` : '';

  const body = `
    <header class="topbar">
      ${logo('/admin')}
      <div class="top-actions"><a href="/admin/clients">Clients</a><a href="/admin">Proposals</a><a href="/">Site</a></div>
    </header>
    <main class="wrap">
      ${header}
      ${noticeBanner(notice)}
      ${errorList(errors)}
      ${controls}
      ${audit}
      ${locked ? '<p class="notice">This version is locked. You can still log work, move stages, and invoice.</p>' : proposalForm(model, csrf, false, client, proposal && proposal.status)}
      ${activity}
    </main>`;
  return shell({ title: proposal ? `${proposal.title} — Admin` : 'New proposal — Admin', body, script: ADMIN_SCRIPT });
}

module.exports = {
  ADMIN_SCRIPT,
  field,
  area,
  blankModel,
  modelFromProposal,
  renderLogin,
  renderPassword,
  renderDashboard,
  renderProposal,
};
