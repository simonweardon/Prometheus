const fs = require('fs');
const path = require('path');
const { formatMoney, centsToInput } = require('../lib/money');

const css = fs.readFileSync(path.join(__dirname, 'theme.css'), 'utf8');

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[char]));
}

function paragraphs(text) {
  return String(text || '')
    .split(/\n{2,}/)
    .map((block) => `<p>${escapeHtml(block).replace(/\n/g, '<br>')}</p>`)
    .join('');
}

function formatTimestamp(iso) {
  if (!iso) return '—';
  const zone = process.env.DISPLAY_TIMEZONE || 'America/New_York';
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(iso));
  } catch (err) {
    return iso;
  }
}

function formatDay(ymd) {
  if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return ymd || '';
  const [year, month, day] = ymd.split('-').map(Number);
  const names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${names[month - 1]} ${day}, ${year}`;
}

function formatHours(hours) {
  if (hours == null || hours === '') return '';
  const n = Number(hours);
  if (!Number.isFinite(n)) return '';
  return n.toFixed(2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1');
}

const STATUS = {
  draft: 'Draft',
  sent: 'Ready',
  viewed: 'Viewed',
  signed: 'Signed',
  void: 'Withdrawn',
  pending: 'Not started',
  in_progress: 'In progress',
  approved: 'Approved',
  open: 'Outstanding',
  paid: 'Paid',
  note: 'Note',
  done: 'Done',
  blocked: 'Blocked',
};

function pill(status) {
  return `<span class="pill ${escapeHtml(status)}">${escapeHtml(STATUS[status] || status)}</span>`;
}

function logo(href) {
  return `<a class="brand" href="${escapeHtml(href)}"><svg viewBox="255 185 450 585" aria-hidden="true"><g fill="currentColor"><path d="M267 323 H382 L336 393 Z"/><path d="M597 323 H692 V455 C692 545 632 606 522 613 L548 584 C600 570 626 530 626 470 V352 Z"/><path d="M328 540 H552 L468 612 L436 760 L418 598 Z"/><rect x="327" y="617" width="67" height="91"/></g><path fill="#E2421E" d="M410 310 C398 362 352 392 351 452 C350 496 380 520 412 527 C394 494 402 456 428 428 C444 410 442 384 426 364 C413 348 409 330 410 310 Z"/><path fill="#F06A1E" d="M478 196 C440 222 430 272 456 322 C481 370 476 420 453 460 C440 485 441 510 468 527 C532 510 576 470 576 410 C576 340 522 302 496 262 C483 242 474 218 478 196 Z"/></svg><span class="word">Prome<span>theus</span></span></a>`;
}

function shell({ title, body, klass = '', script = '' }) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<meta name="referrer" content="no-referrer">
<meta name="theme-color" content="#0D0B08">
<title>${escapeHtml(title)}</title>
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 120'%3E%3Cpath fill='%23F0EAE0' d='M66 42C84 42 93 52 93 63S84 84 66 84V73C78 73 82 69 82 63S78 53 66 53Z'/%3E%3Cpath fill='%23E2421E' d='M50 8C56 25 69 33 66 52 64 67 54 74 50 80 46 74 33 66 35 50 36 39 45 37 47 26Z'/%3E%3C/svg%3E">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Cinzel:wght@400;500&family=Cormorant+Garamond:ital,wght@0,500;0,600;1,500&family=Lato:wght@300;400;700&display=swap" referrerpolicy="no-referrer">
<style>${css}</style>
</head>
<body class="${escapeHtml(klass)}">
${body}
${script}
</body>
</html>`;
}

function errorList(errors) {
  if (!errors || !errors.length) return '';
  return `<div class="error"><ul>${errors.map((error) => `<li>${escapeHtml(error)}</li>`).join('')}</ul></div>`;
}

function noticeBanner(notice) {
  if (!notice) return '';
  return `<div class="notice">${escapeHtml(notice)}</div>`;
}

function todayInput() {
  return new Date().toISOString().slice(0, 10);
}

function plusDays(days) {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

module.exports = {
  escapeHtml,
  paragraphs,
  formatTimestamp,
  formatDay,
  formatHours,
  formatMoney,
  centsToInput,
  pill,
  logo,
  shell,
  errorList,
  noticeBanner,
  todayInput,
  plusDays,
};
