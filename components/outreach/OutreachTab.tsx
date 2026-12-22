'use client'
import { useState } from 'react'
import { UserQuota } from '@/lib/quota'
import { PLANS } from '@/lib/plans'
import { GenerateResponse } from '@/lib/types'
import { EmailDraft } from '@/components/ResultCards'
import type { LeadContact } from '@/lib/db/types'
import MailConnector from './MailConnector'
import SendPanel from './SendPanel'
import SequenceBuilder from './SequenceBuilder'
import OutboxView from './OutboxView'
import PipelineView from './PipelineView'
import StatsView from './StatsView'
import { MAIL_INTEGRATIONS_ENABLED } from '@/lib/featureFlags'

interface OutreachTabProps {
  quota: UserQuota
  result: GenerateResponse | null
  prospectName: string
  prospectEmail: string
  /** Det förslag användaren valt (och ev. redigerat) i mejlgeneratorn */
  draft?: EmailDraft | null
  /** Ett sparat lead har tagits bort i pipelinen */
  onLeadRemoved?: (lead: LeadContact) => void
  /** Skapa AI-mejl från ett sparat lead i pipelinen */
  onCreateEmail?: (lead: LeadContact) => void
}

type SubTab = 'skicka' | 'sekvenser' | 'logg' | 'pipeline' | 'statistik'

function LockedFeature({ planNeeded, feature }: { planNeeded: string; feature: string }) {
  return (
    <div className="relative">
      <div className="absolute inset-0 bg-white/80 backdrop-blur-sm rounded-xl z-10 flex flex-col items-center justify-center gap-3 p-6 text-center">
        <div className="w-10 h-10 rounded-full bg-slate-100 flex items-center justify-center">
          <svg className="w-5 h-5 text-slate-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
          </svg>
        </div>
        <p className="text-sm font-semibold text-slate-900">{feature} kräver {planNeeded}</p>
        <a href="#pris" className="text-xs text-blue-600 font-medium hover:underline">Uppgradera din plan →</a>
      </div>
      <div className="opacity-30 pointer-events-none rounded-xl border border-slate-200 p-6 bg-slate-50 h-40" />
    </div>
  )
}

export default function OutreachTab({ quota, result, prospectName, prospectEmail, draft, onLeadRemoved, onCreateEmail }: OutreachTabProps) {
  const [subTab, setSubTab] = useState<SubTab>('skicka')
  const plan = PLANS[quota.planId]

  // Planer utan utskick, och alltid medan e-postintegrationerna är avstängda (lib/features.ts): bara sparade leads
  // och statistik – inga Gmail/Outlook-kopplingar, utskick, sekvenser eller utskickslogg
  if (!plan.canSendEmail || !MAIL_INTEGRATIONS_ENABLED) {
    const activeTab = subTab === 'statistik' ? 'statistik' : 'pipeline'
    return (
      <div className="space-y-4">
        <div className="flex gap-1 bg-slate-100 p-1 rounded-xl">
          {([{ id: 'pipeline', label: 'Sparade leads' }, { id: 'statistik', label: 'Statistik' }] as { id: SubTab; label: string }[]).map(t => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`flex-1 text-xs font-semibold py-1.5 rounded-lg transition-colors ${
                activeTab === t.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {activeTab === 'pipeline' ? <PipelineView onRemoved={onLeadRemoved} onCreateEmail={onCreateEmail} /> : <StatsView />}
      </div>
    )
  }

  const subTabs: { id: SubTab; label: string }[] = [
    { id: 'skicka', label: 'Skicka' },
    { id: 'sekvenser', label: 'Sekvenser' },
    { id: 'logg', label: 'Utskickslogg' },
    ...(plan.canViewPipeline ? [{ id: 'pipeline' as SubTab, label: 'Pipeline' }] : []),
    ...(plan.canViewStats ? [{ id: 'statistik' as SubTab, label: 'Statistik' }] : []),
  ]

  return (
    <div className="space-y-4">
      <MailConnector />

      <div className="flex gap-1 bg-slate-100 p-1 rounded-xl">
        {subTabs.map(t => (
          <button
            key={t.id}
            type="button"
            onClick={() => setSubTab(t.id)}
            className={`flex-1 text-xs font-semibold py-1.5 rounded-lg transition-colors ${
              subTab === t.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {subTab === 'skicka' && (
        <SendPanel result={result} prospectName={prospectName} prospectEmail={prospectEmail} draft={draft} />
      )}
      {subTab === 'sekvenser' && (
        plan.canAutoFollowUp
          ? <SequenceBuilder
              initialName={result ? `Outreach ${new Date().toLocaleDateString('sv-SE')}` : undefined}
              initialSteps={result ? [
                {
                  delay_days: 0,
                  subject: draft?.subject ?? result.subjectLines[0] ?? '',
                  body: draft?.body ?? result.emails[0]?.body ?? '',
                },
                {
                  delay_days: 3,
                  subject: `Re: ${draft?.subject ?? result.subjectLines[0] ?? ''}`,
                  body: result.followUpEmail ?? '',
                },
              ] : undefined}
            />
          : <LockedFeature planNeeded="Premium" feature="Uppföljningssekvenser" />
      )}
      {subTab === 'logg' && <OutboxView />}
      {subTab === 'pipeline' && <PipelineView onRemoved={onLeadRemoved} onCreateEmail={onCreateEmail} />}
      {subTab === 'statistik' && <StatsView />}
    </div>
  )
}
