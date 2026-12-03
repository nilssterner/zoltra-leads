import type { Metadata } from 'next'
import { headers } from 'next/headers'
import { notFound } from 'next/navigation'
import { auth } from '@/lib/auth'
import { isBillingAdmin } from '@/lib/billing/admin'
import ReviewAdmin from '@/components/ReviewAdmin'

// Administration av granskningsärenden. Finns bara för inloggade administratörer (ZOLTRA_ADMIN_USER_IDS); alla andra
// får 404. Alla ändringar går via /api/admin/billing-reviews (lösenord, eget ursprung, auditlogg).
export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Granskning | Zoltra Leads', robots: { index: false, follow: false } }

export default async function GranskningPage() {
  const session = await auth.api.getSession({ headers: headers() }).catch(() => null)
  if (!session?.user.emailVerified || !isBillingAdmin(session.user.id)) notFound()
  return <ReviewAdmin />
}
