import type { McpTool } from '../types'
import { prisma } from '@/lib/prisma'
import {
  ensureUserWaOrg,
  normalizeWhatsAppDigits,
  sendWhatsAppSmart,
  whatsappService,
} from '@/lib/whatsapp'

export const whatsappTools: McpTool[] = [
  {
    name: 'list_whatsapp_chats',
    description:
      'List recent WhatsApp conversation threads, unread counts, labels, and latest message snippets from OutreachAI’s native WhatsApp engine.',
    params: {
      limit: {
        type: 'number',
        description: 'Maximum number of chats to return (default 25)',
        optional: true,
      },
    },
    handler: async (args, userId) => {
      const org = await ensureUserWaOrg(userId)
      const chats = await whatsappService.getRecentChats(org.id)
      const max = Math.min(100, Math.max(1, Number(args.limit || 25)))
      return JSON.stringify({ count: chats.slice(0, max).length, chats: chats.slice(0, max) }, null, 2)
    },
  },
  {
    name: 'search_whatsapp_messages',
    description:
      'Search persisted WhatsApp messages across all threads by keyword or phrase.',
    params: {
      query: {
        type: 'string',
        description: 'Keyword or phrase to search in WhatsApp message history',
      },
      limit: {
        type: 'number',
        description: 'Max results to return (default 25)',
        optional: true,
      },
    },
    handler: async (args, userId) => {
      const org = await ensureUserWaOrg(userId)
      const results = await whatsappService.searchMessages(
        org.id,
        String(args.query || ''),
        Number(args.limit || 25),
      )
      return JSON.stringify({ count: results.length, messages: results }, null, 2)
    },
  },
  {
    name: 'send_whatsapp_message',
    description:
      'Send a direct WhatsApp message to a prospect phone number via connected Baileys QR session (or return a pre-filled wa.me deep link when no QR socket is active).',
    params: {
      toPhone: {
        type: 'string',
        description: 'Recipient phone number including country code (e.g. 919876543210 or +14155552671)',
      },
      message: {
        type: 'string',
        description: 'WhatsApp message text to send',
      },
    },
    handler: async (args, userId) => {
      const cleanPhone = normalizeWhatsAppDigits(String(args.toPhone || ''))
      if (!cleanPhone) {
        throw new Error(
          'Invalid toPhone: provide a valid WhatsApp phone number (7–15 digits including country code)',
        )
      }
      const message = String(args.message || '').trim()
      if (!message) {
        throw new Error('message is required')
      }
      const org = await ensureUserWaOrg(userId).catch(() => null)
      const optedOut = await Promise.resolve(
        prisma.wa_opt_out?.findFirst?.({
          where: {
            OR: [
              ...(org?.id ? [{ orgId: org.id, phone: cleanPhone }] : []),
              { userId, phone: cleanPhone },
            ],
          },
          select: { id: true },
        }),
      ).catch(() => null)
      if (optedOut) {
        throw new Error('Recipient opted out via STOP')
      }
      const res = await sendWhatsAppSmart({
        userId,
        toPhone: cleanPhone,
        message,
      })
      return JSON.stringify(res, null, 2)
    },
  },
  {
    name: 'schedule_whatsapp_followup',
    description:
      'Schedule a future WhatsApp follow-up message to be delivered automatically at a specific ISO timestamp.',
    params: {
      toPhone: {
        type: 'string',
        description: 'Recipient WhatsApp phone number including country code',
      },
      message: {
        type: 'string',
        description: 'Follow-up message text',
      },
      scheduledAt: {
        type: 'string',
        description: 'ISO 8601 timestamp when the WhatsApp message should send',
      },
    },
    handler: async (args, userId) => {
      const cleanPhone = normalizeWhatsAppDigits(String(args.toPhone || ''))
      if (!cleanPhone) {
        throw new Error(
          'Invalid toPhone: provide a valid WhatsApp phone number (7–15 digits including country code)',
        )
      }
      const message = String(args.message || '').trim()
      if (!message) {
        throw new Error('message is required')
      }
      const org = await ensureUserWaOrg(userId)
      const optedOut = await Promise.resolve(
        prisma.wa_opt_out?.findFirst?.({
          where: {
            OR: [{ orgId: org.id, phone: cleanPhone }, { userId, phone: cleanPhone }],
          },
          select: { id: true },
        }),
      ).catch(() => null)
      if (optedOut) {
        throw new Error('Recipient opted out via STOP')
      }
      const when = new Date(String(args.scheduledAt || ''))
      if (isNaN(when.getTime())) {
        throw new Error('Invalid scheduledAt ISO timestamp')
      }
      const created = await whatsappService.createScheduled(org.id, {
        chatId: cleanPhone,
        orgPhone: 'default',
        message,
        scheduledAt: when,
      })
      return JSON.stringify(created, null, 2)
    },
  },
]
