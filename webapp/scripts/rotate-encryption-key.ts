/**
 * Rotates AES-256-GCM encrypted credentials across User and EmailAccount rows.
 *
 * Dry run (default — verifies decryption and counts rows without mutating DB):
 *   OLD_ENCRYPTION_KEY="<old>" ENCRYPTION_KEY="<new>" npx tsx scripts/rotate-encryption-key.ts
 *
 * Apply rotation in transaction:
 *   OLD_ENCRYPTION_KEY="<old>" ENCRYPTION_KEY="<new>" npx tsx scripts/rotate-encryption-key.ts --apply
 */

import { createCipheriv, createDecipheriv, randomBytes } from 'crypto'
import { PrismaClient } from '@prisma/client'

function deriveKey(raw: string): Buffer {
  if (!raw) throw new Error('Key cannot be empty')
  return Buffer.from(raw.padEnd(32, '0').slice(0, 32), 'utf8')
}

function decryptWithKey(value: string, key: Buffer): string {
  const parts = value.split(':')
  if (parts.length !== 3) return value // legacy plaintext value
  const [ivHex, authTagHex, encryptedHex] = parts
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'))
  decipher.setAuthTag(Buffer.from(authTagHex, 'hex'))
  return Buffer.concat([
    decipher.update(Buffer.from(encryptedHex, 'hex')),
    decipher.final(),
  ]).toString('utf8')
}

function encryptWithKey(plaintext: string, key: Buffer): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  const authTag = cipher.getAuthTag()
  return `${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`
}

async function main() {
  const apply = process.argv.includes('--apply')
  const oldRaw = process.env.OLD_ENCRYPTION_KEY ?? ''
  const newRaw = process.env.ENCRYPTION_KEY ?? ''

  if (!oldRaw || !newRaw) {
    console.error('Usage: OLD_ENCRYPTION_KEY=... ENCRYPTION_KEY=... npx tsx scripts/rotate-encryption-key.ts [--apply]')
    process.exit(1)
  }
  if (oldRaw === newRaw) {
    console.error('OLD_ENCRYPTION_KEY and ENCRYPTION_KEY are identical; nothing to rotate.')
    process.exit(1)
  }

  const oldKey = deriveKey(oldRaw)
  const newKey = deriveKey(newRaw)
  const prisma = new PrismaClient()

  try {
    const users = await prisma.user.findMany({
      select: {
        id: true,
        aiKeyAnthropic: true,
        aiKeyOpenai: true,
        aiKeyGemini: true,
        apolloApiKey: true,
        hunterApiKey: true,
        linkedInClientId: true,
        linkedInClientSecret: true,
        waApiKey: true,
        waWebhookSecret: true,
      },
    })

    const emailAccounts = await prisma.emailAccount.findMany({
      select: {
        id: true,
        smtpPass: true,
        awsAccessKeyId: true,
        awsSecretAccessKey: true,
        sendgridApiKey: true,
      },
    })

    let rotatedFields = 0

    const userUpdates: Array<{ id: string; data: Record<string, string> }> = []
    const userSecretFields = [
      'aiKeyAnthropic',
      'aiKeyOpenai',
      'aiKeyGemini',
      'apolloApiKey',
      'hunterApiKey',
      'linkedInClientId',
      'linkedInClientSecret',
      'waApiKey',
      'waWebhookSecret',
    ] as const

    for (const u of users) {
      const data: Record<string, string> = {}
      for (const f of userSecretFields) {
        const val = u[f]
        if (val) {
          const plain = decryptWithKey(val, oldKey)
          data[f] = encryptWithKey(plain, newKey)
          rotatedFields++
        }
      }
      if (Object.keys(data).length > 0) {
        userUpdates.push({ id: u.id, data })
      }
    }

    const emailUpdates: Array<{ id: string; data: Record<string, string> }> = []
    const emailSecretFields = [
      'smtpPass',
      'awsAccessKeyId',
      'awsSecretAccessKey',
      'sendgridApiKey',
    ] as const

    for (const e of emailAccounts) {
      const data: Record<string, string> = {}
      for (const f of emailSecretFields) {
        const val = e[f]
        if (val) {
          const plain = decryptWithKey(val, oldKey)
          data[f] = encryptWithKey(plain, newKey)
          rotatedFields++
        }
      }
      if (Object.keys(data).length > 0) {
        emailUpdates.push({ id: e.id, data })
      }
    }

    console.log(
      `[${apply ? 'APPLY' : 'DRY-RUN'}] Verified ${userUpdates.length} User row(s), ${emailUpdates.length} EmailAccount row(s), ${rotatedFields} encrypted field(s).`,
    )

    if (apply) {
      await prisma.$transaction([
        ...userUpdates.map((u) => prisma.user.update({ where: { id: u.id }, data: u.data })),
        ...emailUpdates.map((e) =>
          prisma.emailAccount.update({ where: { id: e.id }, data: e.data }),
        ),
      ])
      console.log('Encryption key rotation committed successfully.')
    } else {
      console.log('Dry-run complete. Re-run with --apply to commit changes.')
    }
  } finally {
    await prisma.$disconnect()
  }
}

main().catch((err) => {
  console.error('Key rotation failed:', err)
  process.exit(1)
})
