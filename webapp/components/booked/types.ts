export interface BookedAgentConfig {
  id: string
  name: string
  targetRole: string
  targetRegion: string
  targetKeywords: string[]
  emailAccountId: string | null
  meetingPageId: string | null
  mode: 'approve' | 'autopilot'
  minScore: number
  dailyNewLeads: number
  monthlyBudgetCents: number | null
  offerBrief: string
  companyAddress: string | null
  timezone: string
  autoWinDeal: boolean
  status: 'idle' | 'running' | 'paused' | 'out_of_credits'
  pausedReason: string | null
  lastTickAt: string | null
  totalSpent: number
  leadsResearched: number
  repliesReceived: number
  meetingsBooked: number
}

export interface EmailAccountOption {
  id: string
  name: string
  email: string
  provider: string
  imapHost: string | null
  warmupActive: boolean
}

export interface MeetingPageOption {
  id: string
  slug: string
  title: string
  duration: number
}

export interface OutcomeRow {
  id: string
  agentRunId: string
  type: 'lead_researched' | 'positive_reply' | 'meeting_verified' | string
  amountCents: number
  status: 'charged' | 'refunded' | string
  createdAt: string
  agentRun?: {
    id: string
    currentStep: string
    bookingId: string | null
    meetingVerified: boolean
    meetingTime: string | null
    lead?: {
      firstName: string
      lastName: string | null
      company: string | null
      email: string | null
    } | null
  } | null
}

export interface BookedDashboardData {
  killed: boolean
  balanceCents: number
  bookedEnabled: boolean
  agent: BookedAgentConfig | null
  emailAccounts: EmailAccountOption[]
  meetingPages: MeetingPageOption[]
  pendingDraftsCount: number
  funnel: Record<string, number>
  spendByType: {
    lead_researched: number
    contact_unlocked?: number
    positive_reply: number
    meeting_verified: number
  }
  outcomes: OutcomeRow[]
  heartbeat: {
    lastTickAt: string | null
    stale: boolean
  }
}

export interface AgentRunSummary {
  id: string
  status: string
  currentStep: string
  attempts: number
  followUpsSent: number
  rebuttalsSent: number
  replyClass: string | null
  bookingId: string | null
  meetingTime: string | null
  meetingVerified: boolean
  error: string | null
  createdAt: string
  nextActionAt: string | null
  contactEscrowed?: boolean
  unlockReason?: string | null
  unlockPriceCents?: number
  /** Whether this lead was reached on each channel. */
  channels?: {
    email: boolean
    whatsapp: 'sent' | 'queued' | 'failed' | null
    linkedin: 'sent' | 'queued' | 'failed' | null
  }
  lead: {
    id: string
    firstName: string
    lastName: string | null
    email: string | null
    phone?: string | null
    linkedinUrl?: string | null
    company: string | null
    headline: string | null
    score: number
  }
  _count: { events: number }
}

export interface PreviewLead {
  fullName: string
  headline: string
  company: string
  location: string
  score: number
  tier: string
  qualified: boolean
}

export interface HealthReport {
  domain: string
  spf: boolean
  dkim: boolean
  dkimSelector: string | null
  dmarc: boolean
  smtpOk: boolean
  smtpError?: string
  imapOk: boolean
  imapError?: string
  warmupDays: number
  warmupReady: boolean
  warnings: string[]
  readyForLaunch: boolean
}

/** What one Run Now did after finding leads (sum of all `auto_outreach` passes). */
export interface AutoOutreachSummary {
  unlocked: number
  unlockedCents: number
  lockedNoCredits: number
  emailsSent: number
  emailsLeft: number
  emailErrors: string[]
  emailNeedsSetup: boolean
  whatsappQueued: number
  whatsappNotConnected: number
  whatsappError: string | null
  linkedinQueued: number
  linkedinItems: Array<{
    actionId: string
    leadId: string
    name: string
    company: string | null
    profileId: string
    linkedinUrl: string
    message: string
    actionType: 'chat_message' | 'connection_request'
  }>
  more: boolean
}
