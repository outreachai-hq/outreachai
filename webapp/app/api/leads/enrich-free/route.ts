import { NextRequest, NextResponse } from 'next/server'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { getUserId } from '@/lib/getUserId'
import { enrichLeadFree } from '@/lib/freeEnrichment'

export async function POST(req: NextRequest) {
  const userId = await getUserId(req)
  if (!userId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const body = await req.json()
  const { leadId } = body as { leadId?: string }

  if (!leadId) {
    return NextResponse.json({ error: 'leadId is required' }, { status: 400 })
  }

  const lead = await prisma.lead.findUnique({
    where: { id: leadId },
    include: { leadList: true },
  })

  if (!lead || lead.leadList.userId !== userId) {
    return NextResponse.json({ error: 'Lead not found' }, { status: 404 })
  }

  const fullName = `${lead.firstName} ${lead.lastName ?? ''}`.trim()

  try {
    const enrichment = await enrichLeadFree({
      fullName,
      company: lead.company,
      headline: lead.headline ?? lead.linkedinHeadline,
      linkedinAbout: lead.linkedinAbout ?? lead.aboutSection,
      linkedinSnippet: lead.linkedinSnippet,
    })

    const existingCustomFields =
      lead.customFields && typeof lead.customFields === 'object' && !Array.isArray(lead.customFields)
        ? (lead.customFields as Record<string, unknown>)
        : {}

    const mergedEmails = Array.from(
      new Set([
        ...enrichment.allEmailsFound,
        ...(lead.email ? [lead.email] : []),
      ]),
    )
    const mergedPhones = Array.from(
      new Set([
        ...enrichment.allPhonesFound,
        ...(lead.phone ? [lead.phone] : []),
      ]),
    )

    const updatedCustomFields: Record<string, unknown> = {
      ...existingCustomFields,
      _enrichment: {
        emails: mergedEmails,
        phones: mergedPhones,
        websiteUrl: enrichment.websiteUrl,
        emailType: enrichment.emailType,
        isPredicted: enrichment.isPredicted,
        source: enrichment.source,
        confidence: enrichment.confidence,
        enrichedAt: new Date().toISOString(),
      },
    }

    const updatedLead = await prisma.lead.update({
      where: { id: leadId },
      data: {
        email: enrichment.email ?? lead.email,
        phone: enrichment.phone ?? lead.phone,
        enrichedAt: new Date(),
        enrichmentSource: enrichment.source ? `free-${enrichment.source}` : lead.enrichmentSource,
        customFields: updatedCustomFields as Prisma.InputJsonValue,
      },
    })

    return NextResponse.json({
      success: true,
      lead: {
        id: updatedLead.id,
        email: updatedLead.email,
        phone: updatedLead.phone,
        enrichment: {
          ...enrichment,
          allEmailsFound: mergedEmails,
          allPhonesFound: mergedPhones,
        },
      },
    })
  } catch (err: unknown) {
    const error = err as Error
    return NextResponse.json(
      { error: `Enrichment failed: ${error.message}` },
      { status: 500 },
    )
  }
}
