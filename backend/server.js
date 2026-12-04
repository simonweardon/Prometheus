const { createApp } = require('./app');

if (require.main === module) {
  const app = createApp();
  const port = Number(process.env.PORT || 3001);
  const host = process.env.BIND_HOST || '0.0.0.0';
  app.listen(port, host, () => {
    const stripe = process.env.STRIPE_SECRET_KEY ? 'on' : 'off';
    const mail = process.env.SMTP_HOST ? 'on' : 'off';
    console.log(`Prometheus portal listening on ${host}:${port} (stripe ${stripe}, email ${mail})`);
  });
}

module.exports = { createApp };
