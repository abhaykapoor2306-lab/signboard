# Signboard

An AI website builder with CRM, WhatsApp, SEO, advertising, a marketing studio and prepaid credits. One codebase serves the dashboard, every published website, and white-label agency portals. "Signboard" is a placeholder: set `PLATFORM_NAME` to change it.

Live demo: https://signboard-plum.vercel.app

## Run it

Needs Node 22. No database to install: development uses an embedded PostgreSQL stored in `.data/`.

```sh
npm install
npm run seed     # optional demo data, run while the server is stopped
npm run dev      # http://localhost:3000
```

Demo sign-ins, password `signboard demo 2026`:

| Email | What you see |
| --- | --- |
| owner@example.com | A dental clinic with leads, WhatsApp, SEO and ads |
| agency@example.com | A white-label agency with three clients |
| admin@example.com | The platform console at `/admin` |

Published sites open at `http://<name>.localhost:3000`.

**Sandbox mode** is on until a production database is connected. Without provider keys, websites are assembled from 13 trade templates, marketing text is labelled as sample, payments complete without money, email links appear on screen, and each integration offers "Try with sample data". Never set `SANDBOX=true` on a public server with real customers: it shows password-reset links to whoever asks for them.

## Deploy to Vercel

Unzip, then either push the folder to a Git repository and import it at vercel.com/new, or run `npx vercel --prod` inside it. Keep every default and add no environment variables. The build prepares sample data and the site opens in **demo mode**:

- Visitors enter a sample clinic, agency or admin account with one click, or sign up without confirming an email.
- Published websites live at `/s/<name>` on the same address.
- Real providers are never called, even if their keys are set, because anyone can open the demo. `DEMO_AI=true` makes an exception for the AI keys.
- **Changes are temporary.** Data lives in each server instance's memory. It is cleared when Vercel recycles the instance, and two visitors may be on different instances. Sample accounts keep working throughout; a newly created account can disappear.

If Vercel asks visitors to log in, turn off Deployment Protection for the project.

### Turn the demo into the real thing

1. Add a Postgres database from the project's Storage tab. It sets `DATABASE_URL` or `POSTGRES_URL`; both work.
2. Add `ENCRYPTION_KEY` (`openssl rand -base64 32`), `CRON_SECRET`, `APP_URL`, and `RESEND_API_KEY` with `MAIL_FROM` so people can confirm their email.
3. Redeploy. The build creates the tables, and demo mode and sandbox mode switch off.
4. Sign up, then run `DATABASE_URL=... npm run make-admin -- you@example.com` on your computer.
5. For customer websites on their own addresses, buy a second domain, add `*.that-domain` to the project and set `SITES_DOMAIN`. Set `VERCEL_TOKEN` and `VERCEL_PROJECT_ID` so customers' own domains are attached automatically.

Queued work such as WhatsApp automations runs straight after requests. Delayed messages and reminders need traffic to wake them, and `vercel.json` adds one daily run because free plans allow no more. On a paid plan change its schedule to `* * * * *`.

## Go live on your own server

1. Copy `.env.example` to `.env`. Set `APP_URL`, `SITES_DOMAIN`, `DATABASE_URL`, `ENCRYPTION_KEY` and `CRON_SECRET`, and leave `SANDBOX` unset.
2. Point DNS at the server: the `APP_URL` host, `*.SITES_DOMAIN`, and `sites.SITES_DOMAIN` (the CNAME target for customer domains).
3. `DB_PASSWORD=... docker compose up -d`. Caddy issues certificates on demand for hosts the app recognises, and a nightly database backup goes to `backups/`.
4. Sign up, confirm your email, then `npm run make-admin -- you@example.com` inside the app container.
5. Add provider keys. Each feature switches on when its keys are present.

### Provider approvals

These are outside the code and can take days to weeks. Start them early.

| Feature | Keys | You also need |
| --- | --- | --- |
| Website generation, copywriting | `ANTHROPIC_API_KEY` | |
| Image generation | `OPENAI_API_KEY` | |
| Email | `RESEND_API_KEY` | A verified sending domain |
| Payments in India | `RAZORPAY_*` | KYC. Webhook `/api/webhooks/razorpay`, event `payment.captured` |
| International payments | `STRIPE_*` | Webhook `/api/webhooks/stripe`, events `checkout.session.completed` and `checkout.session.async_payment_succeeded` |
| Google sign-in, Search Console | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | OAuth verification. Redirects `/api/auth/google/callback` and `/api/oauth/callback` |
| Google Ads | `GOOGLE_ADS_DEVELOPER_TOKEN` | Developer token approval |
| WhatsApp | `META_APP_SECRET`, `META_WEBHOOK_VERIFY_TOKEN` | Business verification. Webhook `/api/webhooks/meta`, fields `messages` and `message_template_status_update` |
| Meta Ads | `META_APP_ID`, `META_APP_SECRET` | App review for `ads_management` and `ads_read`. Redirect `/api/oauth/callback` |
| Keyword positions | `DATAFORSEO_AUTH` | Optional; Search Console averages are used otherwise |

Google Ads and Meta retire API versions about yearly. The versions are settings (`GOOGLE_ADS_API_VERSION`, `META_GRAPH_VERSION`), so check them twice a year.

## Logo and icons

All artwork is drawn for this project and stored in the repo; there is no icon library.

- `src/ui/icon-data.ts`: 89 icons on a 24-unit grid. Add one there and use `<Icon name="..." />`. `iconSvg()` gives the same drawing to published websites and the editor frame.
- `src/ui/logo-data.ts`: the logo geometry. `npx tsx scripts/brand.ts` writes `public/brand/*.svg` and the favicon from it. `src/app/apple-icon.png` and `opengraph-image.png` are exports of the same drawing.
- With a different `PLATFORM_NAME`, the plate stays and your name is set beside it. Replace the S in `logo-data.ts` to match.

## How it is built

```
src/proxy.ts        Decides by host: dashboard, or a customer's website
src/lib/http.ts     Router: sign-in, permissions, validation, rate limits, errors
src/api/            Endpoints, one file per area
src/lib/hosts.ts    Address rules, including Vercel's
src/db/             Schema, connection, security.sql (row-level security), demo.ts
src/sites/          Site model, templates, AI generation, renderer, publishing
src/billing/        Credits, payments, invoices
src/crm|whatsapp|seo|ads|studio/   Feature logic
src/integrations/   Google, Meta and stored credentials
src/ui/             Screens and the visual editor
```

- **Tenancy.** Handlers read and write through `tenant(workspaceId, ...)`, which switches to a database role that can only see that workspace's rows. A query that forgets its filter returns nothing from other tenants. A test fails if a workspace table is added without a policy; `npm run db:migrate` reapplies them.
- **Websites are data.** A site is one JSON document described by `src/sites/model.ts`. The editor, API validation and AI prompt all derive from it, so adding a section type means adding a registry entry and a render case.
- **Credits.** `charged()` takes credits, runs the work, and returns them if it fails. The ledger is append-only, enforced by a database trigger.
- **Ads.** Every change, including AI suggestions, is stored as a proposal. Only `decide()` calls an ad platform, and API keys cannot approve.
- **Jobs.** Automations, reminders, backups and syncs run from a Postgres queue, safe with several servers.
- **API.** Everything the dashboard does is an API. `/api/openapi.json` describes it; create workspace keys in Settings.

## Test

```sh
npm run typecheck
npm test            # API and services, against the embedded database
npm run build && npm run test:e2e    # Browser: the full journey, and a bare Vercel-style demo
```

Set `DATABASE_URL` and run `npm run db:migrate` first to run the same tests on a real PostgreSQL.

## Requirement coverage

| PRD | Where | Notes |
| --- | --- | --- |
| A. Accounts | `api/auth.ts`, `api/workspaces.ts`, `lib/permissions.ts` | All eight roles. Google is the social login. Workspace deletion has a 30-day grace period |
| B. Website builder | `sites/`, `ui/editor/` | 13 templates, 8 themes, 12 section types |
| C. Hosting | `sites/publish.ts` | Platform, Vercel and Netlify targets; zip export |
| D. CRM | `crm/`, `ui/pages/leads.tsx` | Scoring is rule-based and shows its reasons |
| E. WhatsApp | `whatsapp/` | Chatbots ask questions in a fixed order; there is no branching |
| F. SEO | `seo/` | Audits cover websites built here, not outside addresses |
| G. Advertising | `ads/` | New campaigns are created paused and without ads; ads and targeting are added on the ad platform |
| H. Marketing studio | `studio/` | Images are generated in the website editor |
| I. Billing | `billing/` | GST split for India; INR, USD, EUR, GBP and AED. Packs and exchange rates in `billing/catalog.ts` |
| 6. Metrics | `api/admin.ts` | All eleven, at `/admin` |

## Before you take real customers

- Have a chartered accountant check the GST treatment and invoice format, and a lawyer write the privacy policy, terms and data-processing terms. The software records consent, exports and erases data, but none of that is legal compliance by itself.
- Set prices from your real provider costs. The packs and credit costs in the code are starting guesses.
- Images are stored in Postgres behind long cache headers. Put a CDN in front, and move them to object storage once they reach tens of gigabytes.
- Turn on disk encryption at your database host. The app itself encrypts stored credentials.
- Restore a backup once, so you know it works. The command is at the top of `scripts/backup.sh`.
- Arrange an outside security test.
