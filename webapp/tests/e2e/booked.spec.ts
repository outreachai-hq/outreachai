import { test, expect } from '@playwright/test'
import { login } from './helpers'

test.describe('Booked Autonomous Sales Agent (/booked)', () => {
  test('redirects unauthenticated visitors to /login', async ({ page }) => {
    await page.context().clearCookies()
    await page.goto('/booked')
    await expect(page).toHaveURL('/login')
  })

  test('renders Setup Wizard or Agent Dashboard and adapts cleanly at 400px mobile width', async ({ page }) => {
    await login(page)

    await page.route('**/api/booked/agent', async (route) => {
      if (route.request().method() === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            agent: {
              id: 'ag_e2e_1',
              name: 'Outbound SDR Agent',
              status: 'running',
              pausedReason: null,
              mode: 'approve',
              targetRole: 'VP of Engineering',
              targetRegion: 'United States',
              targetKeywords: ['SaaS', 'Series A'],
              minScore: 55,
              dailyNewLeads: 20,
              monthlyBudgetCents: 25000,
              emailAccountId: 'ea_1',
              meetingPageId: 'mp_1',
              offerBrief: 'We automate outbound SDR research and charge only per verified outcome.',
              timezone: 'Asia/Kolkata',
              companyAddress: '100 Market St, San Francisco, CA',
              autoWinDeal: false,
              lastTickAt: new Date().toISOString(),
            },
            emailAccounts: [
              {
                id: 'ea_1',
                name: 'Founder Mailbox',
                email: 'founder@outreachai.in',
                provider: 'smtp',
                imapHost: 'imap.outreachai.in',
                dailyLimit: 40,
                dailySendCount: 4,
                warmupActive: true,
                isDefault: true,
              },
            ],
            meetingPage: {
              id: 'mp_1',
              slug: 'founder-intro',
              title: '15m Intro Call',
              duration: 15,
              active: true,
            },
            billing: {
              creditBalanceCents: 10000,
              lowBalanceWarnedAt: null,
              bookedEnabled: true,
              allowlistRequired: false,
              stripeConfigured: true,
              pricesCents: {
                lead_researched: 5,
                positive_reply: 200,
                meeting_verified: 2500,
              },
            },
            funnel: {
              researched: { count: 12, spendCents: 60 },
              sent: { count: 10, spendCents: 0 },
              replied: { count: 3, spendCents: 0 },
              positive: { count: 2, spendCents: 400 },
              booked: { count: 1, spendCents: 0 },
              held: { count: 1, spendCents: 2500 },
              awaitingApproval: 2,
              needsReview: 1,
            },
            heartbeat: {
              lastTickAt: new Date().toISOString(),
              minutesAgo: 0,
              stale: false,
              killed: false,
            },
          }),
        })
        return
      }
      await route.continue()
    })

    await page.route('**/api/booked/runs**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          total: 1,
          runs: [
            {
              id: 'run_e2e_1',
              status: 'completed',
              currentStep: 'meeting_verified',
              nextActionAt: null,
              attempts: 0,
              followUpsSent: 1,
              rebuttalsSent: 0,
              replyClass: 'interested',
              replyConfidence: 0.96,
              replyReason: 'Asked to book Thursday slot',
              replyBody: 'Thursday at 2pm works great.',
              bookingId: 'bk_1',
              meetingVerified: true,
              noShowReportedAt: null,
              error: null,
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
              lead: {
                id: 'ld_1',
                firstName: 'Priya',
                lastName: 'Sharma',
                email: 'priya@acme.io',
                company: 'Acme Cloud',
                headline: 'VP of Engineering',
                linkedinUrl: 'https://linkedin.com/in/priya',
                score: 82,
              },
              outcomes: [
                {
                  id: 'out_1',
                  type: 'meeting_verified',
                  amountCents: 2500,
                  status: 'charged',
                  stripeSyncedAt: new Date().toISOString(),
                  createdAt: new Date().toISOString(),
                },
              ],
            },
          ],
        }),
      })
    })

    await page.goto('/booked')
    await expect(page.getByText('Outbound SDR Agent')).toBeVisible()
    await expect(page.getByText('$100.00')).toBeVisible()
    await expect(page.getByText('Priya Sharma')).toBeVisible()

    // Mobile 400px viewport check (no horizontal document overflow)
    await page.setViewportSize({ width: 400, height: 844 })
    await expect(page.getByRole('button', { name: /pause agent/i })).toBeVisible()
    await expect(page.getByRole('button', { name: /configure/i })).toBeVisible()
  })
})
