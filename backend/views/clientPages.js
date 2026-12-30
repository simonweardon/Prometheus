const { escapeHtml, formatMoney, pill, logo, shell, errorList } = require('./shared');

function page(title, inner, wide) {
  return shell({
    title,
    body: `<main style="max-width:${wide ? 860 : 460}px;margin:0 auto;padding:3rem 1.25rem">${logo('/')}${inner}</main>`,
  });
}

function csrfField(csrf) {
  return `<input type="hidden" name="_csrf" value="${escapeHtml(csrf)}">`;
}

function renderClientLogin({ csrf, error, email = '' }) {
  return page('Client login', `
    <h1>Client login</h1>
    ${errorList(error ? [error] : [])}
    <form method="post" action="/portal/login">
      ${csrfField(csrf)}
      <label for="email">Email</label>
      <input id="email" name="email" type="email" autocomplete="username" required value="${escapeHtml(email)}">
      <label for="password">Password</label>
      <input id="password" name="password" type="password" autocomplete="current-password" required>
      <p><button class="btn" type="submit">Sign in</button></p>
    </form>
    <p class="hint">No login yet, or forgot your password? Email <a href="mailto:simon@getprometheussolutions.com">simon@getprometheussolutions.com</a> for a setup link.</p>`);
}

function renderSetup({ csrf, email, token, error, min }) {
  return page('Set your password', `
    <h1>Set your password</h1>
    <p>For ${escapeHtml(email)}</p>
    ${errorList(error ? [error] : [])}
    <form method="post" action="/portal/setup/${escapeHtml(token)}">
      ${csrfField(csrf)}
      <input type="hidden" name="username" autocomplete="username" value="${escapeHtml(email)}">
      <label for="password">Password (at least ${min} characters)</label>
      <input id="password" name="password" type="password" autocomplete="new-password" minlength="${min}" required>
      <label for="confirm">Repeat password</label>
      <input id="confirm" name="confirm" type="password" autocomplete="new-password" minlength="${min}" required>
      <p><button class="btn" type="submit">Save and sign in</button></p>
    </form>`);
}

function renderSetupExpired() {
  return page('Link expired', `
    <h1>This link has expired</h1>
    <p>Setup links work once and last seven days. Ask Prometheus for a new one, or <a href="/portal/login">sign in</a> if you already set a password.</p>`);
}

function renderAccount({ csrf, email, proposals }) {
  const items = proposals.map((item) => {
    const signed = item.status === 'signed';
    return `
    <article class="card" style="padding:1rem;margin:1rem 0">
      <h2>${escapeHtml(item.title)}</h2>
      <p>${escapeHtml(item.prepared_for || item.subtitle)} ${pill(item.status)}</p>
      ${item.outstanding_cents ? `<p>Outstanding: ${formatMoney(item.outstanding_cents)}</p>` : ''}
      <p><a class="btn small" href="/portal/${escapeHtml(item.token)}${signed ? '' : '#sign'}">${signed ? 'Open' : 'Review and sign'}</a></p>
    </article>`;
  }).join('');
  return page('Your proposals', `
    <h1>Your proposals</h1>
    <form method="post" action="/portal/logout">${csrfField(csrf)}
      <p class="muted">Signed in as ${escapeHtml(email)} <button class="btn ghost small" type="submit">Sign out</button></p>
    </form>
    ${items || '<p>There is nothing here yet.</p>'}`, true);
}

module.exports = { renderClientLogin, renderSetup, renderSetupExpired, renderAccount };
