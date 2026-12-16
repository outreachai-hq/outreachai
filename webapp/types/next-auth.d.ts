import NextAuth, { DefaultSession } from 'next-auth'

declare module 'next-auth' {
  interface Session {
    user: {
      id: string
      plan?: string
      isAdmin?: boolean
      isSuperAdmin?: boolean
      loginAt?: number
    } & DefaultSession['user']
  }

  interface User {
    plan?: string
  }
}

declare module 'next-auth/jwt' {
  interface JWT {
    id?: string
    plan?: string
    loginAt?: number
  }
}
