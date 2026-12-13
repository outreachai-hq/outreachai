# Booked: An AI Sales Agent You Pay Only for Verified Results

> **Shareable Live Web Pitch (Zero Login Required):** [outreachai.in/pitch](https://outreachai.in/pitch) · Preview: [webapp-git-feat-booked-stripe-control-plane-outreachai.vercel.app/pitch](https://webapp-git-feat-booked-stripe-control-plane-outreachai.vercel.app/pitch)
> **Interactive 18-API Live Demo Console:** [outreachai.in/stripe-demo](https://outreachai.in/stripe-demo)
> **GitHub PR #22 (Merged to `main`):** [github.com/outreachai-hq/outreachai/pull/22](https://github.com/outreachai-hq/outreachai/pull/22)
> **Live 30-Day Stripe Test Clock Invoice Proof:** [`in_1Um2J2SzfPGk0bK2zMqddRm7`](https://invoice.stripe.com/i/acct_1TvmxUSzfPGk0bK2/test_YWNjdF8xVHZteFVTemZQR2swYksyLF9WbmRhS1JLMWZpTTkwYWhQdk15UlZ5MzZSaXM1UkE4LDE4NzY2ODg4Mw0200Vz5lWOX3?s=ap)

---

## 1. Elevator Pitch (One-Paragraph Hackathon Submission Summary)

AI sales tools charge **$500–$2,000 per seat** whether or not they produce pipeline, so 60%+ of buyers churn. **Booked** is an autonomous AI sales agent that researches prospects, writes personalised emails, handles replies and objections, books calendar-verified meetings, and sends payment links to close deals — **charging $0 per seat and billing strictly for verified outcomes**. We built **Stripe Billing as Booked's real-time financial control plane** across **18 live Stripe APIs**: graduated Billing Meters (`$0.05→$0.03` per researched lead, `$2.00→$1.50` per positive reply, `$25→$20` per verified meeting), prepaid Stripe Credit Grants and customer-scoped Billing Alerts as the agent's budget, webhook-driven pause/resume + off-session Auto-Recharge, Stripe Entitlements for Booked Pro, Adaptive Pricing + multi-currency (`USD`, `EUR`, `GBP`, `SGD`, `INR`) for cross-border India-to-global sales, closed-loop Deal Payment Links + B2B Quotes that auto-mark CRM deals **Closed Won**, 30-day Test Clocks, and JSON-RPC MCP tools.

---

## 2. Control Plane Architecture

```mermaid
flowchart LR
    Buyer["Global Buyer (US / EU / SG / IN)"] -->|"Embedded Checkout + Adaptive Pricing"| Grant["Stripe CreditGrant ($50 / $100 / $250)"]
    Buyer -->|"Multi-Currency Pro Sub"| Ent["Stripe Entitlements (Autopilot · 200/d · Multi-ICP)"]
    Grant --> Gate["Pre-Flight Atomic Postgres Budget Gate"]
    Ent --> Gate
    Gate -->|"Balance >= Tier Price"| Agent["Booked Autonomous Sales Agent"]
    Agent -->|"1. Research ($0.05) · 2. Reply ($2) · 3. Verified Meeting ($25)"| Outbox["Idempotent Outbox + Wallet Debit"]
    Outbox -->|"v1 meterEvents & v2 meterEventSession"| Meters["Stripe Graduated Billing Meters"]
    Meters --> Alerts["Stripe Billing Alerts ([WARN] 80% / [CAP] 100%)"]
    Alerts -->|"Off-Session PaymentIntent"| Recharge["Auto-Recharge + Resume Agent"]
    Agent -->|"paymentLinks + quotes.finalizeQuote"| Deal["CRM Deal -> Closed Won (100%)"]
    Meters -->|"30-Day Test Clock"| Invoice["Itemized Outcome Invoice (-CreditGrant Applied)"]
```

---

## 3. Timed 2-Minute Live Demo & Video Script

| Timestamp | Screen / Action | Exact Speaker Track |
|---|---|---|
| **0:00 – 0:20** | Open `/pitch` hero & comparison cards | *"AI sales tools charge $500 to $2,000 per seat every month whether they book 20 meetings or zero — so buyers churn. We built **Booked**: an autonomous AI sales agent that researches prospects, sends personalised cold emails, handles objections, books meetings, and closes deals. Customers pay $0 per seat and pay **only for verified outcomes**."* |
| **0:20 – 0:50** | Drag sliders on `/pitch` Interactive Calculator (`1,250` leads, `22` replies, `4` meetings, `SGD`) | *"Outcome pricing is where AI software is heading, but it's hard to engineer safely. We made **Stripe Billing** Booked's real-time control plane across 18 live APIs: three graduated Billing Meters ($0.05 per researched lead, $2 per positive reply, $25 per calendar-verified meeting), funded by prepaid Stripe Credit Grants with 99.5% AI gross margin."* |
| **0:50 – 1:25** | Click **`Live Demo Console`** (`/stripe-demo`) → Click **`Run Guided Full-Stack Demo`** | *"Here on `/stripe-demo`, one click runs all 6 live stages against Stripe: it provisions a Customer and $50 CreditGrant, mints a `v2` high-throughput Meter Event Session, unlocks Booked Pro via Stripe Entitlements, meters a $25 verified meeting, generates a live `buy.stripe.com` Payment Link + finalized B2B Quote that flips our CRM Deal to **Closed Won**, and fires an off-session $20 Auto-Recharge PaymentIntent + CreditGrant."* |
| **1:25 – 1:50** | Click **`Top Up $100`** (Embedded Drawer) & open Hosted Test Clock Invoice `#5V8XAGPY-0001` | *"As an Indian startup selling to the US, EU, and Singapore from day one, our Embedded Checkout combines multi-currency prices, Adaptive Pricing, and B2B Tax ID collection. And with Stripe Test Clocks, we compress 30 days of agent work into a real itemized invoice — $204 graduated subtotal minus $100 Credit Grant = $104 settled — in seconds."* |
| **1:50 – 2:00** | Point to 18-API badge matrix & Dispute Refund button | *"Booked shows Stripe Billing making an autonomous AI agent commercially accountable: every action metered, every budget capped, every no-show refundable in one click, and ready for global revenue."* |

---

## 4. All 18 Live-Verified Stripe APIs Used

1. **`billing.meters`** — 3 outcome meters (`booked_lead_researched`, `booked_positive_reply`, `booked_meeting_verified`)
2. **`billing.meterEvents`** — Idempotent `v1` usage ingestion from transactional Postgres outbox
3. **`v2.billing.meterEventSession`** — High-throughput `v2` meter event stream authentication (`mtras_test_...`)
4. **`billing.meters.listEventSummaries`** — Live mid-cycle usage telemetry per outcome meter
5. **`billing.meterEventAdjustments`** — `<24h` 1-click self-serve dispute cancellation (`type: 'cancel'`)
6. **`prices.create` (`graduated` + `currency_options`)** — 3-bracket graduated volume discounts + native `USD`, `EUR`, `GBP`, `SGD`, `INR`
7. **`billing.creditGrants`** — Prepaid credit packs (`paid`) + `>24h` dispute compensation (`promotional`)
8. **`billing.creditBalanceSummaries`** — Real-time Stripe Credit Grant balance reconciliation
9. **`billing.creditBalanceTransactions`** — Auditable credit drawdown ledger
10. **`billing.alerts`** — Customer-scoped `80%` `[WARN]` and `100%` `[CAP]` usage threshold circuit breakers
11. **`paymentIntents.create` (`off_session: true, confirm: true`)** — Autonomous wallet auto-recharge on low-balance alert
12. **`entitlements.features` & `products.createFeature`** — Feature definitions (`booked_pro_autopilot`, `booked_pro_scale_volume`, `booked_pro_unlimited_agents`)
13. **`entitlements.activeEntitlements`** — Real-time Pro capability gating
14. **`checkout.sessions` (`ui_mode: 'embedded_page'`) + `@stripe/stripe-js`** — Zero-redirect slide-over Checkout drawer
15. **Adaptive Pricing + `tax_id_collection` + `automatic_tax`** — Cross-border local currency settlement & B2B VAT/GST compliance
16. **`paymentLinks.create` + `quotes.create` + `quotes.finalizeQuote`** — Closed-loop agentic deal closing → CRM `Closed Won`
17. **`invoices.createPreview` + `billingPortal.sessions`** — Live upcoming invoice preview + self-serve card recovery deep links
18. **`testHelpers.testClocks` + `webhooks.constructEvent` + `/api/mcp` Tools** — 30-day billing simulation, replay-safe signed webhooks, and 4 JSON-RPC MCP tools

---

## 5. Judge Q&A Cheat Sheet

- **Q: How do you prevent double-charging if an AI worker crashes mid-step or retries?**
  - **A:** Postgres enforces `UNIQUE(agentRunId, type)` inside the same atomic transaction that conditionally decrements `creditBalanceCents >= tierCents`, and Stripe Meter Events carry deterministic idempotency keys (`outcome_<id>`).
- **Q: How do you reconcile Adaptive Pricing in INR/EUR with USD Billing Meters?**
  - **A:** Checkout metadata preserves canonical `packCents` in USD while recording the buyer's localized `amount_total` and `currency` in `CreditLedger`. The webhook issues an exact USD `CreditGrant` so meter drawdown stays 1:1.
- **Q: What happens if a calendar meeting is a no-show?**
  - **A:** Within 7 days, 1-click Dispute calls `billing.meterEventAdjustments.create({ type: 'cancel' })` (`<24h`) or mints a compensatory promotional `CreditGrant` (`>24h`) and immediately restores the agent's local credit balance.
