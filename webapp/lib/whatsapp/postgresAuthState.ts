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

const KEY_BATCH_CHUNK = 300

/**
 * Checks whether PostgreSQL holds a completed multi-device pairing (`creds.me` + `creds.account`)
 * for `phoneId`. Used by serverless cold Lambdas to decide whether a phone session can be
 * rehydrated on demand without waiting for a QR scan.
 */
export async function hasPairedPostgresCreds(phoneId: string): Promise<boolean> {
  const row = await prisma.wa_auth_state
    .findUnique({
      where: { phoneId_keyName: { phoneId, keyName: 'creds' } },
      select: { payload: true },
    })
    .catch(() => null)
  if (!row?.payload) return false
  const parsed = decodePayload<Partial<AuthenticationCreds>>(row.payload)
  return Boolean(parsed?.me?.id && parsed?.account)
}

/**
 * PostgreSQL-backed Baileys Multi-Device AuthenticationState.
 *
 * Engineered for Neon Serverless PostgreSQL + Vercel Lambdas:
 * 1. Batches `keys.set()` (`INITIAL_PREKEY_COUNT = 812` on QR login) into chunked
 *    `deleteMany` + `createMany` queries instead of 812 individual `upsert` statements
 *    that stall or exhaust serverless connection pools.
 * 2. Serializes all writes through a per-session promise queue (`flushPendingSaves()`)
 *    so `515 restartRequired` post-QR reconnects never read stale credentials.
 * 3. Cleans up orphaned half-paired `creds.me` state (when `creds.account` is absent)
 *    so interrupted phone-number pairing attempts never block future QR generation.
 */
export async function loadPostgresAuthState(phoneId: string): Promise<{
  state: AuthenticationState
  saveCreds: () => Promise<void>
  flushPendingSaves: () => Promise<void>
  clearState: () => Promise<void>
}> {
  const existingCredsRow = await prisma.wa_auth_state
    .findUnique({
      where: { phoneId_keyName: { phoneId, keyName: 'creds' } },
    })
    .catch(() => null)

  const decodedCreds = existingCredsRow
    ? decodePayload<AuthenticationCreds>(existingCredsRow.payload)
    : null

  if (decodedCreds && decodedCreds.me && !decodedCreds.account) {
    decodedCreds.me = undefined
    decodedCreds.pairingCode = undefined
  }

  const creds: AuthenticationCreds = decodedCreds ?? initAuthCreds()

  let writeChain: Promise<void> = Promise.resolve()
  const enqueueWrite = (fn: () => Promise<void>): Promise<void> => {
    const next = writeChain.then(fn, fn).catch(() => {})
    writeChain = next
    return next
  }

  const writeSingleKey = async (keyName: string, data: unknown) => {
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

        for (let offset = 0; offset < ids.length; offset += KEY_BATCH_CHUNK) {
          const sliceIds = ids.slice(offset, offset + KEY_BATCH_CHUNK)
          const keyNames = sliceIds.map((id) => `${type}-${id}`)
          const rows = await prisma.wa_auth_state
            .findMany({
              where: { phoneId, keyName: { in: keyNames } },
            })
            .catch(() => [])

          const byName = new Map(rows.map((r) => [r.keyName, r.payload]))
          for (const id of sliceIds) {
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
        }
        return result
      },
      set: async (data: SignalDataSet) => {
        const rowsToWrite: Array<{ phoneId: string; keyName: string; payload: string }> = []
        const touchedKeys: string[] = []

        for (const category of Object.keys(data) as Array<keyof SignalDataSet>) {
          const entries = data[category]
          if (!entries) continue
          for (const [id, value] of Object.entries(entries)) {
            const keyName = `${category}-${id}`
            touchedKeys.push(keyName)
            if (value !== null && value !== undefined) {
              rowsToWrite.push({
                phoneId,
                keyName,
                payload: encodePayload(value),
              })
            }
          }
        }

        if (touchedKeys.length === 0) return

        await enqueueWrite(async () => {
          if (touchedKeys.length === 1 && rowsToWrite.length === 1) {
            const single = rowsToWrite[0]
            await prisma.wa_auth_state.upsert({
              where: { phoneId_keyName: { phoneId, keyName: single.keyName } },
              create: single,
              update: { payload: single.payload },
            })
            return
          }

          for (let offset = 0; offset < touchedKeys.length; offset += KEY_BATCH_CHUNK) {
            const keySlice = touchedKeys.slice(offset, offset + KEY_BATCH_CHUNK)
            const keySet = new Set(keySlice)
            const writeSlice = rowsToWrite.filter((r) => keySet.has(r.keyName))

            await prisma.wa_auth_state
              .deleteMany({
                where: { phoneId, keyName: { in: keySlice } },
              })
              .catch(() => {})

            if (writeSlice.length > 0) {
              await prisma.wa_auth_state
                .createMany({
                  data: writeSlice,
                  skipDuplicates: true,
                })
                .catch(async () => {
                  for (const item of writeSlice) {
                    await prisma.wa_auth_state
                      .upsert({
                        where: { phoneId_keyName: { phoneId, keyName: item.keyName } },
                        create: item,
                        update: { payload: item.payload },
                      })
                      .catch(() => {})
                  }
                })
            }
          }
        })
      },
    },
  }

  return {
    state,
    saveCreds: async () => {
      await enqueueWrite(async () => {
        await writeSingleKey('creds', creds)
      })
    },
    flushPendingSaves: async () => {
      await writeChain
    },
    clearState: async () => {
      await enqueueWrite(async () => {
        await prisma.wa_auth_state.deleteMany({ where: { phoneId } }).catch(() => {})
      })
    },
  }
}

export async function clearPostgresAuthState(phoneId: string): Promise<void> {
  await prisma.wa_auth_state.deleteMany({ where: { phoneId } }).catch(() => {})
}
