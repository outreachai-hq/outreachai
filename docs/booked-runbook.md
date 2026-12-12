# Booked Autonomous Agent — Production Operations Runbook

This runbook covers day-2 operations for **Booked** (autonomous outbound SDR engine + outcome-based Stripe billing) in OutReachAI.

---

## 1. Emergency Global Kill Switch (`BOOKED_ENABLED`)

If an upstream AI provider, email provider, or billing incident requires halting all autonomous background activity immediately:

1. Set `BOOKED_ENABLED=false` in Vercel / container environment variables and redeploy (or restart the container).
2. Both `/api/cron/booked-tick` and `POST /api/booked/agent/tick` check `isBookedEnabled()` before leasing any `AgentRun` or sending any email, returning `{ ok: true, skipped: 'BOOKED_ENABLED=false' }` immediately.
3. The `/booked` dashboard automatically displays a maintenance banner while `BOOKED_ENABLED=false` is active.
4. To roll out gradually to specific customers only, set `BOOKED_ALLOWLIST_ONLY=true` and flip `User.bookedEnabled = true` on approved accounts.

---

## 2. Initial Stripe Outcome Catalog Setup

Before enabling live credit top-ups in a new Stripe environment (test or live):

```bash
cd webapp
STRIPE_SECRET_KEY="sk_live_..." npx tsx scripts/stripe-setup.ts
```

Copy the printed environment variables (`STRIPE_METER_*` and `STRIPE_PRICE_*`) into production secrets and configure the Stripe webhook endpoint (`https://<domain>/api/stripe/webhook`) with events:
- `checkout.session.completed`
- `invoice.paid`
- `invoice.payment_failed`
- `customer.subscription.deleted`

---

## 3. Issuing Outcome Refunds & Resolving Disputes

Customers can self-serve disputes within **7 days** directly from `/booked` (Run Inspector → **Dispute / Refund** or **Report Prospect No-Show**) or `/settings#billing`.

For admin overrides (including >7-day goodwill credits):
- Send an authenticated admin request to `POST /api/billing/refund`:
  ```json
  {
    "outcomeId": "<outcome_cuid>",
    "reason": "Goodwill admin adjustment"
  }
  ```
- **How `refundOutcome()` settles Stripe automatically**:
  - **Charge `< 24 hours` old**: Sends a compensating negative/cancel Stripe Billing Meter adjustment and restores `User.creditBalanceCents` + `CreditLedger` (`kind = "refund"`).
  - **Charge `>= 24 hours` old** (past Stripe's meter correction window): Issues a Stripe Billing Credit Grant (`category: "promotional"`) and restores `User.creditBalanceCents` + `CreditLedger`.

---

## 4. Replaying the Stripe Meter Outbox & Nightly Reconciliation

Every `Outcome` charge is committed to Postgres first (`stripeSyncedAt = null`) and synced to Stripe Billing Meters with deterministic `identifier = outcome.id` idempotency keys.

If Stripe experiences downtime or a nightly reconciliation alert fires (`500` from `/api/cron/reconcile-billing`):

1. Trigger manual replay + balance audit:
   ```bash
   curl -i -H "Authorization: Bearer $CRON_SECRET" \
     "https://<domain>/api/cron/reconcile-billing"
   ```
2. Inspect the JSON response:
   - `meterSync.synced`: count of pending `Outcome` rows flushed to Stripe.
   - `reconciliation.mismatches`: any user where `User.creditBalanceCents !== SUM(CreditLedger.amountCents)`.
   - `staleHeartbeatCount`: count of `running` `BookedAgent` rows whose `lastTickAt` is older than 20 minutes.

---

## 5. SES Spam Complaint Auto-Pause Recovery

When AWS SES reports a `Complaint` event via SQS (`lib/ses-event-poller.ts` or `/api/cron/process-ses-events`):
1. The complaining recipient is globally suppressed (`suppressAcrossUsers`).
2. Matching `AgentRun` rows are closed (`SES_COMPLAINT`).
3. Any `running` `BookedAgent` for that user is **automatically paused** with `pausedReason` explaining which recipient complained.
4. Before resuming the agent in `/booked`, verify domain SPF/DKIM/DMARC via **Configure → Run Health Check** and tighten ICP targeting or `offerBrief` copy.

---

## 6. Rotating `ENCRYPTION_KEY` & `BOOKED_TOKEN_SECRET`

### Rotating `ENCRYPTION_KEY` (stored credentials)
1. Put the app in brief maintenance or pause cron writes.
2. Run a dry-run first to verify every stored secret decrypts cleanly:
   ```bash
   cd webapp
   OLD_ENCRYPTION_KEY="<current_key>" ENCRYPTION_KEY="<new_32_char_key>" \
     npx tsx scripts/rotate-encryption-key.ts
   ```
3. Commit the re-encryption transaction:
   ```bash
   OLD_ENCRYPTION_KEY="<current_key>" ENCRYPTION_KEY="<new_32_char_key>" \
     npx tsx scripts/rotate-encryption-key.ts --apply
   ```
4. Update `ENCRYPTION_KEY` in production secrets and redeploy.

### Rotating `BOOKED_TOKEN_SECRET` (HMAC booking & unsubscribe links)
- `BOOKED_TOKEN_SECRET` signs stateless `/meet/{slug}?r={token}` and one-click unsubscribe tokens (falling back to `NEXTAUTH_SECRET` if unset).
- Note that rotating `BOOKED_TOKEN_SECRET` invalidates previously emailed `?r=` run-attribution tokens (prospects can still book a slot on `/meet/{slug}`, and fallback email matching links the booking to their `AgentRun`).
