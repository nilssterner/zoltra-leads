'use client'
import { useEffect, useRef, useState } from 'react'
import { LeadContact } from '@/lib/db/types'
import { EMAIL_TEXT, PHONE_TEXT, SCB_CHECK_TEXT, SourceTag, SUPPRESSED_TEXT } from '@/components/LeadCard'
import { SCB_ADVERTISING_BLOCK_NOTICE, SCB_ATTRIBUTION } from '@/lib/leads/sources'
import { SCB_PURGED_TEXT } from '@/lib/leads/scbPurgedText'
import { EMAIL_BLOCKED_NOTICE, savedEmailBlocked } from '@/lib/leads/emailBlock'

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

const fieldClass = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-sm hover:border-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500'

/** Anteckningar och nästa uppföljning: sparas med knappen Spara (PATCH /api/leads/[id]). */
function FollowUpForm({ lead, onSaved }: { lead: LeadContact; onSaved?: (lead: LeadContact) => void }) {
  const [notes, setNotes] = useState(lead.notes ?? '')
  const [followUp, setFollowUp] = useState(lead.next_follow_up ?? '')
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const edit = <T,>(set: (value: T) => void) => (value: T) => { set(value); if (state !== 'saving') setState('idle') }

  const save = async () => {
    setState('saving')
    const res = await fetch(`/api/leads/${encodeURIComponent(lead.id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ notes, nextFollowUp: followUp || null }),
    }).catch(() => null)
    const saved = res?.ok ? (await res.json().catch(() => null))?.lead as LeadContact | undefined : undefined
    if (!saved) { setState('error'); return }
    setState('saved')
    onSaved?.(saved)
  }

  return (
    <div className="mt-5 space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-4">
      <div>
        <label htmlFor="saved-lead-notes" className="block text-sm font-medium text-slate-800 mb-1.5">Anteckningar</label>
        <textarea id="saved-lead-notes" rows={4} maxLength={2000} value={notes} onChange={e => edit(setNotes)(e.target.value)}
          className={`${fieldClass} resize-y`} placeholder="T.ex. vad ni pratade om och vad som är nästa steg" />
      </div>
      <div>
        <label htmlFor="saved-lead-follow-up" className="block text-sm font-medium text-slate-800 mb-1.5">Nästa uppföljning</label>
        <div className="flex flex-wrap items-center gap-2">
          <input id="saved-lead-follow-up" type="date" value={followUp} onChange={e => edit(setFollowUp)(e.target.value)} className={`${fieldClass} w-auto`} />
          {followUp && (
            <button type="button" onClick={() => edit(setFollowUp)('')} className="text-xs font-medium text-blue-600 hover:underline">Rensa datum</button>
          )}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={() => void save()} disabled={state === 'saving'}
          className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-60">
          {state === 'saving' ? 'Sparar…' : 'Spara'}
        </button>
        {state === 'saved' && <span role="status" className="text-xs font-medium text-green-600">Anteckningar och datum sparade</span>}
        {state === 'error' && <span role="alert" className="text-xs text-red-600">Kunde inte spara. Försök igen.</span>}
      </div>
    </div>
  )
}

interface SavedLeadDetailsProps {
  lead: LeadContact
  /** Statusväljaren från pipelinen (samma sparlogik som i listan) */
  statusControl: React.ReactNode
  onClose: () => void
  onRemove: () => void
  onCreateEmail?: () => void
  /** Anteckningar eller uppföljningsdatum har sparats */
  onSaved?: (lead: LeadContact) => void
}

export default function SavedLeadDetails({ lead, statusControl, onClose, onRemove, onCreateEmail, onSaved }: SavedLeadDetailsProps) {
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => { heading.current?.focus() }, [lead.id])
  const source = lead.source ? SOURCE_TEXT[lead.source] : undefined
  const meta = lead.contact_meta ?? {}
  const reason = (kind: 'phone' | 'email') => {
    const status = meta[kind]?.status
    if (lead.suppressed?.includes(kind) || status === 'suppressed') return SUPPRESSED_TEXT[kind]
    if (lead.scb_check?.hidden.includes(kind)) return SCB_CHECK_TEXT[lead.scb_check.reason]
    if (status === 'missing' || status === 'blocked') return (kind === 'phone' ? PHONE_TEXT : EMAIL_TEXT)[status]
    return undefined
  }
  const savedBefore = !lead.industry && !lead.size_class && !lead.contact_meta

  return (
    <section aria-labelledby="saved-lead-name" className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6">
      <button type="button" onClick={onClose}
        className="mb-4 inline-flex min-h-[44px] items-center rounded-md text-xs font-medium text-blue-600 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">
        ← Tillbaka till Pipeline
      </button>
      <h3 id="saved-lead-name" ref={heading} tabIndex={-1} className="text-lg font-semibold text-slate-900 focus:outline-none">
        {lead.name || 'Namn saknas'}
      </h3>
      {lead.scb_purged_at && <p className="mt-1 text-sm text-slate-600">{SCB_PURGED_TEXT}</p>}
      {lead.source === 'scb'
        ? <p className="mt-0.5 text-xs text-slate-500">{SCB_ATTRIBUTION} {SCB_ADVERTISING_BLOCK_NOTICE}</p>
        : source && <p className="mt-0.5 text-xs text-slate-500">Källa: {source}</p>}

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

      <FollowUpForm key={lead.id} lead={lead} onSaved={onSaved} />

      <div className="mt-5 flex flex-wrap gap-2">
        {onCreateEmail && savedEmailBlocked(lead) && <p className="w-full text-sm text-slate-600" role="note">{EMAIL_BLOCKED_NOTICE}</p>}
        {onCreateEmail && !savedEmailBlocked(lead) && (
          <button type="button" onClick={onCreateEmail}
            className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">
            Skapa mejl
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
