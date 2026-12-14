import crypto from 'crypto'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'

export interface PaginatedResult<T> {
  data: T[]
  total: number
  page: number
  limit: number
  total_pages: number
}

/**
 * Native OutreachAI WhatsApp Chat Persistence Service.
 * 1:1 port of mf-engine-v2's `wa_chat_persistence` repository + service layer,
 * running directly against OutreachAI's PostgreSQL database with zero external API calls.
 */
class WaChatPersistenceService {
  // ── CHAT OPERATIONS ────────────────────────────────────────────────────────
  async createChat(input: {
    org_id: string
    chat_id: string
    org_phone: string
    chat_name?: string | null
    chat_type?: string
    chat_image?: string | null
    is_muted?: boolean
    is_archived?: boolean
    assigned_to?: string | null
  }) {
    return prisma.wa_chat.upsert({
      where: { chatId: input.chat_id },
      create: {
        orgId: input.org_id,
        chatId: input.chat_id,
        orgPhone: input.org_phone,
        chatName: input.chat_name ?? input.chat_id.replace(/@.+$/, ''),
        chatType: input.chat_type ?? (input.chat_id.endsWith('@g.us') ? 'group' : 'user'),
        chatImage: input.chat_image ?? null,
        isMuted: Boolean(input.is_muted),
        isArchived: Boolean(input.is_archived),
        assignedTo: input.assigned_to ?? null,
      },
      update: {
        ...(input.chat_name !== undefined ? { chatName: input.chat_name } : {}),
        ...(input.chat_image !== undefined ? { chatImage: input.chat_image } : {}),
        ...(input.is_muted !== undefined ? { isMuted: input.is_muted } : {}),
        ...(input.is_archived !== undefined ? { isArchived: input.is_archived } : {}),
        ...(input.assigned_to !== undefined ? { assignedTo: input.assigned_to } : {}),
      },
    })
  }

  async getChat(idOrChatId: string) {
    const byId = await prisma.wa_chat.findUnique({ where: { id: idOrChatId } })
    if (byId) return byId
    return prisma.wa_chat.findUnique({ where: { chatId: idOrChatId } })
  }

  async listChats(
    orgId: string,
    filters?: {
      page?: number
      limit?: number
      search?: string
      is_archived?: boolean
    },
  ): Promise<PaginatedResult<Awaited<ReturnType<typeof prisma.wa_chat.findMany>>[number]>> {
    const page = Math.max(1, Number(filters?.page || 1))
    const limit = Math.min(200, Math.max(1, Number(filters?.limit || 20)))
    const skip = (page - 1) * limit

    const where: Prisma.wa_chatWhereInput = { orgId }
    if (filters?.search) {
      where.OR = [
        { chatName: { contains: filters.search, mode: 'insensitive' } },
        { chatId: { contains: filters.search, mode: 'insensitive' } },
      ]
    }
    if (filters?.is_archived !== undefined) {
      where.isArchived = filters.is_archived
    }

    const [data, total] = await Promise.all([
      prisma.wa_chat.findMany({
        where,
        orderBy: { updatedAt: 'desc' },
        skip,
        take: limit,
      }),
      prisma.wa_chat.count({ where }),
    ])

    return {
      data,
      total,
      page,
      limit,
      total_pages: Math.ceil(total / limit),
    }
  }

  async updateChat(
    idOrChatId: string,
    patch: {
      chat_name?: string | null
      status?: string
      assigned_to?: string | null
      is_archived?: boolean
      is_muted?: boolean
      invite_link?: string | null
    },
  ) {
    const existing = await this.getChat(idOrChatId)
    if (!existing) throw new Error('Chat not found')
    return prisma.wa_chat.update({
      where: { id: existing.id },
      data: {
        ...(patch.chat_name !== undefined ? { chatName: patch.chat_name } : {}),
        ...(patch.status !== undefined ? { status: patch.status } : {}),
        ...(patch.assigned_to !== undefined ? { assignedTo: patch.assigned_to } : {}),
        ...(patch.is_archived !== undefined ? { isArchived: patch.is_archived } : {}),
        ...(patch.is_muted !== undefined ? { isMuted: patch.is_muted } : {}),
        ...(patch.invite_link !== undefined ? { inviteLink: patch.invite_link } : {}),
      },
    })
  }

  async archiveChat(idOrChatId: string, isArchived = true) {
    const existing = await this.getChat(idOrChatId)
    if (!existing) throw new Error('Chat not found')
    return prisma.wa_chat.update({
      where: { id: existing.id },
      data: { isArchived },
    })
  }

  async muteChat(idOrChatId: string, isMuted = true) {
    const existing = await this.getChat(idOrChatId)
    if (!existing) throw new Error('Chat not found')
    return prisma.wa_chat.update({
      where: { id: existing.id },
      data: { isMuted },
    })
  }

  // ── MESSAGE OPERATIONS ─────────────────────────────────────────────────────
  async createMessage(input: {
    org_id: string
    chat_id: string
    unique_id?: string
    message_id?: string
    sender_phone: string
    sender_name?: string | null
    org_phone: string
    from_me?: boolean
    body?: string | null
    message_type?: string
    has_media?: boolean
    media_key?: string | null
    media_path?: string | null
    duration?: number | null
    ack?: number
    quoted_message_id?: string | null
    timestamp?: string | Date
  }) {
    const uid = input.unique_id || input.message_id || crypto.randomUUID()
    const mid = input.message_id || uid
    const ts = input.timestamp ? new Date(input.timestamp) : new Date()

    await this.createChat({
      org_id: input.org_id,
      chat_id: input.chat_id,
      org_phone: input.org_phone,
      chat_name: input.sender_name ?? undefined,
    })

    return prisma.wa_message.upsert({
      where: { uniqueId: uid },
      create: {
        orgId: input.org_id,
        chatId: input.chat_id,
        uniqueId: uid,
        messageId: mid,
        senderPhone: input.sender_phone,
        senderName: input.sender_name ?? null,
        orgPhone: input.org_phone,
        fromMe: Boolean(input.from_me),
        body: input.body ?? null,
        messageType: input.message_type ?? 'chat',
        hasMedia: input.has_media ?? Boolean(input.media_path),
        mediaKey: input.media_key ?? null,
        mediaPath: input.media_path ?? null,
        duration: input.duration ?? null,
        ack: input.ack ?? (input.from_me ? 1 : 0),
        quotedMessageId: input.quoted_message_id ?? null,
        timestamp: ts,
      },
      update: {
        ...(input.body !== undefined ? { body: input.body } : {}),
        ...(input.ack !== undefined ? { ack: input.ack } : {}),
      },
    })
  }

  async getMessage(idOrUniqueId: string) {
    const byId = await prisma.wa_message.findUnique({ where: { id: idOrUniqueId } })
    if (byId) return byId
    const byUnique = await prisma.wa_message.findUnique({ where: { uniqueId: idOrUniqueId } })
    if (byUnique) return byUnique
    return prisma.wa_message.findUnique({ where: { messageId: idOrUniqueId } })
  }

  async listChatMessages(
    chatId: string,
    filters?: {
      page?: number
      limit?: number
      message_type?: string
      from_me?: boolean
    },
  ) {
    const page = Math.max(1, Number(filters?.page || 1))
    const limit = Math.min(200, Math.max(1, Number(filters?.limit || 50)))
    const skip = (page - 1) * limit

    const where: Prisma.wa_messageWhereInput = { chatId }
    if (filters?.message_type) where.messageType = filters.message_type
    if (filters?.from_me !== undefined) where.fromMe = filters.from_me

    const [data, total] = await Promise.all([
      prisma.wa_message.findMany({
        where,
        orderBy: { timestamp: 'desc' },
        skip,
        take: limit,
      }),
      prisma.wa_message.count({ where }),
    ])

    return {
      data,
      total,
      page,
      limit,
      total_pages: Math.ceil(total / limit),
    }
  }

  async updateMessageAck(idOrUniqueId: string, ack: number) {
    const msg = await this.getMessage(idOrUniqueId)
    if (!msg) throw new Error('Message not found')
    const updated = await prisma.wa_message.update({
      where: { id: msg.id },
      data: { ack },
    })

    if (ack >= 3 && msg.orgId) {
      prisma.wa_org
        .findUnique({ where: { id: msg.orgId }, select: { userId: true } })
        .then((org) => {
          if (!org?.userId) return
          return import('@/lib/workflowEngine').then(({ runWorkflowsForEvent }) =>
            runWorkflowsForEvent('whatsapp.message_read', org.userId!, {
              messageId: updated.id,
              chatId: updated.chatId,
              phone: updated.chatId.replace(/@.+$/, ''),
            }),
          )
        })
        .catch(() => {})
    }

    return updated
  }

  async deleteMessage(idOrUniqueId: string) {
    const msg = await this.getMessage(idOrUniqueId)
    if (!msg) throw new Error('Message not found')
    return prisma.wa_message.update({
      where: { id: msg.id },
      data: { isDeleted: true },
    })
  }

  // ── DELIVERY RECEIPTS ──────────────────────────────────────────────────────
  async upsertDelivery(
    idOrUniqueId: string,
    recipientPhone: string,
    status: string,
    deliveredAt?: string | Date | null,
    readAt?: string | Date | null,
  ) {
    const msg = await this.getMessage(idOrUniqueId)
    if (!msg) throw new Error('Message not found')
    return prisma.wa_message_delivery.upsert({
      where: {
        messageId_recipientPhone: {
          messageId: msg.id,
          recipientPhone,
        },
      },
      create: {
        messageId: msg.id,
        recipientPhone,
        status,
        deliveredAt: deliveredAt ? new Date(deliveredAt) : null,
        readAt: readAt ? new Date(readAt) : null,
      },
      update: {
        status,
        ...(deliveredAt !== undefined
          ? { deliveredAt: deliveredAt ? new Date(deliveredAt) : null }
          : {}),
        ...(readAt !== undefined ? { readAt: readAt ? new Date(readAt) : null } : {}),
      },
    })
  }

  async getDeliveryInfo(idOrUniqueId: string) {
    const msg = await this.getMessage(idOrUniqueId)
    if (!msg) return []
    return prisma.wa_message_delivery.findMany({ where: { messageId: msg.id } })
  }

  // ── REACTIONS ──────────────────────────────────────────────────────────────
  async addReaction(idOrUniqueId: string, reactedByPhone: string, emoji: string) {
    const msg = await this.getMessage(idOrUniqueId)
    if (!msg) throw new Error('Message not found')
    await prisma.wa_message.update({
      where: { id: msg.id },
      data: { hasReaction: true },
    })
    return prisma.wa_message_reaction.upsert({
      where: {
        messageId_reactedByPhone_emoji: {
          messageId: msg.id,
          reactedByPhone,
          emoji,
        },
      },
      create: {
        messageId: msg.id,
        reactedByPhone,
        emoji,
      },
      update: { reactedAt: new Date() },
    })
  }

  async removeReaction(idOrUniqueId: string, reactedByPhone: string, emoji: string) {
    const msg = await this.getMessage(idOrUniqueId)
    if (!msg) return null
    return prisma.wa_message_reaction
      .delete({
        where: {
          messageId_reactedByPhone_emoji: {
            messageId: msg.id,
            reactedByPhone,
            emoji,
          },
        },
      })
      .catch(() => null)
  }

  async getReactions(idOrUniqueId: string) {
    const msg = await this.getMessage(idOrUniqueId)
    if (!msg) return { reactions: [], summary: {} as Record<string, number> }
    const reactions = await prisma.wa_message_reaction.findMany({ where: { messageId: msg.id } })
    const summary: Record<string, number> = {}
    for (const r of reactions) {
      summary[r.emoji] = (summary[r.emoji] || 0) + 1
    }
    return { reactions, summary }
  }

  // ── ATTACHMENTS ────────────────────────────────────────────────────────────
  async addAttachment(
    idOrUniqueId: string,
    input: {
      filename?: string | null
      mimetype?: string | null
      filesize?: number | null
      media_url?: string | null
      thumbnail_url?: string | null
      width?: number | null
      height?: number | null
      duration?: number | null
      is_downloaded?: boolean
      local_path?: string | null
    },
  ) {
    const msg = await this.getMessage(idOrUniqueId)
    if (!msg) throw new Error('Message not found')
    return prisma.wa_message_attachment.create({
      data: {
        messageId: msg.id,
        filename: input.filename ?? null,
        mimetype: input.mimetype ?? null,
        filesize: input.filesize ?? null,
        mediaUrl: input.media_url ?? null,
        thumbnailUrl: input.thumbnail_url ?? null,
        width: input.width ?? null,
        height: input.height ?? null,
        duration: input.duration ?? null,
        isDownloaded: Boolean(input.is_downloaded),
        localPath: input.local_path ?? null,
      },
    })
  }

  async getAttachments(idOrUniqueId: string) {
    const msg = await this.getMessage(idOrUniqueId)
    if (!msg) return []
    return prisma.wa_message_attachment.findMany({ where: { messageId: msg.id } })
  }

  // ── FLAGS ──────────────────────────────────────────────────────────────────
  async flagMessage(
    idOrUniqueId: string,
    input: {
      flag_type: string
      flagged_by?: string | null
      reason?: string | null
      notes?: string | null
    },
  ) {
    const msg = await this.getMessage(idOrUniqueId)
    if (!msg) throw new Error('Message not found')
    const flag = await prisma.wa_message_flag.create({
      data: {
        messageId: msg.id,
        flagType: input.flag_type || 'follow_up',
        flaggedBy: input.flagged_by ?? null,
        reason: input.reason ?? null,
        notes: input.notes ?? null,
      },
    })
    await prisma.wa_chat
      .update({
        where: { chatId: msg.chatId },
        data: { flagCount: { increment: 1 } },
      })
      .catch(() => {})
    return flag
  }

  async getFlags(idOrUniqueId: string) {
    const msg = await this.getMessage(idOrUniqueId)
    if (!msg) return []
    return prisma.wa_message_flag.findMany({ where: { messageId: msg.id } })
  }

  async resolveFlag(flagId: string, resolvedBy?: string | null) {
    return prisma.wa_message_flag.update({
      where: { id: flagId },
      data: {
        isResolved: true,
        resolvedBy: resolvedBy ?? 'system',
        resolvedAt: new Date(),
      },
    })
  }

  async getUnresolvedFlags(orgId: string) {
    return prisma.wa_message_flag.findMany({
      where: {
        isResolved: false,
        message: { orgId },
      },
      include: { message: true },
      orderBy: { createdAt: 'desc' },
    })
  }

  // ── ATOMIC BULK OPERATIONS ─────────────────────────────────────────────────
  async bulkCreateMessages(
    orgId: string,
    messages: Array<{
      chat_id: string
      unique_id?: string
      message_id?: string
      sender_phone: string
      org_phone: string
      from_me?: boolean
      body?: string | null
      message_type?: string
      timestamp?: string | Date
    }>,
  ) {
    const items = messages.slice(0, 1000).map((m) => {
      const uid = m.unique_id || m.message_id || crypto.randomUUID()
      return {
        orgId,
        chatId: m.chat_id,
        uniqueId: uid,
        messageId: m.message_id || uid,
        senderPhone: m.sender_phone,
        orgPhone: m.org_phone,
        fromMe: Boolean(m.from_me),
        body: m.body ?? null,
        messageType: m.message_type ?? 'chat',
        timestamp: m.timestamp ? new Date(m.timestamp) : new Date(),
      }
    })

    const created = await prisma.$transaction(async (tx) => {
      const res = await tx.wa_message.createMany({
        data: items,
        skipDuplicates: true,
      })
      return res.count
    })

    return { count: created }
  }

  async bulkUpdateDelivery(
    updates: Array<{
      message_id: string
      recipient_phone: string
      status: string
      delivered_at?: string | Date | null
      read_at?: string | Date | null
    }>,
  ) {
    const count = await prisma.$transaction(async (tx) => {
      let updated = 0
      for (const u of updates.slice(0, 1000)) {
        await tx.wa_message_delivery.upsert({
          where: {
            messageId_recipientPhone: {
              messageId: u.message_id,
              recipientPhone: u.recipient_phone,
            },
          },
          create: {
            messageId: u.message_id,
            recipientPhone: u.recipient_phone,
            status: u.status,
            deliveredAt: u.delivered_at ? new Date(u.delivered_at) : null,
            readAt: u.read_at ? new Date(u.read_at) : null,
          },
          update: {
            status: u.status,
            ...(u.delivered_at !== undefined
              ? { deliveredAt: u.delivered_at ? new Date(u.delivered_at) : null }
              : {}),
            ...(u.read_at !== undefined
              ? { readAt: u.read_at ? new Date(u.read_at) : null }
              : {}),
          },
        })
        updated++
      }
      return updated
    })

    return { count }
  }

  // ── CHAT MEMBERS ───────────────────────────────────────────────────────────
  async getChatMembers(idOrChatId: string) {
    const chat = await this.getChat(idOrChatId)
    if (!chat) return []
    return prisma.wa_chat_member.findMany({
      where: { chatId: chat.id },
      orderBy: [{ isAdmin: 'desc' }, { joinedAt: 'asc' }],
    })
  }

  async upsertChatMember(
    idOrChatId: string,
    input: {
      contact_id: string
      contact_name?: string | null
      contact_image?: string | null
      is_admin?: boolean
      is_super_admin?: boolean
    },
  ) {
    const chat = await this.getChat(idOrChatId)
    if (!chat) throw new Error('Chat not found')
    return prisma.wa_chat_member.upsert({
      where: {
        chatId_contactId: {
          chatId: chat.id,
          contactId: input.contact_id,
        },
      },
      create: {
        chatId: chat.id,
        contactId: input.contact_id,
        contactName: input.contact_name ?? null,
        contactImage: input.contact_image ?? null,
        isAdmin: Boolean(input.is_admin),
        isSuperAdmin: Boolean(input.is_super_admin),
      },
      update: {
        ...(input.contact_name !== undefined ? { contactName: input.contact_name } : {}),
        ...(input.contact_image !== undefined ? { contactImage: input.contact_image } : {}),
        ...(input.is_admin !== undefined ? { isAdmin: input.is_admin } : {}),
        ...(input.is_super_admin !== undefined ? { isSuperAdmin: input.is_super_admin } : {}),
        leftAt: null,
      },
    })
  }

  async removeChatMember(idOrChatId: string, contactId: string) {
    const chat = await this.getChat(idOrChatId)
    if (!chat) return { ok: false }
    await prisma.wa_chat_member.updateMany({
      where: { chatId: chat.id, contactId },
      data: { leftAt: new Date() },
    })
    return { ok: true }
  }

  // ── CHAT METADATA & RAW PAYLOADS ───────────────────────────────────────────
  async getChatMetadata(idOrChatId: string) {
    const chat = await this.getChat(idOrChatId)
    if (!chat) return null
    return prisma.wa_chat_metadata.findUnique({ where: { chatId: chat.chatId } })
  }

  async upsertChatMetadata(
    idOrChatId: string,
    data: {
      custom_properties?: Prisma.InputJsonValue
      hubspot_metadata?: Prisma.InputJsonValue
      zohocrm_metadata?: Prisma.InputJsonValue
      zohodesk_metadata?: Prisma.InputJsonValue
      freshdesk_metadata?: Prisma.InputJsonValue
      snooze_metadata?: Prisma.InputJsonValue
      ai_metadata?: Prisma.InputJsonValue
    },
  ) {
    const chat = await this.getChat(idOrChatId)
    if (!chat) throw new Error('Chat not found')
    return prisma.wa_chat_metadata.upsert({
      where: { chatId: chat.chatId },
      create: {
        chatId: chat.chatId,
        customProperties: data.custom_properties ?? Prisma.JsonNull,
        hubspotMetadata: data.hubspot_metadata ?? Prisma.JsonNull,
        zohocrmMetadata: data.zohocrm_metadata ?? Prisma.JsonNull,
        zohodeskMetadata: data.zohodesk_metadata ?? Prisma.JsonNull,
        freshdeskMetadata: data.freshdesk_metadata ?? Prisma.JsonNull,
        snoozeMetadata: data.snooze_metadata ?? Prisma.JsonNull,
        aiMetadata: data.ai_metadata ?? Prisma.JsonNull,
      },
      update: {
        ...(data.custom_properties !== undefined ? { customProperties: data.custom_properties } : {}),
        ...(data.hubspot_metadata !== undefined ? { hubspotMetadata: data.hubspot_metadata } : {}),
        ...(data.zohocrm_metadata !== undefined ? { zohocrmMetadata: data.zohocrm_metadata } : {}),
        ...(data.zohodesk_metadata !== undefined ? { zohodeskMetadata: data.zohodesk_metadata } : {}),
        ...(data.freshdesk_metadata !== undefined ? { freshdeskMetadata: data.freshdesk_metadata } : {}),
        ...(data.snooze_metadata !== undefined ? { snoozeMetadata: data.snooze_metadata } : {}),
        ...(data.ai_metadata !== undefined ? { aiMetadata: data.ai_metadata } : {}),
      },
    })
  }

  async getMessagePayload(idOrUniqueId: string) {
    const msg = await this.getMessage(idOrUniqueId)
    if (!msg) return null
    return prisma.wa_message_payload.findUnique({ where: { messageId: msg.id } })
  }

  async upsertMessagePayload(idOrUniqueId: string, rawPayload: Prisma.InputJsonValue) {
    const msg = await this.getMessage(idOrUniqueId)
    if (!msg) throw new Error('Message not found')
    return prisma.wa_message_payload.upsert({
      where: { messageId: msg.id },
      create: { messageId: msg.id, rawPayload },
      update: { rawPayload },
    })
  }

  async getChatPayload(idOrChatId: string) {
    const chat = await this.getChat(idOrChatId)
    if (!chat) return null
    return prisma.wa_chat_payload.findUnique({ where: { chatId: chat.id } })
  }

  async upsertChatPayload(idOrChatId: string, rawPayload: Prisma.InputJsonValue) {
    const chat = await this.getChat(idOrChatId)
    if (!chat) throw new Error('Chat not found')
    return prisma.wa_chat_payload.upsert({
      where: { chatId: chat.id },
      create: { chatId: chat.id, rawPayload },
      update: { rawPayload },
    })
  }
}

export const waChatPersistenceService = new WaChatPersistenceService()
export default waChatPersistenceService
