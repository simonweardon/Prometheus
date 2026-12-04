const nodemailer = require('nodemailer');

const captured = [];

function clearCaptured() {
  captured.length = 0;
}

function notifyAddress() {
  return process.env.NOTIFY_EMAIL || process.env.ADMIN_EMAIL || '';
}

function firstViewEmailsEnabled() {
  return process.env.NOTIFY_ON_FIRST_VIEW !== 'false' && process.env.NOTIFY_ON_FIRST_VIEW !== '0';
}

async function sendMail({ to, subject, text }) {
  if (!to) return { skipped: true, reason: 'no recipient' };
  if (process.env.MAIL_CAPTURE === '1') {
    captured.push({ to, subject, text });
    return { captured: true };
  }
  const host = process.env.SMTP_HOST;
  if (!host) {
    console.log(`[mail skipped — set SMTP_HOST] ${subject} -> ${to}`);
    return { skipped: true, reason: 'smtp not configured' };
  }
  const port = Number(process.env.SMTP_PORT || 587);
  const transporter = nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    auth: process.env.SMTP_USER
      ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS || '' }
      : undefined,
  });
  await transporter.sendMail({
    from: process.env.SMTP_FROM || process.env.SMTP_USER || 'noreply@getprometheussolutions.com',
    to,
    subject,
    text,
  });
  return { sent: true };
}

module.exports = {
  captured,
  clearCaptured,
  notifyAddress,
  firstViewEmailsEnabled,
  sendMail,
};
