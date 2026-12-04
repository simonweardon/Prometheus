const { lineAmountCents } = require('./money');

function paymentsEnabled() {
  return Boolean(process.env.STRIPE_SECRET_KEY);
}

function paymentMethodTypes() {
  const raw = process.env.STRIPE_PAYMENT_METHOD_TYPES || 'card';
  const allowed = new Set(['card', 'us_bank_account']);
  const types = raw.split(',').map((part) => part.trim()).filter((part) => allowed.has(part));
  return types.length ? types : ['card'];
}

function stripeClient() {
  if (!paymentsEnabled()) return null;
  return require('stripe')(process.env.STRIPE_SECRET_KEY);
}

async function createCheckoutSession({ invoice, email, successUrl, cancelUrl }) {
  const stripe = stripeClient();
  if (!stripe) {
    const error = new Error('Stripe is not configured.');
    error.status = 501;
    throw error;
  }
  const lineItems = invoice.lines.map((line) => ({
    quantity: 1,
    price_data: {
      currency: 'usd',
      unit_amount: lineAmountCents(line.quantity, line.unit_amount_cents),
      product_data: { name: String(line.description).slice(0, 120) || invoice.number },
    },
  })).filter((item) => item.price_data.unit_amount > 0);
  if (!lineItems.length) {
    const error = new Error('This invoice has no payable amount.');
    error.status = 400;
    throw error;
  }
  return stripe.checkout.sessions.create({
    mode: 'payment',
    payment_method_types: paymentMethodTypes(),
    customer_email: email || undefined,
    client_reference_id: String(invoice.id),
    metadata: { invoice_id: String(invoice.id) },
    line_items: lineItems,
    success_url: successUrl,
    cancel_url: cancelUrl,
  });
}

async function retrieveSession(sessionId) {
  const stripe = stripeClient();
  if (!stripe || !sessionId) return null;
  return stripe.checkout.sessions.retrieve(sessionId);
}

function constructEvent(rawBody, signature) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  const stripe = stripeClient();
  if (!stripe || !secret) {
    const error = new Error('Stripe webhooks are not configured.');
    error.status = 501;
    throw error;
  }
  try {
    return stripe.webhooks.constructEvent(rawBody, signature, secret);
  } catch (err) {
    const error = new Error('Invalid Stripe signature.');
    error.status = 400;
    throw error;
  }
}

module.exports = {
  paymentsEnabled,
  paymentMethodTypes,
  createCheckoutSession,
  retrieveSession,
  constructEvent,
};
