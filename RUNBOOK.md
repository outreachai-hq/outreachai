# OutreachAI Booked — Production Operations Runbook

## 1. Emergency Kill Switch
To immediately halt all background Booked AI Sales Agent runs, research, drafting, and IMAP/cron processing without deploying code:
1. In **Vercel -> Project Settings -> Environment Variables**, set `BOOKED_ENABLED=false` (Production).
2. Redeploy or trigger instant env reload. Both `claimDueRuns()` and `GET /api/cron/booked-tick` check `isBookedEnabled()` and exit immediately cleanly.
3. To re-enable for beta testers only: set `BOOKED_ENABLED=true` and `BOOKED_ALLOWLIST_ONLY=true`, then toggle `User.bookedEnabled = true` in Postgres for allowlisted accounts.

## 2. Scheduler Architecture (External Primary + GitHub Actions Backup)
Vercel Hobby/Pro plans limit built-in cron granularity. Configure two external triggers hitting `GET https://outreachai.in/api/cron/booked-tick` with header `Authorization: Bearer <CRON_SECRET>`:
- **Primary (Every 5 minutes)**: [cron-job.org](https://cron-job.org) (or Cloudflare Worker cron) calling `GET https://outreachai.in/api/cron/booked-tick`.
- **Backup (Every 15 minutes)**: `.github/workflows/booked-tick.yml` (configure repository secret `CRON_SECRET`, optional `APP_URL` variable defaulting to `https://outreachai.in`).
- **Billing Reconciliation (Daily)**: `GET https://outreachai.in/api/cron/reconcile-billing` with `Authorization: Bearer <CRON_SECRET>` compares `User.creditBalanceCents` vs `SUM(CreditLedger.amountCents)` and retries failed Stripe meter events.

## 3. Stale Heartbeat Monitoring (>20 Minutes)
- `booked-tick` calls `checkStaleBookedHeartbeats()` on every run.
- Any `BookedAgent` in `status = 'running'` whose `lastTickAt` is >20 minutes old emits:
  - A Sentry warning (`Booked Agent stale heartbeat`)
  - Optional webhook POST to `BOOKED_ALERT_WEBHOOK_URL` (Slack/Discord incoming webhook).
- Verify scheduler health if alerts fire repeatedly or inspect `BookedAgent.lastTickAt` in Postgres.

## 4. Refunds, Outcome Disputes & Ledger Audits
- **Self-serve refund**: Customers can refund any `charged` outcome within 7 days (`REFUND_WINDOW_MS` in `lib/billing/credits.ts`, enforced atomically in the DB claim) via `/booked` (**Outcomes & Disputes**) or `/settings#billing` -> `POST /api/billing/refund` (rate-limited 10/min/user).
- **SQL ledger integrity check** (expected 0 rows):
  ```sql
  SELECT u.id, u.email, u."creditBalanceCents", COALESCE(SUM(l."amountCents"), 0) AS ledger_sum
  FROM "User" u
  LEFT JOIN "CreditLedger" l ON l."userId" = u.id
  GROUP BY u.id
  HAVING u."creditBalanceCents" <> COALESCE(SUM(l."amountCents"), 0);
  ```

## 5. Stripe Control Plane Setup, Test Clocks & Meter Replay
- Initial Stripe resource provisioning (Product, 3 Billing Meters, 3 Graduated Tiered Prices, 3 Entitlement Features, Booked Pro multi-currency price, Billing Alerts, and Customer Portal config):
  ```bash
  cd webapp && npm run stripe:setup
  ```
- End-to-end 30-day Stripe Test Clock simulation (fast-forwards 1 month of metered agent outcomes + prepaid Credit Grant drawdown into an itemized outcome invoice in seconds):
  ```bash
  cd webapp && npm run stripe:simulate-month
  ```
- Real-Postgres integration checks (concurrency, idempotency, ledger invariant): `npm run test:pg` (needs `DATABASE_URL` pointing at a local/test DB, never prod).
- Webhook events to enable on `/api/stripe/webhook`: `checkout.session.completed`, `invoice.paid`, `invoice.payment_failed`, `customer.subscription.deleted`, `billing.alert.triggered`, `billing.credit_grant.created`, and `entitlements.active_entitlement_summary.updated`.
- Replay missed meter sync events manually via `syncPendingMeterEvents({ limit: 200 })` or `GET /api/cron/reconcile-billing`.

## 6. Key & Secret Rotation
- `CRON_SECRET`: Update Vercel env + cron-job.org header + GitHub repo secret `CRON_SECRET` atomically.
- `STRIPE_SECRET_KEY` / `STRIPE_WEBHOOK_SECRET`: Update in Stripe Dashboard & Vercel immediately before redeploy.
- `BOOKED_TOKEN_SECRET`: Changing invalidates open `/meet/{slug}?r=...` and unsubscribe HMAC tokens (prefer rolling only on compromise; keep `ENCRYPTION_KEY` stable for encrypted SMTP/IMAP credentials).
- `ENCRYPTION_KEY`: Never rotate in place without re-encrypting `EmailAccount.smtpPass` / `User` AI keys first.

## 7. Deliverability Incident Response
- Booked automatically pauses any agent whose recent sends hit >3% bounce rate (`checkAgentGates`), emails the user once per 24h, and enforces max 50 cold sends/day/mailbox + Mon–Fri 9am–6pm recipient-timezone send window.
- Set `BOOKED_STRICT_DELIVERABILITY=true` in Production to require verified SPF + DKIM + DMARC + 14-day warmup age before launching any agent.

## 24/7 WhatsApp Worker & Media Vault
- **Zero-Ops Command Bus:** Start the persistent Baileys worker anywhere (`cd webapp && npm run worker:whatsapp` or `docker compose up -d wa-worker`) using the same `DATABASE_URL` and `ENCRYPTION_KEY` as Vercel Production (`https://outreachai.in`).
- **Single-Leader Socket Lease:** The worker maintains a `35s` PostgreSQL heartbeat lease (`wa_worker_nodes` + `wa_phones.lease_owner_id`) so Vercel Serverless never opens a competing Baileys WebSocket (`440 connectionReplaced` protection).
- **Cloud Worker Deployments:** Ready-to-use `railway.json` and `render.yaml` manifests are included at the repository root (`/healthz` healthcheck on `WA_WORKER_PORT`).
