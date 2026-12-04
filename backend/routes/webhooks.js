const express = require('express');
const { constructEvent, paymentsEnabled } = require('../lib/payments');
const { markPaid } = require('../lib/store');

function wrap(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

function createWebhookRouter() {
  const router = express.Router();
  router.post('/stripe', express.raw({ type: 'application/json' }), wrap(async (req, res) => {
    if (!paymentsEnabled()) return res.status(404).json({ error: 'Stripe is not configured.' });
    const event = constructEvent(req.body, req.get('stripe-signature') || '');
    const session = event.data && event.data.object;
    const paidNow = event.type === 'checkout.session.async_payment_succeeded'
      || (event.type === 'checkout.session.completed' && session && session.payment_status === 'paid');
    if (paidNow && session && session.metadata && session.metadata.invoice_id) {
      markPaid(req.app.locals.db, Number(session.metadata.invoice_id), 'stripe');
    }
    res.json({ received: true });
  }));
  return router;
}

module.exports = { createWebhookRouter };
