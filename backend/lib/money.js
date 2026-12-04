function parseDollars(input, label) {
  const raw = String(input ?? '').trim().replace(/[$,\s]/g, '');
  if (!raw) return { cents: 0 };
  const match = raw.match(/^(\d+)(?:\.(\d{1,2}))?$/);
  if (!match) return { error: `${label} should look like 1250 or 1250.00.` };
  const cents = Number(match[1]) * 100 + Number((match[2] || '').padEnd(2, '0'));
  if (!Number.isSafeInteger(cents) || cents > 100_000_000) {
    return { error: `${label} is too large.` };
  }
  return { cents };
}

function centsToInput(cents) {
  const n = Number(cents) || 0;
  if (!n) return '';
  const whole = Math.trunc(n / 100);
  const frac = String(Math.abs(n % 100)).padStart(2, '0');
  if (frac === '00') return String(whole);
  return `${whole}.${frac}`;
}

function formatMoney(cents) {
  const n = Number(cents) || 0;
  const sign = n < 0 ? '-' : '';
  const abs = Math.abs(n);
  const whole = Math.trunc(abs / 100);
  const frac = String(abs % 100).padStart(2, '0');
  return `${sign}$${whole.toLocaleString('en-US')}.${frac}`;
}

function parseQuantity(input) {
  const raw = String(input ?? '').trim();
  if (!raw) return { error: 'Enter a quantity.' };
  if (!/^\d+(\.\d{1,2})?$/.test(raw)) return { error: 'Quantity should look like 1 or 1.5.' };
  const match = raw.match(/^(\d+)(?:\.(\d{1,2}))?$/);
  const hundredths = Number(match[1]) * 100 + Number((match[2] || '').padEnd(2, '0'));
  if (hundredths <= 0) return { error: 'Quantity must be greater than zero.' };
  if (hundredths > 10_000_000) return { error: 'Quantity is too large.' };
  return { quantity: raw, hundredths };
}

function lineAmountCents(quantity, unitAmountCents) {
  const parsed = parseQuantity(quantity);
  if (parsed.error) throw new Error(parsed.error);
  const unit = Number(unitAmountCents);
  if (!Number.isInteger(unit) || unit < 0) throw new Error('Invalid unit amount.');
  return Math.round((parsed.hundredths * unit) / 100);
}

function sumLinesCents(lines) {
  return lines.reduce((sum, line) => sum + lineAmountCents(line.quantity, line.unit_amount_cents), 0);
}

module.exports = {
  parseDollars,
  centsToInput,
  formatMoney,
  parseQuantity,
  lineAmountCents,
  sumLinesCents,
};
