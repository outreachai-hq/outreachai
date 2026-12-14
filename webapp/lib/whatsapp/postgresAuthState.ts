import {
  BufferJSON,
  initAuthCreds,
  proto,
  type AuthenticationCreds,
  type AuthenticationState,
  type SignalDataSet,
  type SignalDataTypeMap,
} from '@whiskeysockets/baileys'
import { prisma } from '@/lib/prisma'
import { encrypt, safeDecrypt } from '@/lib/encryption'

function encodePayload(value: unknown): string {
  const raw = JSON.stringify(value, BufferJSON.replacer)
  try {
    return encrypt(raw)
  } catch {
    return raw
  }
}

function decodePayload<T>(stored: string): T | null {
  try {
    const decrypted = safeDecrypt(stored) ?? stored
    return JSON.parse(decrypted, BufferJSON.reviver) as T
  } catch {
    try {
      return JSON.parse(stored, BufferJSON.reviver) as T
    } catch {
      return null
    }
  }
}

/**
 * PostgreSQL-backed Baileys Multi-Device AuthenticationState.
 * Replaces local disk `wa-sessions/<phoneId>` files so scanned QR sessions
 * survive container restarts and redeployments automatically.
 */
export async function loadPostgresAuthState(phoneId: string): Promise<{
  state: AuthenticationState
  saveCreds: () => Promise<void>
  clearState: () => Promise<void>
}> {
  const existingCredsRow = await prisma.wa_auth_state
    .findUnique({
      where: { phoneId_keyName: { phoneId, keyName: 'creds' } },
    })
    .catch(() => null)

  const creds: AuthenticationCreds =
    (existingCredsRow ? decodePayload<AuthenticationCreds>(existingCredsRow.payload) : null) ??
    initAuthCreds()

  const writeKey = async (keyName: string, data: unknown) => {
    if (data === null || data === undefined) {
      await prisma.wa_auth_state
        .deleteMany({ where: { phoneId, keyName } })
        .catch(() => {})
      return
    }
    const payload = encodePayload(data)
    await prisma.wa_auth_state.upsert({
      where: { phoneId_keyName: { phoneId, keyName } },
      create: { phoneId, keyName, payload },
      update: { payload },
    })
  }

  const state: AuthenticationState = {
    creds,
    keys: {
      get: async <T extends keyof SignalDataTypeMap>(type: T, ids: string[]) => {
        const result: { [id: string]: SignalDataTypeMap[T] } = {}
        if (ids.length === 0) return result

        const keyNames = ids.map((id) => `${type}-${id}`)
        const rows = await prisma.wa_auth_state
          .findMany({
            where: { phoneId, keyName: { in: keyNames } },
          })
          .catch(() => [])

        const byName = new Map(rows.map((r) => [r.keyName, r.payload]))
        for (const id of ids) {
          const raw = byName.get(`${type}-${id}`)
          if (!raw) continue
          let parsed = decodePayload<SignalDataTypeMap[T]>(raw)
          if (type === 'app-state-sync-key' && parsed) {
            parsed = proto.Message.AppStateSyncKeyData.fromObject(
              parsed as unknown as Record<string, unknown>,
            ) as unknown as SignalDataTypeMap[T]
          }
          if (parsed) {
            result[id] = parsed
          }
        }
        return result
      },
      set: async (data: SignalDataSet) => {
        const ops: Array<
          | ReturnType<typeof prisma.wa_auth_state.upsert>
          | ReturnType<typeof prisma.wa_auth_state.deleteMany>
        > = []

        for (const category of Object.keys(data) as Array<keyof SignalDataSet>) {
          const entries = data[category]
          if (!entries) continue
          for (const [id, value] of Object.entries(entries)) {
            const keyName = `${category}-${id}`
            if (value === null || value === undefined) {
              ops.push(prisma.wa_auth_state.deleteMany({ where: { phoneId, keyName } }))
            } else {
              const payload = encodePayload(value)
              ops.push(
                prisma.wa_auth_state.upsert({
                  where: { phoneId_keyName: { phoneId, keyName } },
                  create: { phoneId, keyName, payload },
                  update: { payload },
                }),
              )
            }
          }
        }

        if (ops.length > 0) {
          await prisma.$transaction(ops)
        }
      },
    },
  }

  return {
    state,
    saveCreds: async () => {
      await writeKey('creds', creds)
    },
    clearState: async () => {
      await prisma.wa_auth_state.deleteMany({ where: { phoneId } }).catch(() => {})
    },
  }
}

export async function clearPostgresAuthState(phoneId: string): Promise<void> {
  await prisma.wa_auth_state.deleteMany({ where: { phoneId } }).catch(() => {})
}
