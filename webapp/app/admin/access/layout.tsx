import { redirect } from 'next/navigation'
import { auth } from '@/lib/auth'
import { isSuperAdminEmail } from '@/lib/accessControl'
import AppShell from '@/components/AppShell'

/**
 * Owner-only. Staff admins (ADMIN_EMAILS) do NOT see this — only SUPER_ADMIN_EMAIL.
 * To anyone else it looks like a page that doesn't exist for them.
 */
export default async function AdminAccessLayout({ children }: { children: React.ReactNode }) {
  const session = await auth()
  if (!session) redirect('/login')

  if (!isSuperAdminEmail(session.user?.email)) {
    return (
      <AppShell>
        <div className="max-w-md mx-auto mt-24 px-4 text-center">
          <h1 className="text-xl font-bold text-gray-900 dark:text-white">Not found</h1>
          <p className="text-sm text-gray-500 dark:text-gray-400 mt-2">
            This page isn&apos;t available for your account.
          </p>
        </div>
      </AppShell>
    )
  }

  return <AppShell>{children}</AppShell>
}
