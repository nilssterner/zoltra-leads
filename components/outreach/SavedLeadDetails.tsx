'use client'
import { useEffect, useRef } from 'react'
import { LeadContact } from '@/lib/db/types'
import { EMAIL_TEXT, PHONE_TEXT, SourceTag, SUPPRESSED_TEXT } from '@/components/LeadCard'

// Detaljvy för ett sparat lead i pipelinen. Visar bara det som sparats med leadet (lead_contacts) – inga nya anrop.
// Bransch, storlek och kontaktuppgifternas källa och säkerhet sparas för SCB-leads (lib/db/lead-details-schema.sql).
// Äldre sparade leads kan sakna fält; allt som saknas skrivs ut som "Saknas", med orsak när den är känd.

const SOURCE_TEXT: Record<string, string> = { scb: 'SCB:s företagsregister', google_places: 'Google Places' }

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-[9rem_1fr] gap-0.5 sm:gap-3 py-2">
      <dt className="text-xs font-medium text-slate-500">{label}</dt>
      <dd className="min-w-0 break-words text-sm text-slate-900">{children}</dd>
    </div>
  )
}

const Missing = ({ reason }: { reason?: string }) => (
  <span className="italic text-slate-500">Saknas{reason && ` – ${reason.charAt(0).toLowerCase()}${reason.slice(1)}`}</span>
)

interface SavedLeadDetailsProps {
  lead: LeadContact
  /** Statusväljaren från pipelinen (samma sparlogik som i listan) */
  statusControl: React.ReactNode
  onClose: () => void
  onRemove: () => void
  onCreateEmail?: () => void
}

export default function SavedLeadDetails({ lead, statusControl, onClose, onRemove, onCreateEmail }: SavedLeadDetailsProps) {
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => { heading.current?.focus() }, [lead.id])
  const source = lead.source ? SOURCE_TEXT[lead.source] : undefined
  const meta = lead.contact_meta ?? {}
  const reason = (kind: 'phone' | 'email') => {
    const status = meta[kind]?.status
    if (lead.suppressed?.includes(kind) || status === 'suppressed') return SUPPRESSED_TEXT[kind]
    if (status === 'missing' || status === 'blocked') return (kind === 'phone' ? PHONE_TEXT : EMAIL_TEXT)[status]
    return undefined
  }
  const savedBefore = !lead.industry && !lead.size_class && !lead.contact_meta

  return (
    <section aria-labelledby="saved-lead-name" className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6">
      <button type="button" onClick={onClose} className="mb-4 text-xs font-medium text-blue-600 hover:underline">
        ← Tillbaka till Pipeline
      </button>
      <h3 id="saved-lead-name" ref={heading} tabIndex={-1} className="text-lg font-semibold text-slate-900 focus:outline-none">
        {lead.name || 'Namn saknas'}
      </h3>
      {source && <p className="mt-0.5 text-xs text-slate-500">Källa: {source}</p>}

      <dl className="mt-4 divide-y divide-slate-100">
        <Row label="Företagsnamn">{lead.name || <Missing />}</Row>
        <Row label="Adress">{lead.address || <Missing />}</Row>
        <Row label="Bransch">{lead.industry ? <span>{lead.industry} <SourceTag source="scb" /></span> : <Missing />}</Row>
        <Row label="Antal anställda">{lead.size_class ? <span>{lead.size_class} på arbetsstället <SourceTag source="scb" /></span> : <Missing />}</Row>
        <Row label="E-postadress">
          {lead.email
            ? <span>{lead.email} <SourceTag source={meta.email?.source} status={meta.email?.status} scope={meta.email?.scope} /></span>
            : <Missing reason={reason('email')} />}
        </Row>
        <Row label="Telefonnummer">
          {lead.phone
            ? <span>{lead.phone} <SourceTag source={meta.phone?.source} status={meta.phone?.status} scope={meta.phone?.scope} /></span>
            : <Missing reason={reason('phone')} />}
        </Row>
        <Row label="Webbplats">
          {lead.website
            ? <span><a href={lead.website} target="_blank" rel="noreferrer" className="text-blue-600 hover:underline">{lead.website}</a> <SourceTag source={meta.website?.source} status={meta.website?.status} /></span>
            : <Missing />}
        </Row>
        <Row label="Status">{statusControl}</Row>
        <Row label="Sparad">{lead.created_at ? new Date(lead.created_at).toLocaleDateString('sv-SE') : <Missing />}</Row>
      </dl>
      {savedBefore && <p className="mt-2 text-xs text-slate-500">Bransch, storlek och kontaktuppgifternas källa sparades inte med det här leadet. Spara det igen från en ny sökning för att se dem.</p>}

      <div className="mt-5 flex flex-wrap gap-2">
        {onCreateEmail && (
          <button type="button" onClick={onCreateEmail}
            className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">
            Skapa AI-mejl
          </button>
        )}
        <button type="button" onClick={onClose}
          className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">
          Stäng
        </button>
        <button type="button" onClick={onRemove} aria-label={`Ta bort ${lead.name}`}
          className="ml-auto rounded-lg border border-red-200 px-4 py-2 text-sm font-medium text-red-700 hover:bg-red-50">
          Ta bort
        </button>
      </div>
    </section>
  )
}
