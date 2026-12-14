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
 * running directly against OutreachAI's PostgreSQL database with strict multi-tenant `orgId` isolation.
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
      where: {
        orgId_chatId: {
          orgId: input.org_id,
          chatId: input.chat_id,
        },
      },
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

  async getChat(orgId: string, idOrChatId: string) {
    const byComposite = await prisma.wa_chat
      .findUnique({
        where: {
          orgId_chatId: {
            orgId,
            chatId: idOrChatId,
          },
        },
      })
      .catch(() => null)
    if (byComposite) {
      if (byComposite.orgId && byComposite.orgId !== orgId) return null
      return byComposite
    }

    const byFirst = await prisma.wa_chat
      .findFirst({
        where: {
          orgId,
          OR: [{ id: idOrChatId }, { chatId: idOrChatId }],
        },
      })
      .catch(() => null)
    if (byFirst) {
      if (byFirst.orgId && byFirst.orgId !== orgId) return null
      return byFirst
    }
    return null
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
    orgId: string,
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
    const existing = await this.getChat(orgId, idOrChatId)
    if (!existing) throw new Error('Chat not found')
    return prisma.wa_chat.update({
      where: {
        orgId_chatId: {
          orgId,
          chatId: existing.chatId,
        },
      },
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

  async archiveChat(orgId: string, idOrChatId: string, isArchived = true) {
    const existing = await this.getChat(orgId, idOrChatId)
    if (!existing) throw new Error('Chat not found')
    return prisma.wa_chat.update({
      where: {
        orgId_chatId: {
          orgId,
          chatId: existing.chatId,
        },
      },
      data: { isArchived },
    })
  }

  async muteChat(orgId: string, idOrChatId: string, isMuted = true) {
    const existing = await this.getChat(orgId, idOrChatId)
    if (!existing) throw new Error('Chat not found')
    return prisma.wa_chat.update({
      where: {
        orgId_chatId: {
          orgId,
          chatId: existing.chatId,
        },
      },
      data: { isMuted },
    })
  }

  async deleteChat(orgId: string, idOrChatId: string) {
    const existing = await this.getChat(orgId, idOrChatId)
    if (!existing) throw new Error('Chat not found')

    await Promise.all([
      prisma.wa_chat_label
        .deleteMany({ where: { orgId, chatId: existing.chatId } })
        .catch(() => {}),
      prisma.wa_message
        .updateMany({ where: { orgId, chatId: existing.chatId }, data: { isDeleted: true } })
        .catch(() => {}),
    ])
    await prisma.wa_chat.deleteMany({ where: { id: existing.id, orgId } })
    return { success: true, id: existing.id, chatId: existing.chatId }
  }

  // ── MESSAGE OPERATIONS ─────────────────────────────────────────────────────
  private async updateScopedMessageRow(
    msg: { id: string; orgId: string | null; chatId: string },
    orgId: string,
    data: Prisma.wa_messageUpdateInput & Prisma.wa_messageUpdateManyMutationInput,
  ) {
    if (typeof prisma.wa_message.update === 'function') {
      return prisma.wa_message.update({
        where: { id: msg.id },
        data,
      })
    }
    await prisma.wa_message.updateMany({
      where: { id: msg.id, orgId },
      data,
    })
    return { ...msg, ...data }
  }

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

    const existingMsg = await prisma.wa_message
      .findUnique({ where: { uniqueId: uid } })
      .catch(() => null)
    if (existingMsg && existingMsg.orgId && existingMsg.orgId !== input.org_id) {
      throw new Error('Message not found')
    }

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

  async getMessage(orgId: string, idOrUniqueId: string) {
    const byFirst = await prisma.wa_message
      .findFirst({
        where: {
          orgId,
          OR: [
            { id: idOrUniqueId },
            { uniqueId: idOrUniqueId },
            { messageId: idOrUniqueId },
          ],
        },
      })
      .catch(() => null)
    if (byFirst) {
      if (byFirst.orgId && byFirst.orgId !== orgId) return null
      return byFirst
    }

    const byUnique = await prisma.wa_message
      .findUnique({ where: { uniqueId: idOrUniqueId } })
      .catch(() => null)
    if (byUnique && byUnique.orgId === orgId) {
      return byUnique
    }
    return null
  }

  async listChatMessages(
    orgId: string,
    chatId: string,
    filters?: {
      page?: number
      limit?: number
      message_type?: string
      from_me?: boolean
    },
  ) {
    const chat = await this.getChat(orgId, chatId)
    if (!chat) throw new Error('Chat not found')

    const page = Math.max(1, Number(filters?.page || 1))
    const limit = Math.min(200, Math.max(1, Number(filters?.limit || 50)))
    const skip = (page - 1) * limit

    const where: Prisma.wa_messageWhereInput = {
      orgId,
      chatId: chat.chatId,
      isDeleted: false,
    }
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

  async updateMessageAck(orgId: string, idOrUniqueId: string, ack: number) {
    const msg = await this.getMessage(orgId, idOrUniqueId)
    if (!msg) throw new Error('Message not found')
    const updated = await this.updateScopedMessageRow(msg, orgId, { ack })

    if (ack >= 3 && msg.orgId) {
      prisma.wa_org
        .findUnique({ where: { id: msg.orgId }, select: { userId: true } })
        .then((org) => {
          if (!org?.userId) return
          return import('@/lib/workflowEngine').then(({ runWorkflowsForEvent }) =>
            runWorkflowsForEvent('whatsapp.message_read', org.userId!, {
              messageId: msg.id,
              chatId: msg.chatId,
              phone: msg.chatId.replace(/@.+$/, ''),
            }),
          )
        })
        .catch(() => {})
    }

    return updated
  }

  async ackMessage(orgId: string, idOrUniqueId: string, ack: number) {
    return this.updateMessageAck(orgId, idOrUniqueId, ack)
  }

  async deleteMessage(orgId: string, idOrUniqueId: string) {
    const msg = await this.getMessage(orgId, idOrUniqueId)
    if (!msg) throw new Error('Message not found')
    return this.updateScopedMessageRow(msg, orgId, { isDeleted: true })
  }

  // ── DELIVERY RECEIPTS ──────────────────────────────────────────────────────
  async upsertDelivery(
    orgId: string,
    idOrUniqueId: string,
    recipientPhone: string,
    status: string,
    deliveredAt?: string | Date | null,
    readAt?: string | Date | null,
  ) {
    const msg = await this.getMessage(orgId, idOrUniqueId)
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

  async getDeliveryInfo(orgId: string, idOrUniqueId: string) {
    const msg = await this.getMessage(orgId, idOrUniqueId)
    if (!msg) throw new Error('Message not found')
    return prisma.wa_message_delivery.findMany({ where: { messageId: msg.id } })
  }

  // ── REACTIONS ──────────────────────────────────────────────────────────────
  async addReaction(orgId: string, idOrUniqueId: string, reactedByPhone: string, emoji: string) {
    const msg = await this.getMessage(orgId, idOrUniqueId)
    if (!msg) throw new Error('Message not found')
    await this.updateScopedMessageRow(msg, orgId, { hasReaction: true })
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

  async removeReaction(orgId: string, idOrUniqueId: string, reactedByPhone: string, emoji: string) {
    const msg = await this.getMessage(orgId, idOrUniqueId)
    if (!msg) throw new Error('Message not found')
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

  async getReactions(orgId: string, idOrUniqueId: string) {
    const msg = await this.getMessage(orgId, idOrUniqueId)
    if (!msg) throw new Error('Message not found')
    const reactions = await prisma.wa_message_reaction.findMany({ where: { messageId: msg.id } })
    const summary: Record<string, number> = {}
    for (const r of reactions) {
      summary[r.emoji] = (summary[r.emoji] || 0) + 1
    }
    return { reactions, summary }
  }

  // ── ATTACHMENTS ────────────────────────────────────────────────────────────
  async addAttachment(
    orgId: string,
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
    const msg = await this.getMessage(orgId, idOrUniqueId)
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

  async getAttachments(orgId: string, idOrUniqueId: string) {
    const msg = await this.getMessage(orgId, idOrUniqueId)
    if (!msg) throw new Error('Message not found')
    return prisma.wa_message_attachment.findMany({ where: { messageId: msg.id } })
  }

  // ── FLAGS ──────────────────────────────────────────────────────────────────
  async flagMessage(
    orgId: string,
    idOrUniqueId: string,
    input: {
      flag_type: string
      flagged_by?: string | null
      reason?: string | null
      notes?: string | null
    },
  ) {
    const msg = await this.getMessage(orgId, idOrUniqueId)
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
        where: {
          orgId_chatId: {
            orgId,
            chatId: msg.chatId,
          },
        },
        data: { flagCount: { increment: 1 } },
      })
      .catch(() => {})
    return flag
  }

  async getFlags(orgId: string, idOrUniqueId: string) {
    const msg = await this.getMessage(orgId, idOrUniqueId)
    if (!msg) throw new Error('Message not found')
    return prisma.wa_message_flag.findMany({ where: { messageId: msg.id } })
  }

  async resolveFlag(orgId: string, flagId: string, resolvedBy?: string | null) {
    const matching = await prisma.wa_message_flag.findMany({
      where: {
        id: flagId,
        message: { orgId },
      },
      include: { message: true },
      take: 1,
    })
    const existing = matching[0]
    if (!existing || (existing.message?.orgId && existing.message.orgId !== orgId)) {
      throw new Error('Flag not found')
    }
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

    return { count: typeof created === 'number' ? created : items.length }
  }

  async bulkUpdateDelivery(
    orgId: string,
    updates: Array<{
      message_id: string
      recipient_phone: string
      status: string
      delivered_at?: string | Date | null
      read_at?: string | Date | null
    }>,
  ) {
    const sliced = updates.slice(0, 1000)
    const candidateIds = Array.from(new Set(sliced.map((u) => u.message_id)))
    const ownedMessages = await prisma.wa_message.findMany({
      where: {
        orgId,
        OR: [
          { id: { in: candidateIds } },
          { uniqueId: { in: candidateIds } },
          { messageId: { in: candidateIds } },
        ],
      },
      select: { id: true, uniqueId: true, messageId: true, orgId: true },
    })

    const idLookup = new Map<string, string>()
    for (const m of ownedMessages) {
      if (m.orgId && m.orgId !== orgId) continue
      idLookup.set(m.id, m.id)
      idLookup.set(m.uniqueId, m.id)
      idLookup.set(m.messageId, m.id)
    }

    const ops: Array<ReturnType<typeof prisma.wa_message_delivery.upsert>> = []
    for (const u of sliced) {
      const resolvedMsgId = idLookup.get(u.message_id)
      if (!resolvedMsgId) continue
      ops.push(
        prisma.wa_message_delivery.upsert({
          where: {
            messageId_recipientPhone: {
              messageId: resolvedMsgId,
              recipientPhone: u.recipient_phone,
            },
          },
          create: {
            messageId: resolvedMsgId,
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
        }),
      )
    }

    if (ops.length > 0) {
      await prisma.$transaction(ops)
    }

    return { count: ops.length }
  }

  // ── CHAT MEMBERS ───────────────────────────────────────────────────────────
  async getChatMembers(orgId: string, idOrChatId: string) {
    const chat = await this.getChat(orgId, idOrChatId)
    if (!chat) throw new Error('Chat not found')
    return prisma.wa_chat_member.findMany({
      where: { chatId: chat.id },
      orderBy: [{ isAdmin: 'desc' }, { joinedAt: 'asc' }],
    })
  }

  async upsertChatMember(
    orgId: string,
    idOrChatId: string,
    input: {
      contact_id: string
      contact_name?: string | null
      contact_image?: string | null
      is_admin?: boolean
      is_super_admin?: boolean
    },
  ) {
    const chat = await this.getChat(orgId, idOrChatId)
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

  async removeChatMember(orgId: string, idOrChatId: string, contactId: string) {
    const chat = await this.getChat(orgId, idOrChatId)
    if (!chat) throw new Error('Chat not found')
    await prisma.wa_chat_member.updateMany({
      where: { chatId: chat.id, contactId },
      data: { leftAt: new Date() },
    })
    return { ok: true }
  }

  // ── CHAT METADATA & RAW PAYLOADS ───────────────────────────────────────────
  async getChatMetadata(orgId: string, idOrChatId: string) {
    const chat = await this.getChat(orgId, idOrChatId)
    if (!chat) throw new Error('Chat not found')
    const meta = await prisma.wa_chat_metadata.findUnique({
      where: {
        orgId_chatId: {
          orgId,
          chatId: chat.chatId,
        },
      },
    })
    if (meta && meta.orgId && meta.orgId !== orgId) return null
    return meta
  }

  async getMetadata(orgId: string, idOrChatId: string) {
    return this.getChatMetadata(orgId, idOrChatId)
  }

  async upsertChatMetadata(
    orgId: string,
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
    const chat = await this.getChat(orgId, idOrChatId)
    if (!chat) throw new Error('Chat not found')
    return prisma.wa_chat_metadata.upsert({
      where: {
        orgId_chatId: {
          orgId,
          chatId: chat.chatId,
        },
      },
      create: {
        orgId,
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

  async upsertMetadata(
    orgId: string,
    idOrChatId: string,
    data: Parameters<WaChatPersistenceService['upsertChatMetadata']>[2],
  ) {
    return this.upsertChatMetadata(orgId, idOrChatId, data)
  }

  async getMessagePayload(orgId: string, idOrUniqueId: string) {
    const msg = await this.getMessage(orgId, idOrUniqueId)
    if (!msg) throw new Error('Message not found')
    return prisma.wa_message_payload.findUnique({ where: { messageId: msg.id } })
  }

  async getPayload(orgId: string, idOrUniqueId: string) {
    return this.getMessagePayload(orgId, idOrUniqueId)
  }

  async upsertMessagePayload(orgId: string, idOrUniqueId: string, rawPayload: Prisma.InputJsonValue) {
    const msg = await this.getMessage(orgId, idOrUniqueId)
    if (!msg) throw new Error('Message not found')
    return prisma.wa_message_payload.upsert({
      where: { messageId: msg.id },
      create: { messageId: msg.id, rawPayload },
      update: { rawPayload },
    })
  }

  async upsertPayload(orgId: string, idOrUniqueId: string, rawPayload: Prisma.InputJsonValue) {
    return this.upsertMessagePayload(orgId, idOrUniqueId, rawPayload)
  }

  async getChatPayload(orgId: string, idOrChatId: string) {
    const chat = await this.getChat(orgId, idOrChatId)
    if (!chat) throw new Error('Chat not found')
    return prisma.wa_chat_payload.findUnique({ where: { chatId: chat.id } })
  }

  async upsertChatPayload(orgId: string, idOrChatId: string, rawPayload: Prisma.InputJsonValue) {
    const chat = await this.getChat(orgId, idOrChatId)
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
