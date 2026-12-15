import { describe, it, expect, vi } from 'vitest'
import type { WASocket } from '@whiskeysockets/baileys'
import { resolveRegisteredJid } from '@/lib/whatsapp/sessionService'

function fakeSession(onWhatsApp: (n: string) => Promise<unknown>, orgPhone = '919999900000') {
  return { orgPhone, sock: { onWhatsApp: vi.fn(onWhatsApp) } as unknown as WASocket }
}

describe('resolveRegisteredJid (send-time WhatsApp registration check)', () => {
  it('returns WhatsApp’s JID for a registered number', async () => {
    const s = fakeSession(async () => [{ jid: '918000000001@s.whatsapp.net', exists: true }])
    await expect(resolveRegisteredJid(s, '918000000001@s.whatsapp.net')).resolves.toBe(
      '918000000001@s.whatsapp.net',
    )
  })

  it('repairs a 10-digit number from an older send with the connected phone’s country code', async () => {
    const s = fakeSession(async (n) =>
      n === '918000000002' ? [{ jid: '918000000002@s.whatsapp.net', exists: true }] : [],
    )
    await expect(resolveRegisteredJid(s, '8000000002@s.whatsapp.net')).resolves.toBe(
      '918000000002@s.whatsapp.net',
    )
  })

  it('refuses a number with no WhatsApp account', async () => {
    const s = fakeSession(async () => [])
    await expect(resolveRegisteredJid(s, '918000000003@s.whatsapp.net')).rejects.toThrow(
      /not registered on WhatsApp/,
    )
  })

  it('does not block sending when the lookup itself fails', async () => {
    const s = fakeSession(async () => {
      throw new Error('timed out')
    })
    await expect(resolveRegisteredJid(s, '918000000004@s.whatsapp.net')).resolves.toBe(
      '918000000004@s.whatsapp.net',
    )
  })

  it('sends private-ID and group chats unchanged without a lookup', async () => {
    const s = fakeSession(async () => [])
    await expect(resolveRegisteredJid(s, '185783155720372@lid')).resolves.toBe('185783155720372@lid')
    await expect(resolveRegisteredJid(s, '120363419756791965@g.us')).resolves.toBe('120363419756791965@g.us')
    expect(s.sock.onWhatsApp).not.toHaveBeenCalled()
  })
})
