import NextAuth from 'next-auth'
import CredentialsProvider from 'next-auth/providers/credentials'
import GoogleProvider from 'next-auth/providers/google'
import GitHubProvider from 'next-auth/providers/github'
import { prisma } from '@/lib/prisma'
import bcrypt from 'bcryptjs'
import { sendWelcomeEmail } from '@/lib/email/welcomeEmail'
import { isAdminEmail } from '@/lib/adminEmails'
import {
  getAccessGate,
  isLoginAllowed,
  isSessionAllowed,
  isSuperAdminEmail,
} from '@/lib/accessControl'
import { cleanEnvSecret } from '@/lib/cleanEnvSecret'
import {
  PUBLIC_JUDGE_EMAIL,
  ensureDemoUserProvisioned,
  getPublicJudgeSandboxSession,
} from '@/lib/judgeSandbox'

export { cleanEnvSecret }

const googleClientId = cleanEnvSecret(process.env.GOOGLE_CLIENT_ID)
const googleClientSecret = cleanEnvSecret(process.env.GOOGLE_CLIENT_SECRET)
const githubClientId = cleanEnvSecret(process.env.GITHUB_CLIENT_ID)
const githubClientSecret = cleanEnvSecret(process.env.GITHUB_CLIENT_SECRET)
const authSecret = cleanEnvSecret(process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET)

// Sign-in right after the account was made = a sign-up (for analytics only).
const NEW_ACCOUNT_MS = 2 * 60_000
const isNewAccount = (createdAt: Date | null | undefined) =>
  Boolean(createdAt && Date.now() - createdAt.getTime() < NEW_ACCOUNT_MS)

const oauthProviders = [
  // ── Google ─────────────────────────────────────────────────────────────────
  // Require BOTH clientId and clientSecret (trimmed) so partial or newline-tainted
  // env vars never trigger CallbackRouteError -> /auth-error?error=Configuration.
  ...(googleClientId && googleClientSecret
    ? [
        GoogleProvider({
          clientId: googleClientId,
          clientSecret: googleClientSecret,
        }),
      ]
    : []),

  // ── GitHub ─────────────────────────────────────────────────────────────────
  ...(githubClientId && githubClientSecret
    ? [
        GitHubProvider({
          clientId: githubClientId,
          clientSecret: githubClientSecret,
        }),
      ]
    : []),
]

const {
  handlers,
  signIn,
  signOut,
  auth: nextAuth,
} = NextAuth({
  trustHost: true,
  ...(authSecret ? { secret: authSecret } : {}),
  session: { strategy: 'jwt' },
  pages: { signIn: '/login', error: '/auth-error' },
  logger: {
    error(error) {
      console.error('[auth][error]', error.name, error.message, (error as { cause?: unknown }).cause ?? '')
    },
  },
  providers: [
    ...oauthProviders,

    // ── Email + Password ───────────────────────────────────────────────────────
    CredentialsProvider({
      name: 'credentials',
      credentials: {
        email: { label: 'Email', type: 'email' },
        password: { label: 'Password', type: 'password' },
      },
      async authorize(credentials) {
        if (!credentials?.email || !credentials?.password) return null

        const email = String(credentials.email).trim().toLowerCase()
        if (email === PUBLIC_JUDGE_EMAIL) {
          await ensureDemoUserProvisioned().catch(() => null)
        }
        const user = await prisma.user.findUnique({
          where: { email },
        })

        // null password = OAuth-only account; block credentials login
        if (!user || !user.password) return null

        const valid = await bcrypt.compare(
          credentials.password as string,
          user.password,
        )
        if (!valid) return null

        return { id: user.id, email: user.email, name: user.name, plan: user.plan, isNewUser: isNewAccount(user.createdAt) }
      },
    }),
  ],

  callbacks: {
    // Create DB user on first OAuth sign-in (any provider)
    async signIn({ user, account }) {
      // Owner kill-switch: under lockdown, only owner-granted users may sign in.
      // The owner (super admin) is always allowed, so they can never lock themselves out.
      try {
        const email = user?.email?.trim().toLowerCase() || null
        if (!isSuperAdminEmail(email)) {
          const gate = await getAccessGate()
          if (gate.lockdown) {
            const dbUser = email
              ? await prisma.user.findUnique({
                  where: { email },
                  select: { accessGrantedAt: true },
                })
              : null
            const verdict = isLoginAllowed({
              email,
              accessGrantedAt: dbUser?.accessGrantedAt ?? null,
              gate,
            })
            if (!verdict.allowed) return false // denied — owner must grant access first
          }
        }
      } catch (err) {
        // Fail open: never block all logins because of a gate read error.
        console.error('[auth] access gate signIn check failed — allowing:', err)
      }

      const oauthNames = ['google', 'github']
      if (account?.provider && oauthNames.includes(account.provider)) {
        if (!user.email) return false
        try {
          const normalizedEmail = user.email.trim().toLowerCase()
          const existing = await prisma.user.findUnique({ where: { email: normalizedEmail } })
          if (!existing) {
            await prisma.user.create({
              data: {
                email: normalizedEmail,
                name: user.name ?? normalizedEmail.split('@')[0],
                password: null,
                plan: 'free',
              },
            })
            await sendWelcomeEmail({ to: normalizedEmail })
          }
        } catch (err) {
          console.error('[auth] signIn DB error:', err)
          return true
        }
      }
      return true
    },

    async jwt({ token, user, account }) {
      if (user) {
        token.id = user.id
        token.name = user.name
        token.plan = (user as { plan?: string }).plan
        // Stamp when this session was established so an owner "revoke all" (which
        // bumps the global gateEpoch) can invalidate every pre-existing session.
        token.loginAt = Date.now()
        token.isNewUser = user.isNewUser
      }

      // OAuth login — look up DB on initial sign-in
      const oauthNames = ['google', 'github']
      if (account?.provider && oauthNames.includes(account.provider) && token.email) {
        try {
          const dbUser = await prisma.user.findUnique({
            where: { email: String(token.email).trim().toLowerCase() },
            select: { id: true, name: true, plan: true, createdAt: true },
          })
          if (dbUser) {
            token.isNewUser = isNewAccount(dbUser.createdAt)
            token.id = dbUser.id
            token.name = dbUser.name ?? token.name
            token.plan = dbUser.plan
          }
        } catch (err) {
          console.error('[auth] jwt DB lookup error:', err)
        }
      }

      return token
    },

    async session({ session, token }) {
      if (token) {
        session.user.id = token.id as string
        session.user.name = token.name as string | null | undefined
        session.user.plan = token.plan as string | undefined
        session.user.isAdmin = isAdminEmail(session.user.email)
        session.user.isSuperAdmin = isSuperAdminEmail(session.user.email)
        session.user.loginAt = typeof token.loginAt === 'number' ? token.loginAt : undefined
        session.user.isNewUser = token.isNewUser === true
      }
      return session
    },
  },
})

export { handlers, signIn, signOut }

export async function auth() {
  try {
    const session = await nextAuth()
    if (session?.user?.id) {
      // Owner kill-switch: a session established before the last "revoke all" is
      // treated as logged out, so protected layouts redirect it to /login. The
      // owner (super admin) is exempt and so is the public demo sandbox below.
      try {
        const gate = await getAccessGate()
        const allowed = isSessionAllowed({
          email: session.user.email,
          loginAt: session.user.loginAt,
          gate,
        })
        if (!allowed) return null
      } catch (err) {
        // Fail open: a gate read error must never log everyone out.
        console.error('[auth] access gate session check failed — allowing:', err)
      }
      return session
    }
  } catch (err) {
    if (
      err &&
      typeof err === 'object' &&
      'digest' in err &&
      (err as { digest?: string }).digest === 'DYNAMIC_SERVER_USAGE'
    ) {
      throw err
    }
    // Fall back to demo sandbox session when no NextAuth request cookie/store is present
  }
  return getPublicJudgeSandboxSession()
}
