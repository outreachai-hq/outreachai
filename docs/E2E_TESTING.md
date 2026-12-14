# End-to-End (Playwright) & Chrome Extension Testing Guide

OutreachAI includes a full-page Playwright E2E test suite under `webapp/tests/e2e/pages/` covering every public, authentication, outreach, CRM, growth, analytics, settings, admin, and Chrome extension flow.

---

## Test Suite Overview

| Spec File | Scope | Tests |
|-----------|-------|-------|
| `webapp/tests/e2e/pages/public-and-auth.spec.ts` | 17 public/marketing/comparison/extension pages, 6 auth pages, unauthenticated redirect guards | 31 |
| `webapp/tests/e2e/pages/core-outreach.spec.ts` | Dashboard, Onboarding, Campaigns, `/campaigns/new`, Sequences, Outreach Queue, Inbox, Templates, Email, AI Agent, Command Palette (`Cmd+K`) | 21 |
| `webapp/tests/e2e/pages/crm-and-leads.spec.ts` | Contacts, Lead Lists, LinkedIn Finder, Companies, CRM Pipeline, Hot Leads, Tasks, Workflows, Bookings, Calls, Signals, Enrichment | 19 |
| `webapp/tests/e2e/pages/growth-analytics-settings.spec.ts` | Marketing, Warmup, Captured Posts, Schedule, Analytics, Dashboards, Insights, Activity, Deliverability, AI Context, Settings, Team/Pipeline Settings, Admin guards, Mobile (390×844) overflow checks | 23 |
| `webapp/tests/e2e/pages/chrome-extension.spec.ts` | MV3 `manifest.json` validation, Popup Sign In / Sign Up / OAuth handoff / live `storage.onChanged` auto-sync / Disconnect / BYOK AI key save, `auth-bridge.js` `postMessage` handshake | 8 |
| `webapp/tests/e2e/pages/whatsapp-hub.spec.ts` | WhatsApp Messaging Hub (`/whatsapp` 5 tabs: Chats & Instant Send, Baileys QR & 8-Digit Pairing Code, Scheduled Queue, AI Auto-Responder & FAQs, Labels/Tickets/HMAC Webhooks), `/api/v2/wa/*` contract, Booked (`/booked`) Contact Escrow unlock -> 1-Click WhatsApp modal -> Unified Inbox (`/inbox`) sync, and Mobile (`390×844`) responsiveness | 8 |

---

## Prerequisites

1. Install dependencies inside `webapp/`:
   ```bash
   cd webapp
   npm install
   ```
2. Install the Playwright Chromium browser (one-time setup):
   ```bash
   npx playwright install chromium
   ```
   *(If Chrome is already installed on your machine, Playwright can also use it via `--browser=chromium` or `PLAYWRIGHT_CHROME_PATH`.)*
3. Ensure a test user exists (for authenticated tests) and export credentials:
   ```bash
   export TEST_USER_EMAIL="e2e@example.com"
   export TEST_USER_PASSWORD="your-test-password"
   ```
   > Public page tests (`public-and-auth.spec.ts`) and Chrome Extension tests (`chrome-extension.spec.ts`) run **without** `TEST_USER_PASSWORD`. Authenticated specs skip gracefully when `TEST_USER_PASSWORD` is unset.

---

## Running the Tests

### 1. Run ALL full-page E2E tests (locally against `http://localhost:3000`)
Playwright automatically starts `npm run dev` (or reuses an already-running dev server):
```bash
cd webapp
TEST_USER_EMAIL="e2e@example.com" TEST_USER_PASSWORD="..." npm run test:e2e:all-pages
```

### 2. Run Chrome Extension or WhatsApp Hub E2E tests (no login required via Judge Sandbox)
```bash
cd webapp
npm run test:e2e:extension
npm run test:e2e:whatsapp
npm run test:e2e:whatsapp:prod
```

### 3. Run individual page-group specs
```bash
cd webapp
# Public & Auth pages only
npx playwright test --config playwright.config.ts tests/e2e/pages/public-and-auth.spec.ts

# Core Outreach pages
TEST_USER_EMAIL="..." TEST_USER_PASSWORD="..." npx playwright test --config playwright.config.ts tests/e2e/pages/core-outreach.spec.ts

# CRM & Leads pages
TEST_USER_EMAIL="..." TEST_USER_PASSWORD="..." npx playwright test --config playwright.config.ts tests/e2e/pages/crm-and-leads.spec.ts

# Growth, Analytics, Settings & Mobile viewport checks
TEST_USER_EMAIL="..." TEST_USER_PASSWORD="..." npx playwright test --config playwright.config.ts tests/e2e/pages/growth-analytics-settings.spec.ts
```

### 4. Run against production / staging (`PLAYWRIGHT_BASE_URL`)
```bash
cd webapp
PLAYWRIGHT_BASE_URL="https://outreachai.in" \
TEST_USER_EMAIL="e2e@example.com" \
TEST_USER_PASSWORD="..." \
npm run test:e2e:all-pages
```

### 5. Interactive UI mode & HTML report
```bash
cd webapp
# Open Playwright Test Runner UI
npm run test:e2e:ui

# Inspect last HTML report (with failure screenshots & traces)
npx playwright show-report playwright-report
```

---

## Running Unit + E2E Together
```bash
cd webapp
npm test                # Vitest unit/API smoke tests (40 files / 543 tests)
npm run test:e2e:extension
npm run test:e2e:all-pages
```
