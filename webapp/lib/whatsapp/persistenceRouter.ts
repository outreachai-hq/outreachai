import { NextRequest, NextResponse } from 'next/server'
import { Prisma } from '@prisma/client'
import { waChatPersistenceService } from './chatPersistenceService'
import { whatsappService } from './whatsappService'

function ok<T>(data: T, status = 200, message = 'Success') {
  return NextResponse.json({ success: true, data, message }, { status })
}

function fail(message: string, status = 400) {
  return NextResponse.json({ success: false, message }, { status })
}

/**
 * Native Next.js App Router handler for all `wa_chat_persistence` endpoints
 * ported 1:1 from mf-engine-v2 (`wa_chat_persistence.routes.ts`), strictly scoped by `orgId`.
 */
export async function handleWaPersistenceSubroute(
  req: NextRequest,
  subSlug: string[],
  orgId: string,
  userId?: string | null,
): Promise<Response> {
  const method = req.method.toUpperCase()
  const subRoute = '/' + subSlug.join('/')

  try {
    // Backward-compat shorthand POST /flags { message_id, flag_type }
    if (method === 'POST' && subRoute === '/flags') {
      const body = await req.json().catch(() => ({}))
      if (!body.message_id || !body.flag_type) {
        return fail('message_id and flag_type required', 400)
      }
      const flag = await whatsappService.flagMessage(
        orgId,
        String(body.message_id),
        String(body.flag_type),
        typeof body.notes === 'string' ? body.notes : null,
        userId ?? undefined,
      )
      return ok(flag, 201)
    }

    // ── CHAT ROUTES ────────────────────────────────────────────────────────────
    if (method === 'POST' && subRoute === '/chats') {
      const body = await req.json().catch(() => ({}))
      if (!body.chat_id) return fail('chat_id required', 400)
      const chat = await waChatPersistenceService.createChat({
        org_id: orgId,
        chat_id: String(body.chat_id),
        org_phone: String(body.org_phone || 'default'),
        chat_name: typeof body.chat_name === 'string' ? body.chat_name : null,
        chat_type: typeof body.chat_type === 'string' ? body.chat_type : undefined,
        chat_image: typeof body.chat_image === 'string' ? body.chat_image : null,
        is_muted: Boolean(body.is_muted),
        is_archived: Boolean(body.is_archived),
        assigned_to: typeof body.assigned_to === 'string' ? body.assigned_to : null,
      })
      return ok(chat, 201)
    }

    if (method === 'GET' && subRoute === '/chats') {
      const page = Number(req.nextUrl.searchParams.get('page') || 1)
      const limit = Number(req.nextUrl.searchParams.get('limit') || 20)
      const search = req.nextUrl.searchParams.get('search') || undefined
      const archParam = req.nextUrl.searchParams.get('is_archived')
      const is_archived = archParam === 'true' ? true : archParam === 'false' ? false : undefined
      return ok(
        await waChatPersistenceService.listChats(orgId, { page, limit, search, is_archived }),
      )
    }

    if (subSlug[0] === 'chats' && subSlug[1]) {
      const chatId = decodeURIComponent(subSlug[1])

      if (subSlug.length === 2) {
        if (method === 'GET') {
          const chat = await waChatPersistenceService.getChat(orgId, chatId)
          if (!chat) return fail('Chat not found', 404)
          return ok(chat)
        }
        if (method === 'PATCH') {
          const body = await req.json().catch(() => ({}))
          return ok(await waChatPersistenceService.updateChat(orgId, chatId, body))
        }
        if (method === 'DELETE') {
          return ok(await waChatPersistenceService.deleteChat(orgId, chatId))
        }
      }

      if (method === 'POST' && subSlug[2] === 'archive') {
        const body = await req.json().catch(() => ({}))
        const isArchived = body.is_archived !== undefined ? Boolean(body.is_archived) : true
        return ok(await waChatPersistenceService.archiveChat(orgId, chatId, isArchived))
      }

      if (method === 'POST' && subSlug[2] === 'mute') {
        const body = await req.json().catch(() => ({}))
        const isMuted = body.is_muted !== undefined ? Boolean(body.is_muted) : true
        return ok(await waChatPersistenceService.muteChat(orgId, chatId, isMuted))
      }

      if (method === 'GET' && subSlug[2] === 'messages') {
        const page = Number(req.nextUrl.searchParams.get('page') || 1)
        const limit = Number(req.nextUrl.searchParams.get('limit') || 50)
        const message_type = req.nextUrl.searchParams.get('message_type') || undefined
        const fm = req.nextUrl.searchParams.get('from_me')
        const from_me = fm === 'true' ? true : fm === 'false' ? false : undefined
        return ok(
          await waChatPersistenceService.listChatMessages(orgId, chatId, {
            page,
            limit,
            message_type,
            from_me,
          }),
        )
      }

      // CHAT MEMBERS
      if (subSlug[2] === 'members') {
        if (method === 'GET' && subSlug.length === 3) {
          return ok(await waChatPersistenceService.getChatMembers(orgId, chatId))
        }
        if (method === 'POST' && subSlug.length === 3) {
          const body = await req.json().catch(() => ({}))
          if (!body.contact_id) return fail('contact_id required', 400)
          return ok(await waChatPersistenceService.upsertChatMember(orgId, chatId, body), 201)
        }
        if (method === 'DELETE' && subSlug[3]) {
          return ok(
            await waChatPersistenceService.removeChatMember(
              orgId,
              chatId,
              decodeURIComponent(subSlug[3]),
            ),
          )
        }
      }

      // CHAT METADATA
      if (subSlug[2] === 'metadata' && subSlug.length === 3) {
        if (method === 'GET') {
          return ok(await waChatPersistenceService.getChatMetadata(orgId, chatId))
        }
        if (method === 'PATCH') {
          const body = await req.json().catch(() => ({}))
          return ok(await waChatPersistenceService.upsertChatMetadata(orgId, chatId, body))
        }
      }

      // CHAT PAYLOAD
      if (subSlug[2] === 'payload' && subSlug.length === 3) {
        if (method === 'GET') {
          return ok(await waChatPersistenceService.getChatPayload(orgId, chatId))
        }
        if (method === 'PUT') {
          const body = await req.json().catch(() => ({}))
          return ok(
            await waChatPersistenceService.upsertChatPayload(
              orgId,
              chatId,
              (body.raw_payload ?? body) as Prisma.InputJsonValue,
            ),
          )
        }
      }
    }

    // ── BULK ROUTES ────────────────────────────────────────────────────────────
    if (method === 'POST' && subRoute === '/messages/bulk') {
      const body = await req.json().catch(() => ({}))
      const list = Array.isArray(body.messages) ? body.messages : []
      if (list.length === 0) return fail('messages array required', 400)
      return ok(await waChatPersistenceService.bulkCreateMessages(orgId, list), 201)
    }

    if (method === 'PATCH' && subRoute === '/delivery/bulk') {
      const body = await req.json().catch(() => ({}))
      const list = Array.isArray(body.updates) ? body.updates : []
      if (list.length === 0) return fail('updates array required', 400)
      return ok(await waChatPersistenceService.bulkUpdateDelivery(orgId, list))
    }

    // ── MESSAGE ROUTES ─────────────────────────────────────────────────────────
    if (method === 'POST' && subRoute === '/messages') {
      const body = await req.json().catch(() => ({}))
      if (!body.chat_id || !body.sender_phone) {
        return fail('chat_id and sender_phone required', 400)
      }
      const msg = await waChatPersistenceService.createMessage({
        org_id: orgId,
        chat_id: String(body.chat_id),
        unique_id: typeof body.unique_id === 'string' ? body.unique_id : undefined,
        message_id: typeof body.message_id === 'string' ? body.message_id : undefined,
        sender_phone: String(body.sender_phone),
        sender_name: typeof body.sender_name === 'string' ? body.sender_name : null,
        org_phone: String(body.org_phone || 'default'),
        from_me: Boolean(body.from_me),
        body: typeof body.body === 'string' ? body.body : null,
        message_type: typeof body.message_type === 'string' ? body.message_type : 'chat',
        duration: typeof body.duration === 'number' ? body.duration : undefined,
        ack: typeof body.ack === 'number' ? body.ack : undefined,
        timestamp: body.timestamp,
      })
      return ok(msg, 201)
    }

    if (subSlug[0] === 'messages' && subSlug[1]) {
      const messageId = decodeURIComponent(subSlug[1])

      if (subSlug.length === 2) {
        if (method === 'GET') {
          const msg = await waChatPersistenceService.getMessage(orgId, messageId)
          if (!msg) return fail('Message not found', 404)
          return ok(msg)
        }
        if (method === 'DELETE') {
          return ok(await waChatPersistenceService.deleteMessage(orgId, messageId))
        }
      }

      if (method === 'PATCH' && subSlug[2] === 'ack') {
        const body = await req.json().catch(() => ({}))
        return ok(
          await waChatPersistenceService.updateMessageAck(orgId, messageId, Number(body.ack ?? 1)),
        )
      }

      // DELIVERY
      if (subSlug[2] === 'delivery' && subSlug.length === 3) {
        if (method === 'GET') {
          return ok(await waChatPersistenceService.getDeliveryInfo(orgId, messageId))
        }
        if (method === 'PATCH') {
          const body = await req.json().catch(() => ({}))
          if (!body.recipient_phone || !body.status) {
            return fail('recipient_phone and status required', 400)
          }
          return ok(
            await waChatPersistenceService.upsertDelivery(
              orgId,
              messageId,
              String(body.recipient_phone),
              String(body.status),
              body.delivered_at,
              body.read_at,
            ),
          )
        }
      }

      // REACTIONS
      if (subSlug[2] === 'reactions') {
        if (method === 'GET' && subSlug.length === 3) {
          return ok(await waChatPersistenceService.getReactions(orgId, messageId))
        }
        if (method === 'POST' && subSlug.length === 3) {
          const body = await req.json().catch(() => ({}))
          if (!body.emoji) return fail('emoji required', 400)
          return ok(
            await waChatPersistenceService.addReaction(
              orgId,
              messageId,
              String(body.reacted_by_phone || 'me'),
              String(body.emoji),
            ),
            201,
          )
        }
        if (method === 'DELETE' && subSlug[3] && subSlug[4]) {
          return ok(
            await waChatPersistenceService.removeReaction(
              orgId,
              messageId,
              decodeURIComponent(subSlug[3]),
              decodeURIComponent(subSlug[4]),
            ),
          )
        }
      }

      // ATTACHMENTS
      if (subSlug[2] === 'attachments' && subSlug.length === 3) {
        if (method === 'GET') {
          return ok(await waChatPersistenceService.getAttachments(orgId, messageId))
        }
        if (method === 'POST') {
          const body = await req.json().catch(() => ({}))
          return ok(await waChatPersistenceService.addAttachment(orgId, messageId, body), 201)
        }
      }

      // FLAGS
      if (subSlug[2] === 'flags' && subSlug.length === 3) {
        if (method === 'GET') {
          return ok(await waChatPersistenceService.getFlags(orgId, messageId))
        }
        if (method === 'POST') {
          const body = await req.json().catch(() => ({}))
          return ok(
            await waChatPersistenceService.flagMessage(orgId, messageId, {
              flag_type: String(body.flag_type || 'follow_up'),
              flagged_by: typeof body.flagged_by === 'string' ? body.flagged_by : userId ?? null,
              reason: typeof body.reason === 'string' ? body.reason : null,
              notes: typeof body.notes === 'string' ? body.notes : null,
            }),
            201,
          )
        }
      }

      // MESSAGE PAYLOAD
      if (subSlug[2] === 'payload' && subSlug.length === 3) {
        if (method === 'GET') {
          return ok(await waChatPersistenceService.getMessagePayload(orgId, messageId))
        }
        if (method === 'PUT') {
          const body = await req.json().catch(() => ({}))
          return ok(
            await waChatPersistenceService.upsertMessagePayload(
              orgId,
              messageId,
              (body.raw_payload ?? body) as Prisma.InputJsonValue,
            ),
          )
        }
      }
    }

    // ── GLOBAL FLAG ROUTES ─────────────────────────────────────────────────────
    if (method === 'GET' && subRoute === '/flags/unresolved') {
      return ok(await waChatPersistenceService.getUnresolvedFlags(orgId))
    }

    if (method === 'PATCH' && subSlug[0] === 'flags' && subSlug[1] && subSlug[2] === 'resolve') {
      const body = await req.json().catch(() => ({}))
      return ok(
        await waChatPersistenceService.resolveFlag(
          orgId,
          decodeURIComponent(subSlug[1]),
          typeof body.resolved_by === 'string' ? body.resolved_by : userId ?? 'user',
        ),
      )
    }

    return fail(`Unknown persistence endpoint: ${method} ${subRoute}`, 404)
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Persistence error'
    return fail(msg, /not found/i.test(msg) ? 404 : 400)
  }
}
