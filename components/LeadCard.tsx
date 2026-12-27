import { LeadResult } from '@/lib/types'
import { isMissingCompanyName, MISSING_COMPANY_NAME } from '@/lib/leads/companyName'
import { emailRole } from '@/lib/leads/emailRole'
import { blockNotice, resultEmailBlock } from '@/lib/leads/emailBlock'

interface LeadCardProps {
  lead: LeadResult
  /** Utelämnas i förhandsvisningen på startsidan – då visas inga knappar */
  onSelect?: (lead: LeadResult) => void
  onSave?: (lead: LeadResult) => void
  saved?: boolean
  /** SCB: nytt kontaktuppslag för ett lead vars uppgifter misslyckades eller inte hämtades (ett anrop per klick) */
  onRetryContact?: (lead: LeadResult) => void
}

// Märkning: kontaktuppgifter = "Registrerad hos SCB" eller "Från företagets webbplats", AI:ns relevansmotivering = "AI-bedömning", beräknade värden märks,
// och saknade uppgifter skrivs ut som saknade i stället för att utelämnas.
export const PHONE_TEXT = { missing: 'Telefon saknas i registret', blocked: 'Telefon spärrad för marknadsföring', unverified: 'Telefon visas inte: SCB:s spärrstatus är inte kontrollerad nyligen' }
export const EMAIL_TEXT = { missing: 'E-post saknas i registret', blocked: 'E-post spärrad för marknadsföring', unverified: 'E-post visas inte: SCB:s spärrstatus är inte kontrollerad nyligen' }
/** Sparade SCB-leads: varför kontaktuppgifterna döljs (lib/leads/scbChecks.ts) */
export const SCB_CHECK_TEXT = {
  unverified: 'Visas inte: SCB:s spärrstatus är inte kontrollerad de senaste 14 dagarna',
  advertising: 'Visas inte: företaget har frånsagt sig reklam hos SCB',
  channel: 'Visas inte: spärrad för marknadsföring hos SCB',
}
// Spärrad i Zoltra efter en invändning mot direktmarknadsföring (lib/leads/suppression.ts). Värdet visas aldrig.
export const SUPPRESSED_TEXT = { phone: 'Telefonnumret visas inte efter en invändning', email: 'E-postadressen visas inte efter en invändning' }
// Var uppgiften kommer ifrån – inte att den är kontrollerad (t.ex. att e-post faktiskt levereras)
const SOURCE_TEXT = { scb: 'Registrerad hos SCB', website: 'Från företagets webbplats' }
// Orsakskoder från kontaktuppslaget när ingen webbplats visas
const WEBSITE_TEXT: Record<string, string> = {
  no_company_email: 'Ingen webbplats att pröva (namnet är för allmänt)',
  no_domain: 'Ingen webbplats hittad',
  not_reachable: 'Webbplatsen svarade inte',
  not_confirmed: 'Webbplats hittad men inte bekräftad som företagets',
  email_blocked: 'Ingen webbplats (e-post spärrad)',
}
export function SourceTag({ source, status, scope }: { source?: 'scb' | 'website'; status?: string; scope?: 'workplace' | 'company' }) {
  if (!source) return null
  return (
    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500">
      {SOURCE_TEXT[source]}
      {scope === 'company' && <span> · gäller företaget</span>}
      {status === 'unconfirmed' && <span className="text-amber-700"> · obekräftad</span>}
    </span>
  )
}

export default function LeadCard({ lead, onSelect, onSave, saved = false, onRetryContact }: LeadCardProps) {
  const scb = lead.sourceId === 'scb'
  // SCB-resultat har ingen relevansbedömning (äldre sparade sökningar kan ha flaggan satt)
  const bestMatch = lead.isBestMatch && !scb
  return (
    <div className={`rounded-xl border p-4 shadow-card transition-colors ${bestMatch ? 'border-blue-200 bg-blue-50/70' : 'border-slate-200 bg-white hover:border-slate-300'}`}>
      <div className="flex items-start justify-between gap-3 mb-2">
        <div className="min-w-0">
          {bestMatch && (
            <span className="inline-block mb-1.5 rounded-full bg-slate-900 px-2.5 py-0.5 text-xs font-semibold text-white">
              Bästa matchningen
            </span>
          )}
          {isMissingCompanyName(lead.name)
            ? <p className="text-sm font-semibold italic text-slate-500 truncate">{MISSING_COMPANY_NAME}</p>
            : <p className="text-sm font-semibold text-slate-900 truncate">{lead.name}</p>}
          {scb && lead.nameSource === 'legal' && (
            <span className="inline-block mt-0.5 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500"
              title="Arbetsställets benämning i SCB:s register saknas eller är bara orten">Juridiskt företagsnamn</span>
          )}
          <p className="text-xs text-slate-500 mt-0.5">{lead.address}</p>
          {scb && (lead.industry || lead.sizeClass) && (
            <p className="text-xs text-slate-600 mt-1">
              {[lead.industry, lead.sizeClass && `${lead.sizeClass} på arbetsstället`].filter(Boolean).join(' · ')}
              <span className="ml-1.5 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500">Källa: SCB</span>
            </p>
          )}
          {scb && lead.workplaceCount != null && lead.workplaceCount > 1 && (
            <p className="text-xs text-slate-500 mt-0.5" title={lead.orgNr ? `Organisationsnummer ${lead.orgNr}` : undefined}>
              {lead.workplaceCount} arbetsställen för samma företag i sökområdet
            </p>
          )}
        </div>
        {lead.rating ? (
          <span className="text-xs font-medium text-slate-600 whitespace-nowrap flex-shrink-0">Betyg {lead.rating.toLocaleString('sv-SE')}</span>
        ) : null}
      </div>
      {lead.matchReason && (
        <p className="text-xs text-blue-700 mb-3 leading-relaxed"><span className="font-medium">AI-bedömning:</span> {lead.matchReason}</p>
      )}
      <div className={`flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500 ${onSave && onSelect ? 'mb-3' : ''}`}>
        {lead.distanceKm != null && <span title="Beräknat fågelvägen från staden">≈ {lead.distanceKm.toLocaleString('sv-SE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} km bort (beräknat)</span>}
        {scb && lead.contactStatus === 'pending' && <span className="italic">Hämtar kontaktuppgifter…</span>}
        {scb && lead.contactStatus === 'unavailable' && <span className="italic">Kontaktuppgifter lämnas inte ut för detta arbetsställe</span>}
        {scb && lead.contactStatus === 'not_loaded' && <span className="italic">Kontaktuppgifterna hämtades inte vid sökningen</span>}
        {scb && lead.contactStatus === 'forbidden' && <span className="italic">Kontaktuppgifterna kan inte längre hämtas för den här sökningen – behörigheten gäller i 24 timmar. Gör en ny sökning för att hämta dem.</span>}
        {scb && lead.contactStatus === 'failed' && <span className="italic">Kontaktuppgifterna kunde inte hämtas just nu – försök igen senare</span>}
        {scb && onRetryContact && (lead.contactStatus === 'failed' || lead.contactStatus === 'not_loaded') && (
          <button type="button" onClick={() => onRetryContact(lead)} aria-label={`Hämta kontaktuppgifter för ${lead.name}`}
            className="font-medium text-blue-600 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded">
            {lead.contactStatus === 'failed' ? 'Försök igen' : 'Hämta kontaktuppgifter'}
          </button>
        )}
        {lead.phone && <span>{lead.phone} {scb && <SourceTag source={lead.phoneSource} status={lead.phoneStatus} scope={lead.phoneScope} />}</span>}
        {scb && lead.contactStatus === 'loaded' && !lead.phone && (lead.phoneStatus === 'missing' || lead.phoneStatus === 'blocked' || lead.phoneStatus === 'unverified') && <span className="italic">{PHONE_TEXT[lead.phoneStatus]}</span>}
        {!lead.phone && lead.phoneStatus === 'suppressed' && <span className="italic">{SUPPRESSED_TEXT.phone}</span>}
        {lead.email && (
          <span className="inline-flex items-center gap-1">
            <a href={`mailto:${lead.email}`} className="text-blue-600 hover:underline truncate max-w-[180px]">{lead.email}</a>
            {scb && <SourceTag source={lead.emailSource} status={lead.emailStatus} scope={lead.emailScope} />}
            {scb && emailRole(lead.email) === 'function' && <span className="text-[10px] text-slate-500">Kan vara en faktura- eller funktionsadress</span>}
          </span>
        )}
        {scb && lead.contactStatus === 'loaded' && !lead.email && (lead.emailStatus === 'missing' || lead.emailStatus === 'blocked' || lead.emailStatus === 'unverified') && <span className="italic">{EMAIL_TEXT[lead.emailStatus]}</span>}
        {!lead.email && lead.emailStatus === 'suppressed' && <span className="italic">{SUPPRESSED_TEXT.email}</span>}
        {scb && lead.contactStatus === 'loaded' && !lead.website && <span className="italic">{(lead.websiteReason && WEBSITE_TEXT[lead.websiteReason]) || 'Ingen bekräftad webbplats'}</span>}
        {lead.website && (
          <span className="inline-flex items-center gap-1">
            <a href={lead.website} target="_blank" rel="noreferrer" className="text-blue-600 hover:underline">Öppna hemsida ↗</a>
            {scb && <SourceTag source={lead.websiteSource} status={lead.websiteStatus} />}
          </span>
        )}
        {lead.googleMapsUrl && (
          <a href={lead.googleMapsUrl} target="_blank" rel="noreferrer" className="text-blue-600 hover:underline">
            Google Maps ↗
          </a>
        )}
      </div>
      {onSave && onSelect && (
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => onSave(lead)}
          disabled={saved}
          title="Sparar leadet i din pipeline. Kostar inga krediter."
          className="flex-shrink-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition hover:border-slate-400 hover:bg-slate-50 disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
        >
          {saved ? 'Sparad' : 'Spara lead'}
        </button>
        {resultEmailBlock(lead) && <p className="w-full text-xs text-slate-600" role="note">{blockNotice(resultEmailBlock(lead))}</p>}
        <button
          type="button"
          onClick={() => onSelect(lead)}
          disabled={resultEmailBlock(lead) !== null}
          className="w-full rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white shadow-card transition hover:bg-slate-800 active:bg-slate-950 disabled:cursor-not-allowed disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-1"
        >
          Skapa mejl till detta företag
        </button>
      </div>
      )}
    </div>
  )
}
