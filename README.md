# Prometheus Solutions

The public marketing site for [Prometheus Solutions](https://getprometheussolutions.com), plus a private proposal and client portal.

The homepage is the single file `First`. nginx serves it as `/`. Nothing in this README changes that page except the Login link, which now opens `/admin/login`.

## Where the site runs

Production is the Railway project **Prometheus Solutions**, service **Prometheus Solutions Website**.

- Source: `simonweardon/Prometheus`, branch `main`
- Builder: the root `Dockerfile` (Railway uses a Dockerfile when the repo has one)
- Public URL: `https://getprometheussolutions.com`
- Railway URL: `https://prometheus-production-ce5e.up.railway.app`
- Region: `us-west2`, one replica
- Volume `prometheus-data` mounted at `/data` (SQLite and uploads)

There is no separate backend service and no Postgres database on this project. The image runs nginx and Node together. nginx serves the marketing site and proxies `/admin`, `/portal`, `/webhooks`, and `/health` to Node on `127.0.0.1:3001`.

The previous portal (password logins, quotes, a different invoice table) lived in `/data/prometheus.db`. This app does not open that file. It creates `/data/portal.db` beside it. Old rows stay on the volume and are not imported, because they are a different product.

## The portal

Simon writes a proposal in `/admin` (structured form and/or a PDF) and gets one unguessable link. The client opens `/portal/<token>` with no account. After they sign, that same link is their portal: stages, the work log, and invoices.

- **Proposals** follow the two-page Prometheus shape: problem, the work the agent takes over, stages with an “approved when” line, what we’ll need, investment (build fee paid per stage, plus a monthly license), terms, and a two-party signature block.
- **Views.** Each client open records the time, IP, and user agent. Admin shows the first view, the last view, and the count. Opening the link while signed in as admin does not count.
- **Signing.** Full name, title, company, email, an agree checkbox, and Sign. The audit row stores the time, IP, user agent, and the SHA-256 of the exact version. That version locks. A signed PDF (the proposal, or the uploaded PDF, plus a certificate page) is stored for both sides.
- **Work log.** Date, description, optional hours, status, and an optional attachment.
- **Invoices.** Line items, due date, `PS-YYYY-####`, optional tie to a stage, PDF, mark paid, and an outstanding total. Draft invoices stay off the client page.
- **Stripe** is optional. With no keys, nothing tries to charge a card. With `STRIPE_SECRET_KEY`, the client gets a Pay button that opens Stripe Checkout. Add `us_bank_account` only if that Stripe account has ACH enabled.

## Local setup

```bash
cd backend
cp .env.example .env
# set SESSION_SECRET and ADMIN_PASSWORD (12+ characters)
npm install
npm test
npm start
```

Admin: `http://localhost:3001/admin/login`  
Marketing page (when you run Node directly): `http://localhost:3001/`

Fictional sample proposals (Harbor & Pine Studio and Northline Supply Co., both `@*.example`):

```bash
SEED_DEMO=1 npm run seed
```

Or the whole site in Docker, with sample data and a local-only admin password:

```bash
docker compose up --build
# http://localhost:8080
# admin@example.com / changeme-dev-only
```

`npm run create-admin -- you@example.com 'a-long-password' 'Your Name'` creates or resets the admin. Omit the password and one is generated and printed once. Startup will not overwrite a password you already set.

## Tests

```bash
cd backend && npm test
```

Covers the signing flow (one signature, lock, hash, signed PDF, rejected edits), token access (unknown, revoked, rotated, and no cross-proposal invoice access), view counting and the first-view email, CSRF on admin posts, and invoice totals including outstanding after paid and void.

## Client profiles

`/admin/clients` has one profile per client email: proposals, billing, stage progress, work log, private notes, and contact details. On startup, older rows that share an email are combined; contact details that differed are kept as a private note.

**Ready to bill** lists approved stages on signed proposals that have no live invoice, plus the current month's service fee once every stage is approved. It covers the current month only, and voiding an invoice puts its item back. Clients set to Paused or Past are left out of the monthly fee.

Proposals can be saved as a draft (not signable, not listed in the client's login) or made ready to sign. Signed proposals stay locked; **Duplicate** copies one into a new draft.

## Client login and signing from the PDF

On a client profile, under Details, **Create login setup link** makes a one-time link (7 days) for the client's email. They set a password of 12+ characters and then sign in at `/portal/login` to see every proposal sent to that email. Create another link to reset a password. Private proposal links still work without a login.

While a proposal can be signed, its PDF has a "Click to review and sign" button that opens the signing page. Downloads of an uploaded PDF get an extra page with the same button; the stored original, which the signature hash covers, is not changed.

## Deploy on Railway

Do this yourself. This repo does not create projects, databases, domains, or keys.

The service already deploys `main` from this Dockerfile and already has the `/data` volume. Merging to `main` is the deploy. Before you merge, set variables on **Prometheus Solutions Website** (service settings → Variables). Railway restarts the service when they change. Paste the secrets yourself; they are not in git.

Required:

| Variable | Value |
| --- | --- |
| `SESSION_SECRET` | `openssl rand -hex 32` |
| `ADMIN_EMAIL` | `simon@getprometheussolutions.com` |
| `ADMIN_PASSWORD` | a new password, at least 12 characters |
| `ADMIN_NAME` | `Simon` |
| `PUBLIC_BASE_URL` | `https://getprometheussolutions.com` |

The image used to bake an admin password into the Dockerfile. That is removed. The old value is in git history, so treat it as public and do not reuse it. There are currently no custom variables on the service, which means that baked-in password is what production would have been using. Set a new one before the new image boots, or set it immediately after and let Railway restart: the admin row is created on startup only when `ADMIN_EMAIL` does not exist yet. After that, change the password at `/admin/password`; editing `ADMIN_PASSWORD` does not change it.

Email, when you want the first-open and signed notifications:

| Variable | Value |
| --- | --- |
| `NOTIFY_EMAIL` | `simon@getprometheussolutions.com` |
| `NOTIFY_ON_FIRST_VIEW` | `true` (set `false` to keep recording views without emailing) |
| `SMTP_HOST` | your SMTP host |
| `SMTP_PORT` | `587` (or `465`) |
| `SMTP_USER` | SMTP username |
| `SMTP_PASS` | SMTP password |
| `SMTP_FROM` | `Prometheus Solutions <simon@getprometheussolutions.com>` |

If `SMTP_HOST` is empty, signing and viewing still work. The server logs that mail was skipped.

Stripe, only if you want card or ACH checkout. Leave these unset otherwise. Do not put keys in the repo.

| Variable | Value |
| --- | --- |
| `STRIPE_SECRET_KEY` | secret key from the Stripe dashboard |
| `STRIPE_WEBHOOK_SECRET` | signing secret for the endpoint below |
| `STRIPE_PAYMENT_METHOD_TYPES` | `card`, or `card,us_bank_account` once ACH is enabled on that Stripe account |

Webhook endpoint: `https://getprometheussolutions.com/webhooks/stripe`  
Events: `checkout.session.completed`, `checkout.session.async_payment_succeeded`.  
Returning from Checkout also marks the invoice paid when Stripe reports `payment_status=paid`, so a missing webhook does not strand a successful card payment. ACH usually clears on `async_payment_succeeded`.

Leave the volume mounted at `/data`. Do not point `DB_PATH` at `/data/prometheus.db`.

After deploy, sign in at `https://getprometheussolutions.com/admin/login`. Health check: `https://getprometheussolutions.com/health` returns `{"status":"ok"}`.

## Decisions

- **SQLite on the existing volume**, not a new Postgres service. The live site is already one container with a disk at `/data`, and Postgres is not attached to this Railway project. Adding a database service would be a hosting change. SQLite is enough for one admin and a modest number of proposals. `DATA_DIR` and `DB_PATH` are the knobs if that ever moves.
- **Cookie session, not a bearer token.** The admin cookie is httpOnly, SameSite=Lax, and Secure in production. State-changing admin requests need a CSRF token. Login is rate-limited. Passwords are bcrypt hashes. Client links are 256-bit tokens and can be revoked or rotated.
- **Stripe Checkout, not Stripe Invoices.** Checkout covers card and ACH without creating Stripe customers first, and the portal still works with the keys unset.
- **Demo data is fictional** and only loads when `SEED_DEMO=1`. The sample proposal PDF used as a format reference is not in the repo.
