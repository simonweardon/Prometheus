const express = require('express');
const {
  cookieOptions, ensureCsrfSession, requireCsrf, limiter, sessionSecret,
} = require('../middleware/auth');
const { HttpError } = require('../lib/httpError');
const {
  findBySetupToken, passwordProblem, setPassword, verifyLogin, createClientSession,
  accountForSession, deleteClientSession, proposalsForEmail, MIN_PASSWORD,
} = require('../lib/clientAccounts');
const { renderClientLogin, renderSetup, renderSetupExpired, renderAccount } = require('../views/clientPages');

const CLIENT_COOKIE = 'prom_client';

// Mounted on /portal ahead of the token routes, which take any other path.
function createClientRouter() {
  const router = express.Router();
  const loginLimiter = limiter(8, 15 * 60 * 1000);
  const setupLimiter = limiter(20, 15 * 60 * 1000);

  router.use(['/login', '/logout', '/account', '/setup'], (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!sessionSecret()) return next(new HttpError(503, 'Client login is not available yet.'));
    req.client = accountForSession(req.app.locals.db, req.cookies[CLIENT_COOKIE]);
    next();
  });

  function signIn(req, res, accountId) {
    const db = req.app.locals.db;
    deleteClientSession(db, req.cookies[CLIENT_COOKIE]);
    res.cookie(CLIENT_COOKIE, createClientSession(db, accountId), cookieOptions());
    res.redirect('/portal/account');
  }

  router.get('/', (req, res) => res.redirect('/portal/account'));

  router.get('/login', (req, res) => {
    if (req.client) return res.redirect('/portal/account');
    const session = ensureCsrfSession(req, res);
    res.type('html').send(renderClientLogin({ csrf: session.csrf_token }));
  });

  router.post('/login', loginLimiter, requireCsrf, (req, res) => {
    const email = String(req.body.email || '');
    const account = verifyLogin(req.app.locals.db, email, req.body.password);
    if (!account) {
      return res.status(401).type('html').send(renderClientLogin({
        csrf: req.session.csrf_token, email, error: 'Email or password is wrong.',
      }));
    }
    signIn(req, res, account.id);
  });

  router.get('/setup/:setupToken', setupLimiter, (req, res) => {
    const account = findBySetupToken(req.app.locals.db, req.params.setupToken);
    if (!account) return res.status(410).type('html').send(renderSetupExpired());
    const session = ensureCsrfSession(req, res);
    res.type('html').send(renderSetup({
      csrf: session.csrf_token, email: account.email, token: req.params.setupToken, min: MIN_PASSWORD,
    }));
  });

  router.post('/setup/:setupToken', setupLimiter, requireCsrf, (req, res) => {
    const db = req.app.locals.db;
    const account = findBySetupToken(db, req.params.setupToken);
    if (!account) return res.status(410).type('html').send(renderSetupExpired());
    const password = String(req.body.password || '');
    const error = passwordProblem(password, String(req.body.confirm || ''));
    if (error) {
      return res.status(400).type('html').send(renderSetup({
        csrf: req.session.csrf_token, email: account.email, token: req.params.setupToken, error, min: MIN_PASSWORD,
      }));
    }
    setPassword(db, account.id, password);
    signIn(req, res, account.id);
  });

  router.get('/account', (req, res) => {
    if (!req.client) return res.redirect('/portal/login');
    const session = ensureCsrfSession(req, res);
    res.type('html').send(renderAccount({
      csrf: session.csrf_token,
      email: req.client.email,
      proposals: proposalsForEmail(req.app.locals.db, req.client.email),
    }));
  });

  router.post('/logout', requireCsrf, (req, res) => {
    deleteClientSession(req.app.locals.db, req.cookies[CLIENT_COOKIE]);
    res.clearCookie(CLIENT_COOKIE, cookieOptions());
    res.redirect('/portal/login');
  });

  return router;
}

module.exports = { createClientRouter };
