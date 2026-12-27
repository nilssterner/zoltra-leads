'use client'
import { useEffect, useRef, useState } from 'react'
import { LeadContact, LeadStatus, LEAD_STATUSES } from '@/lib/db/types'
import { createStatusSaver, SaveState } from '@/lib/pipelineStatus'
import { deleteSavedLead } from '@/lib/leads/leadDeletion'
import ConfirmDeleteDialog from '@/components/ConfirmDeleteDialog'
import SavedLeadDetails from './SavedLeadDetails'
import { SCB_ADVERTISING_BLOCK_NOTICE, SCB_ATTRIBUTION } from '@/lib/leads/sources'
import { filterPipeline, followUpState, FOLLOW_UP_FILTERS, FOLLOW_UP_SORTS, localToday, type FollowUpFilter, type FollowUpSort } from '@/lib/pipelineFilters'
import { SCB_PURGED_NAME, SCB_PURGED_TEXT } from '@/lib/leads/scbPurgedText'

const SAVED_VISIBLE_MS = 2000

async function putStatus(id: string, status: LeadStatus): Promise<LeadContact | null> {
  const res = await fetch(`/api/leads/${id}/status`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status }),
  }).catch(() => null)
  if (!res?.ok) return null
  return (await res.json().catch(() => null))?.lead ?? null
}

interface PipelineViewProps {
  /** Anropas när ett lead har tagits bort, så att Hitta leads kan visa det som ej sparat */
  onRemoved?: (lead: LeadContact) => void
  /** Öppnar mejlvyn med det sparade leadets uppgifter ifyllda */
  onCreateEmail?: (lead: LeadContact) => void
}

/** Har leadet sparade anteckningar (inte bara blanksteg)? */
export function hasNotes(lead: Pick<LeadContact, 'notes'>): boolean {
  return Boolean(lead.notes && lead.notes.trim())
}

export default function PipelineView({ onRemoved, onCreateEmail }: PipelineViewProps = {}) {
  const [leads, setLeads] = useState<LeadContact[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  // Sparstatus per lead: Sparar… / Ändring sparad (döljs efter 2 s) / Kunde inte spara ändringen
  const [saveState, setSaveState] = useState<Record<string, SaveState>>({})
  const hideTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>())
  // Lead som väntar på bekräftelse i borttagningsdialogen, pågående borttagning och fel från senaste försöket
  const [pendingRemove, setPendingRemove] = useState<LeadContact | null>(null)
  const [removing, setRemoving] = useState(false)
  const [removeError, setRemoveError] = useState<string | null>(null)
  // Sparat lead som visas i detaljvyn (stängs automatiskt om leadet tas bort)
  const [openId, setOpenId] = useState<string | null>(null)
  // När detaljvyn stängs flyttas fokus tillbaka till knappen som öppnade den (tangentbord och skärmläsare)
  const returnFocusTo = useRef<string | null>(null)
  const openDetails = (id: string) => { returnFocusTo.current = id; setOpenId(id) }
  useEffect(() => {
    if (openId !== null || !returnFocusTo.current) return
    const id = returnFocusTo.current
    returnFocusTo.current = null
    // Tabellen (dator) och korten (mobil) har var sin knapp: fokusera den som syns
    const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>(`[data-details-for="${CSS.escape(id)}"]`))
    ;(buttons.find(b => b.offsetParent !== null) ?? buttons[0])?.focus()
  }, [openId])
  // Filter och sortering i listan (påverkar inte vad som sparas)
  const [statusFilter, setStatusFilter] = useState<LeadStatus | 'alla'>('alla')
  const [followUpFilter, setFollowUpFilter] = useState<FollowUpFilter>('alla')
  const [sort, setSort] = useState<FollowUpSort>('standard')
  const saver = useRef(createStatusSaver<LeadStatus, LeadContact>(putStatus, {
    onState: (id, state) => {
      clearTimeout(hideTimers.current.get(id))
      setSaveState(prev => ({ ...prev, [id]: state }))
      if (state === 'saved') {
        hideTimers.current.set(id, setTimeout(() => setSaveState(prev => ({ ...prev, [id]: prev[id] === 'saved' ? null : prev[id] })), SAVED_VISIBLE_MS))
      }
    },
    onRestore: (id, status) => setLeads(prev => prev.map(l => l.id === id ? { ...l, status } : l)),
    onSaved: (id, lead) => setLeads(prev => prev.map(l => l.id === id ? { ...l, updated_at: lead.updated_at } : l)),
  })).current

  useEffect(() => {
    const timers = hideTimers.current
    return () => timers.forEach(clearTimeout)
  }, [])

  useEffect(() => {
    fetch('/api/leads')
      .then(r => r.json())
      .then(d => {
        if (d.error) { setError(d.error); return }
        // Leads vars registeruppgifter från SCB har rensats visas med ett neutralt namn (status och anteckningar finns kvar)
        const loaded: LeadContact[] = (d.leads ?? []).map((l: LeadContact) => l.scb_purged_at ? { ...l, name: SCB_PURGED_NAME } : l)
        loaded.forEach(l => saver.init(l.id, l.status))
        setLeads(loaded)
      })
      .catch(() => setError('Kunde inte ladda pipeline'))
      .finally(() => setLoading(false))
  }, [])

  // Sparas automatiskt; det senaste valet vinner även vid snabba ändringar
  const updateStatus = (id: string, status: LeadStatus) => {
    setLeads(prev => prev.map(l => l.id === id ? { ...l, status } : l))
    void saver.change(id, status)
  }

  // Ta bort-knappen öppnar bara bekräftelsedialogen; DELETE skickas först efter bekräftelse.
  // Statistiken bygger på sparade leads på servern och hämtas på nytt när fliken Statistik öppnas.
  const confirmRemove = async () => {
    if (!pendingRemove || removing) return
    const removed = pendingRemove
    const id = removed.id
    setRemoving(true)
    setRemoveError(null)
    const failure = await deleteSavedLead(id)
    setRemoving(false)
    if (failure) { setRemoveError(failure); return }
    setLeads(prev => prev.filter(l => l.id !== id))
    setPendingRemove(null)
    onRemoved?.(removed)
  }

  if (loading) return <p className="text-sm text-slate-500 py-4">Laddar pipeline…</p>
  if (error) return <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{error}</p>

  if (!leads.length) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-12 text-center text-slate-500">
        <p className="text-sm">Inga sparade leads ännu. Spara leads från sökresultaten med knappen Spara lead.</p>
      </div>
    )
  }

  const statusColor: Record<LeadStatus, string> = {
    ny: 'bg-slate-100 text-slate-600',
    kontaktad: 'bg-blue-100 text-blue-700',
    svarat: 'bg-amber-100 text-amber-700',
    möte_bokat: 'bg-green-100 text-green-700',
    avböjt: 'bg-red-100 text-red-700',
  }

  // Statusväljaren med sparstatus – samma i listan och i detaljvyn
  const statusControl = (lead: LeadContact) => (
    <div className="flex items-center gap-2">
      <select
        value={lead.status}
        aria-label={`Status för ${lead.name}`}
        onChange={e => updateStatus(lead.id, e.target.value as LeadStatus)}
        className={`text-xs font-medium px-2 py-1 rounded-full border-0 cursor-pointer focus:outline-none focus:ring-2 focus:ring-blue-500 ${statusColor[lead.status]}`}
      >
        {LEAD_STATUSES.map(s => (
          <option key={s.value} value={s.value}>{s.label}</option>
        ))}
      </select>
      {saveState[lead.id] === 'saving' && <span className="text-xs text-slate-500 whitespace-nowrap">Sparar…</span>}
      {saveState[lead.id] === 'saved' && (
        <span role="status" className="inline-flex items-center gap-1 text-xs font-medium text-green-600 whitespace-nowrap">
          <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3} aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
          </svg>
          Ändring sparad
        </span>
      )}
      {saveState[lead.id] === 'error' && <span role="alert" className="text-xs text-red-600 whitespace-nowrap">Kunde inte spara ändringen</span>}
    </div>
  )

  const openLead = leads.find(l => l.id === openId)
  const removeDialog = pendingRemove && (
    <ConfirmDeleteDialog idPrefix="delete-lead" title="Ta bort leadet?" confirmLabel="Ta bort" busyLabel="Tar bort…"
      message={<><span className="font-medium">{pendingRemove.name}</span> tas bort från din pipeline och statistik. Det går inte att ångra.</>}
      busy={removing} error={removeError} onConfirm={() => void confirmRemove()}
      onCancel={() => { setPendingRemove(null); setRemoveError(null) }} />
  )

  if (openLead) {
    return (
      <>
        <SavedLeadDetails lead={openLead} statusControl={statusControl(openLead)} onClose={() => setOpenId(null)}
          onRemove={() => { setRemoveError(null); setPendingRemove(openLead) }}
          onCreateEmail={onCreateEmail && (() => onCreateEmail(openLead))}
          onSaved={saved => setLeads(prev => prev.map(l => l.id === saved.id ? { ...l, notes: saved.notes, next_follow_up: saved.next_follow_up, updated_at: saved.updated_at } : l))} />
        {removeDialog}
      </>
    )
  }

  const today = localToday()
  const followUp = (lead: LeadContact) => !lead.next_follow_up ? <span className="text-slate-500">–</span>
    : followUpState(lead.next_follow_up, today) === 'forsenade'
      ? <span className="font-medium text-red-700">{lead.next_follow_up} <span className="rounded bg-red-50 px-1.5 py-0.5 text-[10px]">Försenad</span></span>
      : <span className="text-slate-700">{lead.next_follow_up}</span>
  const notesBadge = (lead: LeadContact) => hasNotes(lead) && (
    <span className="ml-2 inline-flex items-center rounded bg-amber-50 px-1.5 py-0.5 align-middle text-[10px] font-medium text-amber-800"
      title="Leadet har anteckningar">Anteckning</span>
  )
  const emailText = (lead: LeadContact) => lead.scb_purged_at ? SCB_PURGED_TEXT : lead.email
    || (lead.suppressed?.includes('email') ? <span className="italic">E-postadressen visas inte efter en invändning</span> : 'Ingen e-post hittad')
  const actions = (lead: LeadContact) => (
    <>
      <button type="button" onClick={() => openDetails(lead.id)} data-details-for={lead.id}
        aria-label={`Detaljer och anteckningar för ${lead.name}`}
        className="inline-flex min-h-[44px] items-center rounded-lg border border-slate-300 px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">
        Detaljer / anteckningar
      </button>
      <button type="button" onClick={() => { setRemoveError(null); setPendingRemove(lead) }} aria-label={`Ta bort ${lead.name}`}
        className="inline-flex min-h-[44px] items-center rounded-lg border border-red-200 px-2.5 text-xs font-medium text-red-700 hover:bg-red-50 whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-red-500">
        Ta bort
      </button>
    </>
  )
  const visible = filterPipeline(leads, { status: statusFilter, followUp: followUpFilter, sort }, today)
  const selectClass = 'rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500'

  return (
    <>
    <div className="mb-3 flex flex-wrap items-end gap-3">
      <div>
        <label htmlFor="pipeline-status-filter" className="block text-xs font-medium text-slate-500 mb-1">Status</label>
        <select id="pipeline-status-filter" value={statusFilter} onChange={e => setStatusFilter(e.target.value as LeadStatus | 'alla')} className={selectClass}>
          <option value="alla">Alla</option>
          {LEAD_STATUSES.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
        </select>
      </div>
      <div>
        <label htmlFor="pipeline-follow-up-filter" className="block text-xs font-medium text-slate-500 mb-1">Uppföljning</label>
        <select id="pipeline-follow-up-filter" value={followUpFilter} onChange={e => setFollowUpFilter(e.target.value as FollowUpFilter)} className={selectClass}>
          {FOLLOW_UP_FILTERS.map(f => <option key={f.value} value={f.value}>{f.label}</option>)}
        </select>
      </div>
      <div>
        <label htmlFor="pipeline-sort" className="block text-xs font-medium text-slate-500 mb-1">Sortering</label>
        <select id="pipeline-sort" value={sort} onChange={e => setSort(e.target.value as FollowUpSort)} className={selectClass}>
          {FOLLOW_UP_SORTS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      </div>
      <p className="text-xs text-slate-500 pb-1.5" role="status">{visible.length} av {leads.length} leads</p>
    </div>
    {/* Mobil (<640 px): ett kort per lead, ingen horisontell skrollning */}
    <ul className="sm:hidden space-y-3" aria-label="Sparade leads">
      {!visible.length && <li className="rounded-xl border border-slate-200 bg-white px-4 py-6 text-center text-sm text-slate-500">Inga leads matchar filtren.</li>}
      {visible.map(lead => (
        <li key={lead.id} className="rounded-xl border border-slate-200 bg-white p-4">
          <h4 className="min-w-0 break-words text-sm font-medium text-slate-900">
            <button type="button" onClick={() => openDetails(lead.id)} aria-label={`Visa detaljer för ${lead.name}`}
              className="text-left hover:text-blue-600 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded">
              {lead.name}
            </button>
            {notesBadge(lead)}
          </h4>
          <div className="mt-1 min-w-0 break-words text-xs text-slate-500 space-y-0.5">
            <p>{emailText(lead)}</p>
            {(lead.address || lead.phone || lead.company) && <p>{[lead.address, lead.phone].filter(Boolean).join(' · ') || lead.company}</p>}
            {lead.suppressed?.includes('phone') && <p className="italic">Telefonnumret visas inte efter en invändning</p>}
            {lead.website && <a href={lead.website} target="_blank" rel="noreferrer" className="inline-block text-blue-600 hover:underline">Hemsida ↗</a>}
          </div>
          <dl className="mt-3 grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-2 text-xs">
            <dt className="text-slate-500">Status</dt><dd className="min-w-0">{statusControl(lead)}</dd>
            <dt className="text-slate-500">Uppföljning</dt><dd>{followUp(lead)}</dd>
            <dt className="text-slate-500">Uppdaterad</dt><dd className="text-slate-500">{new Date(lead.updated_at).toLocaleDateString('sv-SE')}</dd>
          </dl>
          <div className="mt-3 flex flex-wrap gap-2">{actions(lead)}</div>
        </li>
      ))}
    </ul>
    <div className="hidden sm:block overflow-x-auto rounded-xl border border-slate-200 bg-white">
      <table className="min-w-full text-sm">
        <thead className="bg-slate-50 border-b border-slate-100">
          <tr>
            <th className="px-4 py-3 text-left text-xs font-semibold text-slate-500 uppercase tracking-wider">Lead</th>
            <th className="px-4 py-3 text-left text-xs font-semibold text-slate-500 uppercase tracking-wider">Kontaktuppgifter</th>
            <th className="px-4 py-3 text-left text-xs font-semibold text-slate-500 uppercase tracking-wider">Status</th>
            <th className="px-4 py-3 text-left text-xs font-semibold text-slate-500 uppercase tracking-wider">Nästa uppföljning</th>
            <th className="px-4 py-3 text-left text-xs font-semibold text-slate-500 uppercase tracking-wider">Uppdaterad</th>
            <th className="px-4 py-3"><span className="sr-only">Åtgärder</span></th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {!visible.length && (
            <tr><td colSpan={6} className="px-4 py-8 text-center text-sm text-slate-500">Inga leads matchar filtren.</td></tr>
          )}
          {visible.map(lead => (
            <tr key={lead.id} className="hover:bg-slate-50">
              <td className="px-4 py-3">
                <button type="button" onClick={() => openDetails(lead.id)} aria-label={`Visa detaljer för ${lead.name}`}
                  className="text-left font-medium text-slate-900 hover:text-blue-600 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded">
                  {lead.name}
                </button>
                {notesBadge(lead)}
                <p className="text-xs text-slate-500">{emailText(lead)}</p>
              </td>
              <td className="px-4 py-3 text-xs text-slate-500">
                {[lead.address, lead.phone].filter(Boolean).join(' · ') || lead.company || '—'}
                {lead.suppressed?.includes('phone') && <span className="block italic">Telefonnumret visas inte efter en invändning</span>}
                {lead.website && (
                  <a href={lead.website} target="_blank" rel="noreferrer" className="block text-blue-600 hover:underline">Hemsida ↗</a>
                )}
              </td>
              <td className="px-4 py-3">
                {statusControl(lead)}
              </td>
              <td className="px-4 py-3 text-xs whitespace-nowrap">
                {followUp(lead)}
              </td>
              <td className="px-4 py-3 text-xs text-slate-500">
                {new Date(lead.updated_at).toLocaleDateString('sv-SE')}
              </td>
              <td className="px-4 py-3 text-right">
                <div className="flex flex-wrap justify-end gap-2">{actions(lead)}</div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    {leads.some(l => l.source === 'scb') && (
      <p className="mt-2 text-xs text-slate-500">{SCB_ATTRIBUTION} {SCB_ADVERTISING_BLOCK_NOTICE}</p>
    )}
    {removeDialog}
    </>
  )
}
