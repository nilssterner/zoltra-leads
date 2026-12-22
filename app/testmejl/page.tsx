import { notFound } from 'next/navigation'
import { isLocalDevelopment } from '@/lib/mockMode'
import TestmejlInbox from './TestmejlInbox'

// Lokal testinkorg (bara `next dev` på den egna datorn). I alla byggen – Production och Preview – svarar sidan 404,
// liksom API:t /api/dev/mejl.
export const dynamic = 'force-dynamic'

export default function TestmejlPage() {
  if (!isLocalDevelopment()) notFound()
  return <TestmejlInbox />
}
