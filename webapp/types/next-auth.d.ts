import NextAuth, { DefaultSession } from 'next-auth'

declare module 'next-auth' {
  interface Session {
    user: {
      id: string
      plan?: string
      isAdmin?: boolean
      isSuperAdmin?: boolean
      loginAt?: number
      isNewUser?: boolean
    } & DefaultSession['user']
  }

  interface User {
    plan?: string
    isNewUser?: boolean
  }
}

declare module 'next-auth/jwt' {
  interface JWT {
    id?: string
    plan?: string
    loginAt?: number
    isNewUser?: boolean
  }
}
