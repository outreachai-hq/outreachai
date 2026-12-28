import { prisma } from '@/lib/prisma'
import { applyContactEscrowToLead, isRunContactUnlocked } from '@/lib/booked/contactEscrow'

interface MaskableLead {
  id: string
  firstName: string
  lastName: string | null
  email: string | null
  company: string | null
  phone: string | null
  linkedinUrl: string | null
}

/**
 * Leads found by the Automate Agent keep their contact details hidden until the
 * contact is unlocked (paid). Every place that hands out lead-list leads (the
 * list view, the CSV export) must go through this so nothing leaks around the escrow.
 */
export async function maskLockedAgentLeads<T extends MaskableLead>(leads: T[]): Promise<T[]> {
  const leadIds = leads.map((l) => l.id)
  if (leadIds.length === 0) return leads

  const runs = await prisma.agentRun
    .findMany({
      where: { leadId: { in: leadIds } },
      select: {
        leadId: true,
        currentStep: true,
        replyClass: true,
        meetingVerified: true,
        outcomes: { select: { type: true, status: true } },
      },
    })
    .catch(() => [])

  const runByLead = new Map(runs.map((r) => [r.leadId, r]))
  return leads.map((lead) => {
    const run = runByLead.get(lead.id)
    if (!run || isRunContactUnlocked(run)) return lead
    // Same shape as the lead, only the contact fields are masked/emptied.
    // PAYMENTS OFF: phone numbers are shown too
    // return { ...applyContactEscrowToLead(lead, false), phone: null } as T
    return applyContactEscrowToLead(lead, false)
  })
}
