const {
  escapeHtml, formatTimestamp, formatDay, formatHours, formatMoney, pill, logo, shell,
  errorList, noticeBanner,
} = require('./shared');
const { CLIENT_STATUSES } = require('../lib/clients');
const { ADMIN_SCRIPT, field, area } = require('./adminPages');

function page(title, inner) {
  return shell({
    title: `${title} — Admin`,
    body: `<header class="topbar">${logo('/admin')}
      <div class="top-actions"><a href="/admin/clients">Clients</a><a href="/admin">Proposals</a><a href="/admin/password">Password</a><a href="/">Site</a></div>
    </header><main class="wrap">${inner}</main>`,
    script: ADMIN_SCRIPT,
  });
}

function csrfField(csrf) {
  return `<input type="hidden" name="_csrf" value="${escapeHtml(csrf)}">`;
}

function button(csrf, action, label, klass = 'btn ghost small', extra = '') {
  return `<form method="post" action="${action}">${csrfField(csrf)}<input type="hidden" name="from" value="client">${extra}<button class="${klass}" type="submit">${label}</button></form>`;
}

function statusPill(status) {
  return `<span class="pill ${{ active: 'signed', lead: 'viewed' }[status] || ''}">${escapeHtml(CLIENT_STATUSES[status] || status)}</span>`;
}

function clientFields(client) {
  return `
    <div class="grid-2">
      <div>${field('name', 'Contact name', client.name, 'required')}</div>
      <div>${field('company', 'Company', client.company)}</div>
    </div>
    <div class="grid-2">
      <div>${field('email', 'Email', client.email, 'type="email" required')}</div>
      <div>${field('phone', 'Phone', client.phone, 'type="tel"')}</div>
    </div>
    <div class="grid-2">
      <div>${area('address', 'Billing address (printed on invoices)', client.address)}</div>
      <div><label for="status">Status</label><select id="status" name="status">
        ${Object.entries(CLIENT_STATUSES).map(([value, label]) => `<option value="${value}" ${client.status === value ? 'selected' : ''}>${label}</option>`).join('')}
      </select><p class="hint">A lead becomes a current client automatically when they sign. Paused and Past clients drop out of monthly billing reminders.</p></div>
    </div>`;
}

function renderClientList({ clients, search, status, counts, notice }) {
  const total = Object.values(counts).reduce((sum, n) => sum + n, 0);
  const tabs = [['', 'All', total], ['lead', 'Leads', counts.lead], ['active', 'Current clients', counts.active], ['paused', 'Paused', counts.paused], ['past', 'Past', counts.past]]
    .map(([value, label, n]) => `<a class="btn small ${value === status ? '' : 'ghost'}" ${value === status ? 'aria-current="page"' : ''} href="/admin/clients?status=${value}${search ? `&amp;q=${encodeURIComponent(search)}` : ''}">${label} (${n || 0})</a>`).join('');
  const rows = clients.map((client) => `<tr>
    <td><a class="rowlink" href="/admin/clients/${client.id}">${escapeHtml(client.company || client.name)}</a><div class="muted">${escapeHtml(client.name)} · ${escapeHtml(client.email)}</div></td>
    <td>${statusPill(client.status)}</td>
    <td>${client.proposal_count}</td>
    <td>${formatMoney(client.outstanding_cents)}${client.overdue_cents ? `<div class="danger">${formatMoney(client.overdue_cents)} overdue</div>` : ''}</td>
    <td>${escapeHtml(formatTimestamp(client.last_activity))}</td>
  </tr>`).join('');
  return page('Clients', `
    <p class="kicker">Admin</p>
    <h1>Clients</h1>
    ${noticeBanner(notice)}
    <nav class="row-actions" aria-label="Filter by status">${tabs}</nav>
    <form method="get" action="/admin/clients" class="grid-2" style="margin:1rem 0">
      ${status ? `<input type="hidden" name="status" value="${status}">` : ''}
      <input name="q" value="${escapeHtml(search)}" placeholder="Search name, company, or email" aria-label="Search clients">
      <div class="row-actions"><button class="btn ghost" type="submit">Search</button><a class="btn" href="/admin/clients/new?status=${status || 'lead'}">New ${status && status !== 'lead' ? 'client' : 'lead'}</a></div>
    </form>
    <div class="table-scroll"><table>
      <thead><tr><th>Client</th><th>Status</th><th>Proposals</th><th>Outstanding</th><th>Last activity</th></tr></thead>
      <tbody>${rows || `<tr><td colspan="5">${search || status ? 'No one matches this view.' : 'No clients yet.'}</td></tr>`}</tbody>
    </table></div>`);
}

function renderNewClient({ csrf, client, errors }) {
  return page('New client', `
    <h1>New client</h1>
    ${errorList(errors)}
    <form method="post" action="/admin/clients">${csrfField(csrf)}${clientFields(client)}
      <p><button class="btn" type="submit">Save client</button></p>
    </form>`);
}

function proposalCard(proposal, csrf) {
  const base = `/admin/proposals/${proposal.id}`;
  const signed = proposal.status === 'signed';
  const editable = !signed && proposal.status !== 'void';
  const stageTotal = proposal.stages.reduce((sum, stage) => sum + stage.fee_cents, 0);
  const mismatch = stageTotal > 0 && stageTotal !== proposal.build_fee_cents;
  return `<article class="card" style="padding:1rem;margin:0.8rem 0">
    <header style="display:flex;justify-content:space-between;gap:1rem"><h3 style="margin:0">${escapeHtml(proposal.title)}</h3><span>${pill(proposal.status)}${proposal.revoked_at ? ' <span class="pill void">Link off</span>' : ''}</span></header>
    <p class="muted">${formatMoney(proposal.build_fee_cents)} build${proposal.monthly_cents ? ` · ${formatMoney(proposal.monthly_cents)} / month` : ''} · updated ${escapeHtml(formatTimestamp(proposal.updated_at))}</p>
    ${mismatch ? `<p class="danger">Check the pricing: stage fees add up to ${formatMoney(stageTotal)}, but the build fee is ${formatMoney(proposal.build_fee_cents)}.</p>` : ''}
    <div class="row-actions">
      <a class="btn small" href="${base}">${editable ? 'Edit' : 'Open'}</a>
      <a class="btn ghost small" href="${base}/proposal.pdf">Download PDF</a>
      ${proposal.source_pdf_path ? `<a class="btn ghost small" href="${base}/source.pdf">Uploaded PDF</a>` : ''}
      ${signed ? `<a class="btn ghost small" href="${base}/signed.pdf">Signed copy</a>` : ''}
      ${button(csrf, `${base}/duplicate`, 'Duplicate')}
      <a class="btn ghost small" href="${base}#invoice">New invoice</a>
    </div>
  </article>`;
}

function progressBlock(proposal, csrf) {
  const done = proposal.stages.filter((stage) => stage.status === 'approved').length;
  return `<article class="card" style="padding:1rem;margin:0.8rem 0">
    <h3 style="margin:0">${escapeHtml(proposal.title)}</h3>
    <p class="muted">${done} of ${proposal.stages.length} stages approved</p>
    <progress value="${done}" max="${proposal.stages.length}" style="width:100%;accent-color:var(--ember)" aria-label="Stages approved"></progress>
    ${proposal.stages.map((stage) => {
    const billed = proposal.invoices.filter((invoice) => invoice.stage_id === stage.id && invoice.status !== 'void');
    return `<div class="repeat">
      <div style="display:flex;justify-content:space-between;gap:1rem"><strong>${escapeHtml(stage.name)}</strong>${pill(stage.status)}</div>
      <p class="muted">${[stage.window_label, stage.fee_cents ? formatMoney(stage.fee_cents) : '', billed.length ? `Invoiced: ${billed.map((invoice) => invoice.number).join(', ')}` : ''].filter(Boolean).map(escapeHtml).join(' · ')}</p>
      <div class="row-actions">
        ${[['pending', 'Not started'], ['in_progress', 'In progress'], ['approved', 'Approved']].filter(([value]) => value !== stage.status)
    .map(([value, label]) => button(csrf, `/admin/stages/${stage.id}/status`, `Mark ${label.toLowerCase()}`, 'btn ghost small', `<input type="hidden" name="status" value="${value}">`)).join('')}
      </div>
    </div>`;
  }).join('')}
  </article>`;
}

function renderClientProfile({ csrf, profile, errors, notice, setupLink, origin, draft }) {
  const { client, proposals, invoices, entries, ready, totals } = profile;
  const form = draft || client;
  const logTargets = proposals.filter((proposal) => proposal.status !== 'void');
  const staged = proposals.filter((proposal) => proposal.status === 'signed' && proposal.stages.length);

  return page(client.company || client.name, `
    <p class="kicker">Client</p>
    <h1>${escapeHtml(client.company || client.name)}</h1>
    <p>${statusPill(client.status)} ${escapeHtml(client.name)} · <a href="mailto:${escapeHtml(client.email)}">${escapeHtml(client.email)}</a>${client.phone ? ` · <a href="tel:${escapeHtml(client.phone.replace(/[^\d+]/g, ''))}">${escapeHtml(client.phone)}</a>` : ''}</p>
    ${noticeBanner(notice)}
    ${errorList(errors)}
    <div class="stats">
      <div class="stat"><b>${formatMoney(totals.build_signed)}</b><span>Signed builds</span>${totals.monthly_signed ? `<div class="muted">+ ${formatMoney(totals.monthly_signed)} / month</div>` : ''}</div>
      <div class="stat"><b>${formatMoney(totals.paid)}</b><span>Paid</span></div>
      <div class="stat"><b>${formatMoney(totals.outstanding)}</b><span>Outstanding</span>${totals.overdue ? `<div class="danger">${formatMoney(totals.overdue)} overdue</div>` : ''}</div>
      <div class="stat"><b>${formatMoney(totals.ready)}</b><span>Ready to bill</span></div>
    </div>
    <nav class="row-actions" aria-label="Sections">
      <a class="btn" href="/admin/proposals/new?client=${client.id}">New proposal</a>
      <a class="btn ghost" href="#billing">Billing</a><a class="btn ghost" href="#progress">Progress</a><a class="btn ghost" href="#work">Work log</a><a class="btn ghost" href="#activity">Notes &amp; activity</a><a class="btn ghost" href="#details">Details</a>
    </nav>

    <section class="section" id="proposals"><h2>Proposals</h2>
      ${proposals.map((proposal) => proposalCard(proposal, csrf)).join('') || '<p class="muted">No proposals yet.</p>'}
    </section>

    <section class="section" id="billing"><h2>Billing</h2>
      ${ready.length ? `<div class="card" style="padding:1rem;margin-bottom:1rem"><h3 style="margin-top:0">Ready to bill</h3>
        ${ready.map((item) => `<div class="repeat" style="display:flex;justify-content:space-between;gap:1rem;align-items:center"><span>${escapeHtml(item.label)} · ${formatMoney(item.amount_cents)}<br><span class="muted">${escapeHtml(item.proposal.title)}</span></span><a class="btn small" href="/admin/proposals/${item.proposal.id}?${escapeHtml(item.query)}#invoice">Create invoice</a></div>`).join('')}
      </div>` : '<p class="muted">Nothing is waiting to be billed. Approved stages and this month’s service fee appear here until you invoice them.</p>'}
      ${invoices.length ? `<div class="table-scroll"><table>
        <thead><tr><th>Invoice</th><th>For</th><th>Due</th><th>Amount</th><th>Status</th><th></th></tr></thead>
        <tbody>${invoices.map((invoice) => `<tr>
          <td><a href="/admin/invoices/${invoice.id}/pdf">${escapeHtml(invoice.number)}</a></td>
          <td>${escapeHtml(invoice.lines.map((line) => line.description).join(', '))}<div class="muted">${escapeHtml(invoice.proposal_title)}</div></td>
          <td>${escapeHtml(formatDay(invoice.due_date))}</td>
          <td>${formatMoney(invoice.amount_cents)}</td>
          <td>${pill(invoice.status)}${invoice.status === 'open' && invoice.due_date < profile.today ? ' <span class="pill blocked">Overdue</span>' : ''}</td>
          <td><div class="row-actions">${invoice.status === 'open' ? button(csrf, `/admin/invoices/${invoice.id}/paid`, 'Mark paid', 'btn small') : ''}${invoice.status === 'open' || invoice.status === 'draft' ? button(csrf, `/admin/invoices/${invoice.id}/void`, 'Void', 'ghost small') : ''}</div></td>
        </tr>`).join('')}</tbody></table></div>` : '<p class="muted">Nothing invoiced yet.</p>'}
    </section>

    <section class="section" id="progress"><h2>Progress</h2>
      ${staged.map((proposal) => progressBlock(proposal, csrf)).join('') || '<p class="muted">Stages appear here once a proposal is signed.</p>'}
    </section>

    <section class="section" id="work"><h2>Work log</h2>
      <p class="muted">${entries.length} ${entries.length === 1 ? 'entry' : 'entries'}${totals.hours ? ` · ${formatHours(totals.hours)} hours` : ''}. Clients see this log after they sign.</p>
      ${logTargets.length ? `<form method="post" action="/admin/clients/${client.id}/work" enctype="multipart/form-data" class="card" style="padding:1rem">
        ${csrfField(csrf)}
        <label for="proposal_id">Proposal</label><select id="proposal_id" name="proposal_id">${logTargets.map((proposal) => `<option value="${proposal.id}">${escapeHtml(proposal.title)}</option>`).join('')}</select>
        <div class="grid-3">
          <div><label for="entry_date">Date</label><input id="entry_date" type="date" name="entry_date" value="${profile.today}" required></div>
          <div><label for="hours">Hours</label><input id="hours" name="hours" placeholder="optional"></div>
          <div><label for="entry_status">Status</label><select id="entry_status" name="entry_status"><option value="done">Done</option><option value="in_progress">In progress</option><option value="blocked">Blocked</option><option value="note">Note</option></select></div>
        </div>
        <label for="description">What you did</label><textarea id="description" name="description" required></textarea>
        <label for="attachment">Attachment</label><input id="attachment" type="file" name="attachment" accept=".pdf,.png,.jpg,.jpeg,.webp,.txt">
        <p><button class="btn" type="submit">Add to the log</button></p>
      </form>` : '<p class="muted">Create a proposal first. Work is logged against it.</p>'}
      ${entries.map((entry) => `<article class="repeat">
        <header style="display:flex;justify-content:space-between;gap:1rem"><strong>${escapeHtml(formatDay(entry.entry_date))}</strong>${pill(entry.status)}</header>
        <p>${escapeHtml(entry.description)}</p>
        <p class="muted">${escapeHtml(entry.proposal_title)}${entry.hours != null ? ` · ${escapeHtml(formatHours(entry.hours))} hours` : ''}</p>
        ${entry.attachments.map((file) => `<p><a href="/admin/attachments/${file.id}">${escapeHtml(file.original_name)}</a></p>`).join('')}
        ${button(csrf, `/admin/work/${entry.id}/delete`, 'Remove', 'ghost small')}
      </article>`).join('')}
    </section>

    <section class="section" id="activity"><h2>Notes &amp; activity</h2>
      <form method="post" action="/admin/clients/${client.id}/notes">${csrfField(csrf)}
        ${area('body', 'Private note (the client never sees this)', '')}
        <p><button class="btn" type="submit">Add note</button></p>
      </form>
      ${profile.timeline.map((event) => `<article class="repeat">
        <p class="muted" style="margin:0">${escapeHtml(formatTimestamp(event.at))} · ${escapeHtml(event.kind)}</p>
        <p style="margin:0.3rem 0;white-space:pre-line">${escapeHtml(event.text)}</p>
        ${event.noteId ? button(csrf, `/admin/clients/${client.id}/notes/${event.noteId}/delete`, 'Delete note', 'ghost small') : ''}
      </article>`).join('') || '<p class="muted">Nothing yet.</p>'}
    </section>

    <section class="section" id="details"><h2>Details</h2>
      <form method="post" action="/admin/clients/${client.id}">${csrfField(csrf)}${clientFields(form)}
        <p><button class="btn" type="submit">Save details</button></p>
      </form>
      <h3>Client login</h3>
      <p class="muted">${profile.hasLogin ? 'This client has set a password.' : 'This client has not set a password yet.'} They sign in at ${escapeHtml(origin)}/portal/login.</p>
      ${setupLink ? `<div class="linkbox grid-2"><input id="setup-link" readonly value="${escapeHtml(setupLink)}" aria-label="Login setup link"><div class="row-actions"><button class="btn ghost" type="button" data-copy="#setup-link">Copy login setup link</button></div></div>
      <p class="hint">Send it only to ${escapeHtml(client.email)}. It works once, for 7 days.</p>` : button(csrf, `/admin/clients/${client.id}/login-link`, profile.hasLogin ? 'Create password reset link' : 'Create login setup link')}
      ${proposals.length ? '' : `<h3>Remove</h3>${button(csrf, `/admin/clients/${client.id}/delete`, 'Delete client', 'ghost small danger')}`}
    </section>`);
}

module.exports = { renderClientList, renderNewClient, renderClientProfile };
