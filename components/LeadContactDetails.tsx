import { LeadResult } from '@/lib/types'
import { EMAIL_TEXT, PHONE_TEXT, SourceTag, SUPPRESSED_TEXT } from '@/components/LeadCard'

// Skrivskyddad sammanställning av det valda leadets uppgifter i mejlvyn. Samma uppgifter och märkning som i
// leadkortet – inga egna anrop. Saknade uppgifter skrivs ut som "Saknas", med orsak när den är känd.

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[6.5rem_1fr] gap-2">
      <dt className="text-slate-500">{label}</dt>
      <dd className="min-w-0 break-words text-slate-900">{children}</dd>
    </div>
  )
}

function Missing({ reason }: { reason?: string }) {
  return <span className="italic text-slate-500">Saknas{reason && ` – ${reason.charAt(0).toLowerCase()}${reason.slice(1)}`}</span>
}

export default function LeadContactDetails({ lead }: { lead: LeadResult }) {
  const scb = lead.sourceId === 'scb'
  const pending = scb && lead.contactStatus === 'pending'
  const phoneReason = lead.phoneStatus === 'suppressed' ? SUPPRESSED_TEXT.phone
    : lead.phoneStatus === 'missing' || lead.phoneStatus === 'blocked' || lead.phoneStatus === 'unverified' ? PHONE_TEXT[lead.phoneStatus] : undefined
  const emailReason = lead.emailStatus === 'suppressed' ? SUPPRESSED_TEXT.email
    : lead.emailStatus === 'missing' || lead.emailStatus === 'blocked' || lead.emailStatus === 'unverified' ? EMAIL_TEXT[lead.emailStatus] : undefined

  return (
    <section aria-labelledby="lead-contact-details" className="rounded-lg border border-slate-200 bg-slate-50 p-3">
      <h3 id="lead-contact-details" className="text-xs font-semibold text-slate-500 uppercase tracking-wider mb-2">Kontaktuppgifter</h3>
      <dl className="space-y-1.5 text-xs">
        <Row label="Företagsnamn">{lead.name || <Missing />}</Row>
        <Row label="E-postadress">
          {lead.email
            ? <span>{lead.email} {scb && <SourceTag source={lead.emailSource} status={lead.emailStatus} scope={lead.emailScope} />}</span>
            : pending ? <span className="italic text-slate-500">Hämtas…</span> : <Missing reason={emailReason} />}
        </Row>
        <Row label="Telefonnummer">
          {lead.phone
            ? <span>{lead.phone} {scb && <SourceTag source={lead.phoneSource} status={lead.phoneStatus} scope={lead.phoneScope} />}</span>
            : pending ? <span className="italic text-slate-500">Hämtas…</span> : <Missing reason={phoneReason} />}
        </Row>
        <Row label="Webbplats">
          {lead.website
            ? <span><a href={lead.website} target="_blank" rel="noreferrer" className="text-blue-600 hover:underline">{lead.website}</a> {scb && <SourceTag source={lead.websiteSource} status={lead.websiteStatus} />}</span>
            : pending ? <span className="italic text-slate-500">Hämtas…</span> : <Missing />}
        </Row>
        <Row label="Adress">{lead.address || <Missing />}</Row>
        <Row label="Bransch">
          {lead.industry
            ? <span>{lead.industry} {scb && <SourceTag source="scb" />}</span>
            : <Missing />}
        </Row>
      </dl>
    </section>
  )
}
