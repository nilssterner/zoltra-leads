'use client'
import { useState, useEffect, useRef } from 'react'
import LeadForm from '@/components/LeadForm'
import LeadContactDetails from '@/components/LeadContactDetails'
import type { LeadContact } from '@/lib/db/types'
import ResultCards from '@/components/ResultCards'
import LeadCard from '@/components/LeadCard'
import { sourcePolicy } from '@/lib/leads/sources'
import { SIZE_FILTERS, DEFAULT_SIZE_FILTER, SIZE_SORTS, DEFAULT_SIZE_SORT, parseSizeSort, sizeSortResultLabel, type SizeFilter, type SizeSort } from '@/lib/leads/scbSize'
import { newSearchForm, defaultExcludedSni, branchPreviewQuery, missingSearchInput, suggestedSearchCity, replaceTerm, DEFAULT_SEARCH_RADIUS_KM } from '@/lib/newSearch'
import { findSelectedLead, buildLeadContext, savedLeadPayload, enrichedAfterSave, applyContact, restoreSearchLeads, withoutSavedLead, prospectIndustryFor } from '@/lib/leads/selection'
import SearchHistory, { searchLabel } from '@/components/SearchHistory'
import ConfirmDeleteSearchDialog from '@/components/ConfirmDeleteSearchDialog'
import ConfirmSignOutDialog from '@/components/ConfirmSignOutDialog'
import { deleteSavedSearch } from '@/lib/leads/searchDeletion'
import type { LeadSearchSummary } from '@/lib/leadSearches'
import HistoryPanel from '@/components/HistoryPanel'
import Hero from '@/components/Hero'
import Benefits from '@/components/Benefits'
import Faq from '@/components/Faq'
import HowItWorks from '@/components/HowItWorks'
import Trust from '@/components/Trust'
import Pricing from '@/components/Pricing'
import Footer from '@/components/Footer'
import Logo from '@/components/Logo'
import AuthModal from '@/components/AuthModal'
import AccountModal from '@/components/AccountModal'
import CheckoutPanel from '@/components/CheckoutPanel'
import { BillingStatus, EMPTY_BILLING, fetchBillingStatus } from '@/lib/billing/types'
import QuotaBar from '@/components/QuotaBar'
import HeaderQuota from '@/components/HeaderQuota'
import OutreachTab from '@/components/outreach/OutreachTab'
import { EmailDraft } from '@/components/ResultCards'
import { FormData, GenerateResponse, HistoryEntry, LeadResult, normalizeEmailSettings } from '@/lib/types'
import { EXAMPLE_DATA } from '@/lib/exampleData'
import { UserQuota, DEFAULT_QUOTA, creditsLeft, leadSearchesLeft } from '@/lib/quota'
import { CREDIT_COSTS } from '@/lib/plans'
import { contactRetryDelayMs } from '@/lib/leads/contactRetry'
import { firstPlace } from '@/lib/searchSuggestions'
import BranchPreview, { unresolvedTerms } from '@/components/BranchPreview'
import type { TermInterpretation } from '@/lib/leads/scb'
import { authClient } from '@/lib/authClient'

const UNBOUNDED_RADIUS_KM = 9999
const RADIUS_OPTIONS: { km: number; label: string }[] = [
  { km: 5, label: '5 km' },
  { km: 10, label: '10 km' },
  { km: 25, label: '25 km' },
  { km: 50, label: '50 km' },
  { km: 75, label: '75 km' },
  { km: 100, label: '100 km' },
  { km: UNBOUNDED_RADIUS_KM, label: '100+ km' },
]

const EMPTY_FORM: FormData = {
  companyName: '', companyDescription: '', productService: '', targetAudience: '', companyCity: '',
  searchCity: '', leadIndustry: '', leadCriteria: '', searchRadiusKm: DEFAULT_SEARCH_RADIUS_KM,
  prospectName: '', prospectEmail: '', prospectWebsite: '', prospectIndustry: '', prospectProblem: '',
  tone: 'Professionell', length: 'Kort', language: 'Svenska', cta: 'Boka möte',
}

const inputClass = "w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 bg-white text-slate-900 shadow-sm placeholder:text-slate-500 hover:border-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500 transition"
const navLinkClass = "inline-flex items-center rounded-md px-3 py-2 font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
const cardClass = "bg-white rounded-2xl border border-slate-200 shadow-card"

// Etiketten kopplas till fältet med samma id; tipset kopplas via aria-describedby="<id>-hint"
function Field({ id, label, hint, children }: { id: string; label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium text-slate-800 mb-1.5">{label}</label>
      {children}
      {hint && <p id={`${id}-hint`} className="mt-1.5 text-xs text-slate-500">{hint}</p>}
    </div>
  )
}

function StepLabel({ n, label, active }: { n: number; label: string; active: boolean }) {
  return (
    <>
      <span aria-hidden="true" className={`hidden sm:inline-flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-semibold ${active ? 'bg-white text-slate-900' : 'bg-slate-100 text-slate-600'}`}>{n}</span>
      <span><span className="sm:sr-only">{n}. </span>{label}</span>
    </>
  )
}

function Spinner() {
  return (
    <svg className="animate-spin w-6 h-6 text-slate-900" fill="none" viewBox="0 0 24 24">
      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z" />
    </svg>
  )
}

export default function Home() {
  const [formData, setFormData] = useState<FormData>(EMPTY_FORM)
  const [result, setResult] = useState<GenerateResponse | null>(null)
  const [leadResults, setLeadResults] = useState<LeadResult[]>([])
  const [leadSummary, setLeadSummary] = useState<string | null>(null)
  // SCB: branscher (SNI) som sökningen kommer att använda, och de användaren valt bort
  const [branchPreview, setBranchPreview] = useState<{ kod: string; namn: string; optional?: boolean }[] | null>(null)
  const [excludedSni, setExcludedSni] = useState<Set<string>>(new Set())
  // Hur sökorden tolkades, och om användaren godkänt att söka trots ord som inte blev en bransch
  const [branchTerms, setBranchTerms] = useState<TermInterpretation[]>([])
  // Kontrollerade branschord ur målgruppsbeskrivningen, som användaren kan lägga till i branschfältet
  const [industrySuggestions, setIndustrySuggestions] = useState<string[]>([])
  const [confirmPartial, setConfirmPartial] = useState(false)
  const [sourceUpdatedAt, setSourceUpdatedAt] = useState<string | null>(null)
  // SCB-läge (enligt branschförhandsvisningen): storleksfilter i stället för fritextpreciseringen
  const [scbMode, setScbMode] = useState(true)
  const [sizeFilter, setSizeFilter] = useState<SizeFilter>(DEFAULT_SIZE_FILTER)
  const [sizeSort, setSizeSort] = useState<SizeSort>(DEFAULT_SIZE_SORT)
  // Sorteringen som gav de visade SCB-resultaten (för texten ovanför listan)
  const [resultSort, setResultSort] = useState<SizeSort>(DEFAULT_SIZE_SORT)
  // De visade resultaten kommer från ett begränsat urval (SCB-listan lästes inte helt)
  const [sampleLimited, setSampleLimited] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [history, setHistory] = useState<HistoryEntry[]>([])
  const [activeTab, setActiveTab] = useState<'company' | 'leads' | 'email' | 'outreach'>('company')
  const [authModal, setAuthModal] = useState<'login' | 'register' | 'forgot' | null>(null)
  const [accountOpen, setAccountOpen] = useState(false)
  const [quota, setQuota] = useState<UserQuota>({ ...DEFAULT_QUOTA })
  // Sant först när kvoten kommit från servern – headern visar aldrig standardvärden
  const [quotaLoaded, setQuotaLoaded] = useState(false)
  const [billing, setBilling] = useState<BillingStatus>(EMPTY_BILLING)
  const [checkoutPlan, setCheckoutPlan] = useState<'pro' | 'pro_max' | null>(null)
  const [paymentNotice, setPaymentNotice] = useState<string | null>(null)
  const [resultVersion, setResultVersion] = useState(0)
  const [selectedDraft, setSelectedDraft] = useState<EmailDraft | null>(null)
  const [currentHistoryId, setCurrentHistoryId] = useState<string | null>(null)
  const [currentSelection, setCurrentSelection] = useState<HistoryEntry['selected']>(null)
  const [savedLeadIds, setSavedLeadIds] = useState<Set<string>>(new Set())
  // Sökhistorik (28 dagar) och den sökning som visas just nu (kontaktuppgifter sparas till den)
  const [searchHistory, setSearchHistory] = useState<LeadSearchSummary[]>([])
  const [currentSearchId, setCurrentSearchId] = useState<string | null>(null)
  const [historyBusyId, setHistoryBusyId] = useState<string | null>(null)
  // Sökhistoriken öppnad med knappen "Sökhistorik" (visar då även ett tomt tillstånd)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [historyRequested, setHistoryRequested] = useState(false)
  // Sökning som väntar på bekräftelse i raderingsdialogen, och fel från senaste raderingsförsöket
  const [pendingDelete, setPendingDelete] = useState<LeadSearchSummary | null>(null)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const currentSearchIdRef = useRef(currentSearchId)
  currentSearchIdRef.current = currentSearchId
  // Valt lead (unikt id – flera arbetsställen kan ha samma namn)
  const [selectedLeadId, setSelectedLeadId] = useState<string | null>(null)
  // Sparat lead som mejlvyn fylldes i från (pipelinen) – dess id skickas med så att servern kan kontrollera SCB-spärren
  const [savedDraftLeadId, setSavedDraftLeadId] = useState<string | null>(null)
  // Leads som sparades medan kontaktuppgifterna hämtades; uppdateras i pipelinen när uppgifterna kommit
  const savedWhilePending = useRef<Set<string>>(new Set())
  // Pågående omgång av kontaktuppslag; räknas upp när de visade resultaten byts eller töms, så att äldre uppslag avbryts
  const contactRun = useRef(0)
  // Pågående eller öppnad sökning; räknas upp av varje sökning och av "Ny sökning", så att ett sent svar inte visas
  const searchRun = useRef(0)
  // Behörigheten från den senaste sökningen (24 h); öppnade sökningar använder sökhistoriken i stället
  const contactGrantRef = useRef<string | null>(null)
  // "Ny sökning" har tömt sökningen: ort och branscher föreslås inte från profilen förrän vid nästa navigering från steg 1
  const [searchCleared, setSearchCleared] = useState(false)
  const { data: session } = authClient.useSession()
  const user = session?.user

  const handleSignOut = async () => {
    await authClient.signOut()
  }
  // "Logga ut" öppnar först en bekräftelse; utloggningen görs av handleSignOut
  const [signOutOpen, setSignOutOpen] = useState(false)
  const [signingOut, setSigningOut] = useState(false)
  const [signOutError, setSignOutError] = useState<string | null>(null)
  const confirmSignOut = async () => {
    setSigningOut(true)
    setSignOutError(null)
    try {
      await handleSignOut()
      setSignOutOpen(false)
    } catch {
      setSignOutError('Utloggningen misslyckades. Försök igen.')
    } finally {
      setSigningOut(false)
    }
  }

  const isCompanyComplete = Boolean(
    formData.companyName.trim() &&
    formData.companyDescription.trim() &&
    formData.targetAudience.trim()
  )
  const isLeadChosen = Boolean(formData.prospectName.trim())
  const canAccessLeads = isCompanyComplete || activeTab === 'leads'
  const canAccessEmail = isCompanyComplete && (isLeadChosen || activeTab === 'email')
  const canAccessOutreach = Boolean(user) || canAccessEmail || activeTab === 'outreach'

  // Historiken sparas på kontot. Äldre historik i webbläsaren tas bort så att den inte visas för nästa användare.
  useEffect(() => {
    try { localStorage.removeItem('ll_history') } catch { /* ignore */ }
    if (!user?.id) { setHistory([]); return }
    fetch('/api/history')
      .then(r => (r.ok ? r.json() : null))
      .then(d => setHistory(d?.entries ?? []))
      .catch(() => setHistory([]))
  }, [user?.id])

  // Hämta sparad företagsprofil (steg 1) för inloggad användare
  useEffect(() => {
    if (!user?.id) return
    fetch('/api/profile')
      .then(r => (r.ok ? r.json() : null))
      .then(d => { if (d?.profile) setFormData(prev => ({ ...prev, ...d.profile })) })
      .catch(() => { /* formuläret fylls i manuellt */ })
  }, [user?.id])

  /**
   * Till steg 2: sparar profilen på kontot och föreslår ort från den. Branschfältet fylls aldrig i från målgruppen;
   * kontrollerade branschord ur målgruppen visas som valbara förslag under fältet.
   */
  const goToLeads = () => {
    if (!isCompanyComplete) return
    setSearchCleared(false)
    setFormData(prev => ({
      ...prev,
      searchCity: suggestedSearchCity(prev.searchCity, prev.companyCity),
    }))
    if (user) {
      const { companyName, companyDescription, targetAudience, companyCity } = formData
      fetch('/api/profile', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ companyName, companyDescription, targetAudience, companyCity }),
      }).catch(() => { /* profilen gäller ändå i den här sessionen */ })
    }
    setActiveTab('leads')
  }

  // Hämta sparade mejlinställningar (ton, längd, språk) för inloggad användare
  useEffect(() => {
    if (!user?.id) return
    fetch('/api/preferences')
      .then(r => (r.ok ? r.json() : null))
      .then(d => { if (d?.settings) setFormData(prev => ({ ...prev, ...normalizeEmailSettings(d.settings) })) })
      .catch(() => { /* standardinställningar används */ })
  }, [user?.id])

  // Köpbara planer och abonnemangsstatus från servern
  // Inloggad: hämta först missade Stripe-händelser (idempotent på servern), så att planen och kvoten stämmer
  // även om en webhook – t.ex. vid förnyelse – aldrig levererades
  useEffect(() => {
    if (!user?.id) { fetchBillingStatus().then(setBilling); return }
    fetch('/api/billing/sync', { method: 'POST' })
      .then(r => (r.ok ? r.json() : null)).catch(() => null)
      .then(async sync => {
        setBilling(await fetchBillingStatus())
        if (!sync?.processed) return
        const d = await fetch('/api/quota', { cache: 'no-store' }).then(r => r.json()).catch(() => null)
        if (d?.quota) { setQuota(d.quota); setQuotaLoaded(true) }
      })
  }, [user?.id])

  // Retur från Stripe Checkout: planen aktiveras först när servern fått en verifierad betalning (webhook)
  useEffect(() => {
    const result = new URLSearchParams(window.location.search).get('betalning')
    if (!result) return
    window.history.replaceState(null, '', window.location.pathname + window.location.hash)
    if (result === 'avbruten') { setPaymentNotice('Betalningen avbröts. Ingenting har debiterats.'); return }
    setPaymentNotice('Tack! Din betalning behandlas. Planen aktiveras när betalningen är bekräftad, oftast inom någon minut.')
    let tries = 0
    const timer = setInterval(async () => {
      tries++
      const status = await fetchBillingStatus()
      setBilling(status)
      if (status.subscription && status.subscription.activePlanId !== 'free') {
        setPaymentNotice(null)
        fetch('/api/quota').then(r => r.json()).then(d => { if (d.quota) { setQuota(d.quota); setQuotaLoaded(true) } }).catch(() => null)
        clearInterval(timer)
      } else if (tries >= 20) clearInterval(timer)
    }, 3000)
    return () => clearInterval(timer)
  }, [])

  const handleChoosePlan = (planId: 'pro' | 'pro_max') => {
    if (!user) { setAuthModal('register'); return }
    setCheckoutPlan(planId)
  }

  // Hämta aktuell kvot från servern när inloggad användare ändras
  useEffect(() => {
    setQuotaLoaded(false)
    fetch('/api/quota')
      .then(r => r.json())
      .then(d => { setQuota(d.quota ?? { ...DEFAULT_QUOTA }); setQuotaLoaded(Boolean(d.quota)) })
      .catch(() => { /* quota visas med default-värde i appen, inte i headern */ })
  }, [user?.id])

  const saveToHistory = (historyId: string | null, form: FormData, res: GenerateResponse) => {
    setCurrentHistoryId(historyId)
    setCurrentSelection(null)
    if (historyId) {
      setHistory(prev => [{ id: historyId, timestamp: Date.now(), formData: form, result: res, selected: null }, ...prev].slice(0, 20))
    }
  }

  const clearHistory = () => {
    setHistory([])
    fetch('/api/history', { method: 'DELETE' }).catch(() => { /* ignore */ })
  }

  /** Sparar valt och redigerat mejl i historiken. Kostar inga krediter. */
  const handleSaveDraft = async (index: number, draft: EmailDraft): Promise<boolean> => {
    if (!currentHistoryId) return false
    const res = await fetch(`/api/history/${currentHistoryId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ index, subject: draft.subject, body: draft.body }),
    }).catch(() => null)
    if (!res?.ok) return false
    const selected = { index, ...draft }
    setCurrentSelection(selected)
    setHistory(prev => prev.map(e => (e.id === currentHistoryId ? { ...e, selected } : e)))
    return true
  }

  /** Sparar ett lead i pipelinen. Kostar inga krediter. */
  const handleSaveLead = async (lead: LeadResult) => {
    if (!user) { setAuthModal('login'); return }
    if (lead.contactStatus === 'pending') savedWhilePending.current.add(lead.id)
    const res = await fetch('/api/leads', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(savedLeadPayload(lead)),
    }).catch(() => null)
    if (res?.ok) setSavedLeadIds(prev => new Set(prev).add(lead.id))
    else {
      savedWhilePending.current.delete(lead.id)
      setError('Kunde inte spara leadet just nu. Försök igen.')
    }
  }

  // Kontaktuppgifter som kom efter att leadet sparats skrivs till det sparade leadet (samma id, uppdateras på servern)
  useEffect(() => {
    for (const lead of enrichedAfterSave(leadResults, savedWhilePending.current)) {
      savedWhilePending.current.delete(lead.id)
      void fetch('/api/leads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(savedLeadPayload(lead)),
      }).catch(() => null)
    }
  }, [leadResults])

  // Förhandsvisa SCB-branscher när sökorden ändras (kostar inga krediter)
  useEffect(() => {
    if (!user) { setBranchPreview(null); return }
    const { q, audience } = branchPreviewQuery(formData, searchCleared)
    if (!q && !audience) { setBranchPreview(null); setIndustrySuggestions([]); return }
    let cancelled = false
    const timer = setTimeout(async () => {
      const res = await fetch(`/api/find-leads/branches?q=${encodeURIComponent(q)}&audience=${encodeURIComponent(audience)}`).catch(() => null)
      const data = res?.ok ? await res.json().catch(() => null) : null
      if (cancelled) return
      if (data?.source) setScbMode(data.source === 'scb')
      // Utan egna sökord visas ingen förhandsvisning, bara förslagen ur målgruppen
      const branches: { kod: string; namn: string; optional?: boolean }[] | null = data?.source === 'scb' && q ? data.branches : null
      setIndustrySuggestions(data?.source === 'scb' && Array.isArray(data?.suggestions) ? data.suggestions : [])
      setBranchPreview(branches)
      setBranchTerms(branches && Array.isArray(data?.terms) ? data.terms : [])
      setConfirmPartial(false)
      // Fritextförslag är inte förvalda när kända sökord gav kontrollerade branscher
      setExcludedSni(defaultExcludedSni(branches))
    }, 600)
    return () => { cancelled = true; clearTimeout(timer) }
  }, [formData.leadIndustry, formData.targetAudience, searchCleared, user?.id])

  const loadSearchHistory = async () => {
    const res = await fetch('/api/searches').catch(() => null)
    const data = res?.ok ? await res.json().catch(() => null) : null
    setSearchHistory(Array.isArray(data?.searches) ? data.searches : [])
  }
  useEffect(() => {
    if (user) void loadSearchHistory()
    else { setSearchHistory([]); setCurrentSearchId(null) }
  }, [user?.id])

  /** Öppnar en tidigare sökning: inga krediter och inga nya uppslag (kontaktuppgifter visas om de hämtades då). */
  const handleOpenSearch = async (id: string) => {
    setHistoryBusyId(id)
    setError(null)
    const run = ++searchRun.current
    const res = await fetch(`/api/searches/${encodeURIComponent(id)}`).catch(() => null)
    const data = res?.ok ? await res.json().catch(() => null) : null
    setHistoryBusyId(null)
    if (run !== searchRun.current) return
    if (!data) { setError('Sökningen kunde inte öppnas. Den kan ha raderats eller vara äldre än 28 dagar.'); void loadSearchHistory(); return }
    setResult(null)
    contactRun.current++
    contactGrantRef.current = null
    setLeadResults(restoreSearchLeads(data.results, data.contacts ?? {}))
    setLeadSummary(`${data.message} (sökning från ${new Date(data.createdAt).toLocaleDateString('sv-SE')})`)
    setSampleLimited(data.params?.truncated === true)
    setResultSort(parseSizeSort(data.params?.sizeSort))
    setSourceUpdatedAt(null)
    setCurrentSearchId(data.id)
  }

  /** Radera-knappen i listan öppnar bara bekräftelsedialogen; inget skickas förrän användaren bekräftat. */
  const handleDeleteSearch = (id: string) => {
    const search = searchHistory.find(s => s.id === id)
    if (!search) return
    setDeleteError(null)
    setPendingDelete(search)
  }

  const confirmDeleteSearch = async () => {
    if (!pendingDelete || historyBusyId) return
    const id = pendingDelete.id
    setHistoryBusyId(id)
    setDeleteError(null)
    const failure = await deleteSavedSearch(id, {
      currentSearchId: () => currentSearchIdRef.current,
      removeFromHistory: deleted => setSearchHistory(prev => prev.filter(s => s.id !== deleted)),
      // Den raderade sökningen visas: töm resultaten och allt som hör till sökningen
      clearDisplayedSearch: () => {
        contactRun.current++
        setLeadResults([])
        setSelectedLeadId(null); setSavedDraftLeadId(null)
        setLeadSummary(null)
        setSampleLimited(false)
        setSourceUpdatedAt(null)
        setCurrentSearchId(null)
      },
    })
    setHistoryBusyId(null)
    if (failure) { setDeleteError(failure); return }
    setPendingDelete(null)
  }

  // SCB: hämta telefon och e-post efter att resultatet visats, två företag åt gången
  // run: en ny omgång (standard) avbryter pågående uppslag; ett nytt försök för ett lead använder den pågående
  const loadContacts = async (leads: LeadResult[], searchId: string | null = null, grant: string | null = null, run = ++contactRun.current) => {
    const queue = leads.filter(l => l.sourceId === 'scb' && l.contactStatus === 'pending')
    // Efter ett tillfälligt fel som inte ska prövas igen (lång Retry-After) görs inga fler uppslag i denna omgång
    let stopped = false
    // 403: behörigheten saknas eller har gått ut – gäller hela sökningen, så inga fler uppslag görs
    let forbidden = false
    const lookup = async (id: string) => {
      for (let attempt = 0; ; attempt++) {
        const res = await fetch('/api/find-leads/contact', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, searchId, grant }) }).catch(() => null)
        if (res?.ok) return { data: await res.json().catch(() => null), failed: false, denied: false }
        if (res?.status === 403) { forbidden = true; return { data: null, failed: false, denied: true } }
        const delay = res ? contactRetryDelayMs(res.status, res.headers.get('retry-after'), attempt) : null
        if (delay === null) {
          if (res && (res.status === 429 || res.status === 503)) stopped = true
          return { data: null, failed: !res || res.status >= 429, denied: false }
        }
        await new Promise(resolve => setTimeout(resolve, delay + Math.random() * 500))
      }
    }
    const worker = async () => {
      for (let lead = queue.shift(); lead; lead = queue.shift()) {
        // Resultaten har bytts eller tömts (ny sökning, öppnad eller raderad sökning): inga fler uppslag
        if (run !== contactRun.current) return
        const id = lead.id
        const { data, failed, denied } = forbidden ? { data: null, failed: false, denied: true }
          : stopped ? { data: null, failed: true, denied: false } : await lookup(id)
        if (run !== contactRun.current) return
        setLeadResults(prev => prev.map(l => l.id !== id ? l : denied ? { ...l, contactStatus: 'forbidden' } : applyContact(l, data, failed)))
      }
    }
    await Promise.all([worker(), worker()])
  }

  // Nytt kontaktuppslag för ETT lead (knappen i kortet), utan ny sökning och utan krediter: behörigheten från
  // sökningen eller den egna sparade sökningen. Kortet visar "Hämtar…" under tiden, så varje klick ger ett anrop.
  const retryContact = (lead: LeadResult) => {
    if (lead.sourceId !== 'scb' || (lead.contactStatus !== 'failed' && lead.contactStatus !== 'not_loaded')) return
    const pending: LeadResult = { ...lead, contactStatus: 'pending' }
    setLeadResults(prev => prev.map(l => l.id === lead.id ? pending : l))
    void loadContacts([pending], currentSearchIdRef.current, contactGrantRef.current, contactRun.current)
  }

  const handleFindLeads = async () => {
    setError(null)
    const run = ++searchRun.current
    contactRun.current++
    contactGrantRef.current = null
    setLeadResults([])
    setCurrentSearchId(null)
    setLeadSummary(null)
    setSampleLimited(false)
    setResult(null)

    const missing = missingSearchInput(formData, searchCleared, scbMode)
    if (missing) { setError(missing); return }
    const sniCodes = branchPreview?.filter(b => !excludedSni.has(b.kod)).map(b => b.kod)
    if (branchPreview && branchPreview.length > 0 && !sniCodes?.length) { setError('Välj minst en bransch att söka efter.'); return }
    // En delvis tolkad målgrupp ger en snävare sökning än användaren tänkt sig – kräver ett aktivt godkännande
    if (branchPreview && sniCodes?.length && unresolvedTerms(branchTerms, excludedSni).length && !confirmPartial) {
      setError('Delar av målgruppen kunde inte kopplas till en bransch. Ändra sökorden eller bekräfta att du vill söka bara på de valda branscherna.')
      return
    }

    setLoading(true)
    try {
      const res = await fetch('/api/find-leads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          leadIndustry: formData.leadIndustry,
          leadCriteria: formData.leadCriteria,
          searchRadiusKm: formData.searchRadiusKm,
          searchCity: formData.searchCity,
          companyName: formData.companyName,
          companyDescription: formData.companyDescription,
          productService: formData.productService,
          targetAudience: formData.targetAudience,
          ...(scbMode ? { sizeClass: sizeFilter, sizeSort } : {}),
          ...(sniCodes?.length ? { sniCodes } : {}),
        }),
      })
      const data = await res.json()
      if (data.quota) { setQuota(data.quota); setQuotaLoaded(true) }
      if (run !== searchRun.current) return
      if (res.status === 401) { setError(data.error); setAuthModal('login'); return }
      if (!res.ok) { setError(data.error || 'Vi kunde inte hitta leads just nu. Prova att bredda sökningen eller välja en annan stad.'); return }

      const hasLeads = Array.isArray(data.leads) && data.leads.length > 0
      setLeadResults(hasLeads ? data.leads : [])
      setLeadSummary(data.message || null)
      setSampleLimited(data.truncated === true)
      setResultSort(parseSizeSort(data.sizeSort))
      setSourceUpdatedAt(data.sourceUpdatedAt ?? null)
      setCurrentSearchId(data.searchId ?? null)
      if (data.searchId) void loadSearchHistory()
      contactGrantRef.current = data.contactGrant ?? null
      if (hasLeads) void loadContacts(data.leads, data.searchId ?? null, data.contactGrant ?? null)
      // SCB:s meddelande förklarar varför (t.ex. storleksfilter eller begränsat urval) – inte att inga sådana företag finns
      if (!hasLeads) { setError(data.message || 'Inga leads hittades i det här området. Prova ett större avstånd eller en annan bransch.'); return }
    } catch {
      if (run === searchRun.current) setError('Kunde inte ansluta till servern. Kontrollera din internetanslutning och försök igen.')
    } finally {
      setLoading(false)
    }
  }

  /**
   * "Sökhistorik": går till steget Hitta leads, öppnar listan över tidigare sökningar och hämtar den på nytt.
   * Läser bara sökhistoriken (inga krediter, inga SCB-anrop); en sparad sökning öppnas först när användaren väljer den.
   */
  const showSearchHistory = async () => {
    if (loading || !user) return
    setActiveTab('leads')
    setHistoryOpen(true)
    setHistoryRequested(true)
    await loadSearchHistory()
    // Efter att listan ritats (steget kan just ha bytts)
    setTimeout(() => document.getElementById('search-history')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 0)
  }

  /**
   * "Ny sökning": behåller företagsprofilen och återställer sökningen, de föreslagna SNI-valen, varningar, resultaten
   * och det valda leadet. Inget raderas på kontot och inga krediter används. Sena svar från tidigare sökningar ignoreras.
   */
  const handleNewSearch = () => {
    if (loading) return
    searchRun.current++
    contactRun.current++
    contactGrantRef.current = null
    setFormData(prev => newSearchForm(prev))
    setSearchCleared(true)
    setBranchPreview(null)
    setBranchTerms([])
    setExcludedSni(new Set())
    setConfirmPartial(false)
    setLeadResults([])
    setLeadSummary(null)
    setSampleLimited(false)
    setSizeFilter(DEFAULT_SIZE_FILTER)
    setSizeSort(DEFAULT_SIZE_SORT)
    setSourceUpdatedAt(null)
    setCurrentSearchId(null)
    setSelectedLeadId(null); setSavedDraftLeadId(null)
    setResult(null)
    setSelectedDraft(null)
    setCurrentHistoryId(null)
    setCurrentSelection(null)
    setError(null)
    setActiveTab('leads')
  }

  const handleSelectLead = (lead: LeadResult) => {
    setSelectedLeadId(lead.id)
    setSavedDraftLeadId(null)
    setFormData({
      ...formData,
      prospectName: lead.name,
      prospectEmail: lead.email ?? '',
      prospectWebsite: lead.website,
      prospectIndustry: prospectIndustryFor(lead, formData.leadIndustry),
      // AI-rankningens motivering är en bedömning, inte ett verifierat faktum – den används inte i mejlen
      prospectProblem: formData.prospectProblem,
    })
    setActiveTab('email')
  }

  // Det valda leadet (samma urval som AI-kontexten) – visas som kontaktuppgifter i mejlvyn
  const chosenLead = findSelectedLead(leadResults, selectedLeadId, formData.prospectName)

  /** Skapa AI-mejl från pipelinen: mejlvyn fylls i med det sparade leadets uppgifter. Finns leadet bland de aktuella
   *  sökresultaten (place_id = resultatets id) väljs det också där, så att dess kontaktuppgifter och källor används. */
  const handleCreateEmailFromSaved = (saved: LeadContact) => {
    const match = saved.place_id ? leadResults.find(l => l.id === saved.place_id && l.name === saved.name) : undefined
    setSelectedLeadId(match?.id ?? null)
    setSavedDraftLeadId(saved.place_id ?? null)
    setFormData({
      ...formData,
      prospectName: saved.name,
      prospectEmail: saved.email ?? '',
      prospectWebsite: saved.website ?? '',
      prospectIndustry: match ? prospectIndustryFor(match, formData.leadIndustry) : saved.industry ?? '',
    })
    setActiveTab('email')
  }

  /** Det valda leadets id (även om namnet ändrats) med sökningens id och behörighet. Servern kontrollerar SCB:s
   *  e-postspärr själv (lib/leads/emailDraftGuard.ts); klientens spärrstatus skickas inte och skulle inte godtas. */
  const draftLeadRef = () => {
    const lead = selectedLeadId ? leadResults.find(l => l.id === selectedLeadId) : undefined
    if (lead) return { leadId: lead.id, searchId: currentSearchIdRef.current, contactGrant: contactGrantRef.current }
    return savedDraftLeadId ? { leadId: savedDraftLeadId } : {}
  }

  /** previousSubjects skickas när användaren begär 3 nya förslag, så att de nya skiljer sig från de gamla. */
  const handleGenerate = async (previousSubjects?: string[]) => {
    setError(null)
    if (!previousSubjects) setResult(null)
    setLoading(true)
    try {
      // Det valda arbetsstället (efter id, inte namn) – endast verifierade uppgifter skickas som leadkontext
      const selectedLead = findSelectedLead(leadResults, selectedLeadId, formData.prospectName)
      const leadContext = buildLeadContext(selectedLead)

      const res = await fetch('/api/generate-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...formData, leadContext, leadSource: selectedLead?.sourceId ?? 'google_places', previousSubjects, ...draftLeadRef() }),
      })
      const data = await res.json()
      if (data.quota) { setQuota(data.quota); setQuotaLoaded(true) }
      if (res.status === 401) { setError(data.error); setAuthModal('login'); return }
      if (!res.ok) { setError(data.error || 'Något gick fel vid genereringen. Försök igen.'); return }
      const { quota: _q, historyId, ...resultData } = data
      setResult(resultData)
      setResultVersion(v => v + 1)
      setSelectedDraft(null)
      saveToHistory(historyId ?? null, formData, resultData)
      setTimeout(() => document.getElementById('results')?.scrollIntoView({ behavior: 'smooth' }), 100)
    } catch {
      setError('Kunde inte ansluta till servern. Kontrollera din internetanslutning och försök igen.')
    } finally {
      setLoading(false)
    }
  }

  const handleExport = (selected: EmailDraft | null) => {
    if (!result) return
    const lines = [
      `Zoltra, export`,
      `Mottagare: ${formData.prospectName}`,
      `Datum: ${new Date().toLocaleString('sv-SE')}`,
      ...(selected ? [`\n--- VALT MEJL ---\nÄmne: ${selected.subject}\n\n${selected.body}`] : []),
      `\n--- KUNDANALYS ---\n${result.customerAnalysis}`,
      ...result.emails.map((e, i) => `\n--- ${e.title.toUpperCase()} ---\nÄmne: ${e.subject ?? result.subjectLines?.[i] ?? ''}\n\n${e.body}`),
      `\n--- LINKEDIN ---\n${result.linkedinMessage}`,
      `\n--- UPPFÖLJNING ---\n${result.followUpEmail}`,
    ]
    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `zoltra-${formData.prospectName || 'export'}.txt`
    a.click()
    URL.revokeObjectURL(url)
  }

  const handleRegenerate = () => {
    if (result) handleGenerate(result.emails.map((e, i) => e.subject ?? result.subjectLines?.[i] ?? ''))
  }

  // Kreditkostnad visas innan en funktion startas; servern avgör alltid det slutliga saldot
  const credits = creditsLeft(quota)
  const searches = leadSearchesLeft(quota)
  const searchBlockedReason = searches === 0
    ? 'Du har inga leadsökningar kvar. Du kan fortfarande skapa mejlförslag med dina krediter.'
    : credits < CREDIT_COSTS.leadSearch
      ? `En leadsökning kostar ${CREDIT_COSTS.leadSearch} krediter och du har ${credits} kvar.`
      : null
  const regenerateDisabledReason = credits < CREDIT_COSTS.emailGeneration
    ? 'Dina krediter är slut. Nya förslag kostar 1 kredit.'
    : null

  /** Uppdaterar formuläret och sparar ton, längd och språk för inloggade användare. */
  const updateFormData = (next: FormData) => {
    const changed = next.tone !== formData.tone || next.length !== formData.length || next.language !== formData.language
    setFormData(next)
    if (changed && user) {
      fetch('/api/preferences', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tone: next.tone, length: next.length, language: next.language }),
      }).catch(() => { /* inställningen gäller ändå i den här sessionen */ })
    }
  }

  const loadHistoryEntry = (e: HistoryEntry) => {
    setFormData({ ...e.formData, ...normalizeEmailSettings(e.formData) })
    setResult(e.result)
    setResultVersion(v => v + 1)
    setCurrentHistoryId(e.id)
    setCurrentSelection(e.selected ?? null)
    setSelectedDraft(e.selected ? { subject: e.selected.subject, body: e.selected.body } : null)
  }

  const clearAll = () => {
    setFormData(EMPTY_FORM)
    setResult(null)
    setError(null)
    contactRun.current++
    setLeadResults([])
    setLeadSummary(null)
  }

  return (
    <div className="min-h-screen bg-white">
      {/* Header */}
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/90 backdrop-blur supports-[backdrop-filter]:bg-white/80">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <a href="/" className="flex-shrink-0 rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2">
            <Logo />
          </a>
          {user && quotaLoaded && (
            <div className="hidden xl:block mx-6">
              <HeaderQuota quota={quota} />
            </div>
          )}
          <nav className="hidden sm:flex items-center gap-1 text-sm ml-auto">
            {[['#demo', 'Exempel'], ['#how', 'Hur det fungerar'], ['#pris', 'Pris'], ['#faq', 'Frågor']].map(([href, label]) => (
              <a key={href} href={href} className={`${navLinkClass} hidden md:inline-flex`}>{label}</a>
            ))}
            <div className="hidden md:block w-px h-5 bg-slate-200 mx-2" />
            {user ? (
              <>
                {quotaLoaded && (
                  <details className="xl:hidden relative">
                    <summary className={`${navLinkClass} list-none cursor-pointer [&::-webkit-details-marker]:hidden`}>Kvot</summary>
                    <div className="absolute right-0 mt-3 w-64 rounded-xl border border-slate-200 bg-white shadow-elevated p-4">
                      <HeaderQuota quota={quota} stacked />
                    </div>
                  </details>
                )}
                <button
                  type="button"
                  onClick={() => setAccountOpen(true)}
                  className={navLinkClass}
                  title={user.email}
                >
                  Mitt konto
                </button>
                <button
                  type="button"
                  onClick={() => { setSignOutError(null); setSignOutOpen(true) }}
                  className={navLinkClass}
                >
                  Logga ut
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => setAuthModal('login')}
                  className={navLinkClass}
                >
                  Logga in
                </button>
                <button
                  type="button"
                  onClick={() => setAuthModal('register')}
                  className="ml-1 px-4 py-2 rounded-lg bg-slate-900 text-white font-semibold text-sm shadow-card hover:bg-slate-800 active:bg-slate-950 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
                >
                  Registrera dig
                </button>
              </>
            )}
          </nav>
          <div className="sm:hidden flex items-center gap-1">
            {user ? (
              <>
                {quotaLoaded && (
                  <details className="relative">
                    <summary className="list-none [&::-webkit-details-marker]:hidden cursor-pointer inline-flex min-h-[44px] items-center rounded-md px-2 text-xs text-slate-700 font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">Kvot</summary>
                    <div className="absolute right-0 mt-3 w-60 rounded-xl border border-slate-200 bg-white shadow-elevated p-4">
                      <HeaderQuota quota={quota} stacked />
                    </div>
                  </details>
                )}
                <button type="button" onClick={() => setAccountOpen(true)} className="inline-flex min-h-[44px] items-center rounded-md px-2 text-xs text-slate-700 font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">Mitt konto</button>
                <button type="button" onClick={() => { setSignOutError(null); setSignOutOpen(true) }} className="inline-flex min-h-[44px] items-center rounded-md px-2 text-xs text-slate-700 font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">Logga ut</button>
              </>
            ) : (
              <>
                <button type="button" onClick={() => setAuthModal('login')} className="inline-flex min-h-[44px] items-center rounded-md px-2 text-xs text-slate-700 font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">Logga in</button>
                <button type="button" onClick={() => setAuthModal('register')} className="inline-flex min-h-[44px] items-center px-3 rounded-lg bg-slate-900 text-white font-semibold text-xs hover:bg-slate-800 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2">Registrera</button>
              </>
            )}
          </div>
        </div>
      </header>

      {/* Landing sections */}
      <Hero />
      <Benefits />
      <div id="how"><HowItWorks /></div>
      <Trust />
      {paymentNotice && (
        <div role="status" className="max-w-6xl mx-auto px-4 sm:px-6 mt-6">
          <p className="text-sm text-slate-800 bg-blue-50 border border-blue-200 rounded-xl px-4 py-3">{paymentNotice}</p>
        </div>
      )}
      <Pricing available={billing.available} onChoose={handleChoosePlan} />
      <Faq />

      {/* App section */}
      <section id="app" className="py-16 sm:py-24 bg-slate-100/70 border-b border-slate-200 scroll-mt-16">
        <div className="max-w-5xl mx-auto px-4 sm:px-6">
          <div className="text-center mb-10">
            <p className="text-xs font-semibold uppercase tracking-wider text-accent-700 mb-3">Appen</p>
            <h2 className="text-3xl sm:text-4xl font-bold text-slate-900 tracking-tight mb-3">Kom igång</h2>
            <p className="text-slate-600 max-w-xl mx-auto text-base">
              Beskriv ditt företag så hjälper Zoltra dig att hitta potentiella kunder och skriva personliga mejlförslag.
            </p>
          </div>

          {/* Tab nav */}
          <div className="mb-6 flex rounded-2xl border border-slate-200 bg-white p-1.5 shadow-card gap-1">
            <button
              type="button"
              onClick={() => setActiveTab('company')}
              className={`flex-1 inline-flex items-center justify-center gap-2 rounded-xl px-2 sm:px-4 py-2.5 text-xs sm:text-sm font-semibold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${activeTab === 'company' ? 'bg-slate-900 text-white shadow-raised' : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'}`}
            >
              <StepLabel n={1} label="Ditt företag" active={activeTab === 'company'} />
            </button>
            <button
              type="button"
              onClick={() => (activeTab === 'leads' ? undefined : isCompanyComplete ? goToLeads() : canAccessLeads && setActiveTab('leads'))}
              disabled={!canAccessLeads}
              title={!canAccessLeads ? 'Fyll i om ditt företag först' : undefined}
              className={`flex-1 inline-flex items-center justify-center gap-2 rounded-xl px-2 sm:px-4 py-2.5 text-xs sm:text-sm font-semibold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${activeTab === 'leads' ? 'bg-slate-900 text-white shadow-raised' : canAccessLeads ? 'text-slate-600 hover:text-slate-900 hover:bg-slate-100' : 'text-slate-400 cursor-not-allowed'}`}
            >
              <StepLabel n={2} label="Hitta leads" active={activeTab === 'leads'} />
            </button>
            <button
              type="button"
              onClick={() => canAccessEmail && setActiveTab('email')}
              disabled={!canAccessEmail}
              title={!canAccessEmail ? 'Hitta och välj ett lead först' : undefined}
              className={`flex-1 inline-flex items-center justify-center gap-2 rounded-xl px-2 sm:px-4 py-2.5 text-xs sm:text-sm font-semibold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${activeTab === 'email' ? 'bg-slate-900 text-white shadow-raised' : canAccessEmail ? 'text-slate-600 hover:text-slate-900 hover:bg-slate-100' : 'text-slate-400 cursor-not-allowed'}`}
            >
              <StepLabel n={3} label="Skapa mejl" active={activeTab === 'email'} />
            </button>
            <button
              type="button"
              onClick={() => canAccessOutreach && setActiveTab('outreach')}
              disabled={!canAccessOutreach}
              title={!canAccessOutreach ? 'Logga in för att se dina sparade leads' : undefined}
              className={`flex-1 inline-flex items-center justify-center gap-2 rounded-xl px-2 sm:px-4 py-2.5 text-xs sm:text-sm font-semibold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${activeTab === 'outreach' ? 'bg-slate-900 text-white shadow-raised' : canAccessOutreach ? 'text-slate-600 hover:text-slate-900 hover:bg-slate-100' : 'text-slate-400 cursor-not-allowed'}`}
            >
              <StepLabel n={4} label="Pipeline" active={activeTab === 'outreach'} />
            </button>
          </div>

          {/* Ny sökning (när profilen är ifylld) och Sökhistorik (inloggad): från alla steg, inaktiva medan en sökning pågår */}
          {(isCompanyComplete || user) && (
            <div className="-mt-3 mb-4 flex flex-wrap justify-end gap-2">
              {user && (
                <button
                  type="button"
                  onClick={() => void showSearchHistory()}
                  disabled={loading}
                  title={loading ? 'Vänta tills sökningen är klar' : 'Öppna sökningar från de senaste 28 dagarna. Kostar inga krediter.'}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 shadow-sm hover:border-slate-400 hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed transition focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                >
                  <svg aria-hidden="true" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 6v6h4.5m4.5 0a9 9 0 11-18 0 9 9 0 0118 0z" />
                  </svg>
                  Sökhistorik
                </button>
              )}
              {isCompanyComplete && (
                <button
                  type="button"
                  onClick={handleNewSearch}
                  disabled={loading}
                  title={loading ? 'Vänta tills sökningen är klar' : 'Töm sökningen och börja om. Företagsprofilen behålls.'}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 shadow-sm hover:border-slate-400 hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed transition focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                >
                  <svg aria-hidden="true" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M16.023 9.348h4.992V4.356M2.985 19.644v-4.992h4.992m0 0l3.181 3.183a8.25 8.25 0 0013.803-3.7M4.031 9.865a8.25 8.25 0 0113.803-3.7l3.181 3.182" />
                  </svg>
                  Ny sökning
                </button>
              )}
            </div>
          )}

          {/* Kvotvisning – alltid synlig i app-sektionen */}
          <div className="mb-4">
            <QuotaBar quota={quota} />
          </div>

          {/* Tab: Ditt företag */}
          {activeTab === 'company' && (
            <div className="space-y-4">
              <div className={`${cardClass} p-6 sm:p-7`}>
                <h3 className="text-base font-semibold text-slate-900 mb-1">Om ditt företag</h3>
                <p className="text-sm text-slate-500 mb-5">Uppgifterna används för att hitta potentiella kunder och skriva personliga mejl.</p>
                <div className="space-y-4">
                  <Field id="company-name" label="Ditt företagsnamn">
                    <input id="company-name" className={inputClass} value={formData.companyName} onChange={e => setFormData({ ...formData, companyName: e.target.value })} placeholder="t.ex. Johanssons Redovisning AB" />
                  </Field>
                  <Field id="company-description" label="Vad säljer du?" hint="Beskriv kort vad ni gör och vilka ni hjälper">
                    <textarea
                      id="company-description"
                      aria-describedby="company-description-hint"
                      className={inputClass + ' resize-none'}
                      rows={3}
                      value={formData.companyDescription}
                      onChange={e => setFormData({ ...formData, companyDescription: e.target.value })}
                      placeholder="t.ex. Vi är en redovisningsbyrå som hjälper mindre företag med bokföring, löner och bokslut."
                    />
                  </Field>
                  <Field id="company-target" label="Vilka kunder vill du nå?" hint="Separera med kommatecken. Vi föreslår sökbranscher utifrån svaret.">
                    <textarea
                      id="company-target"
                      aria-describedby="company-target-hint"
                      className={inputClass + ' resize-none'}
                      rows={2}
                      value={formData.targetAudience}
                      onChange={e => setFormData({ ...formData, targetAudience: e.target.value })}
                      placeholder="t.ex. restauranger, fastighetsbolag, kontor…"
                    />
                  </Field>
                  <Field id="company-city" label="Var finns ditt företag? (valfritt)" hint="Du kan ange flera orter. Sökområdet väljer du separat i nästa steg – den första orten föreslås.">
                    <input id="company-city" aria-describedby="company-city-hint" className={inputClass} value={formData.companyCity} onChange={e => setFormData({ ...formData, companyCity: e.target.value })} placeholder="t.ex. Göteborg" />
                  </Field>
                </div>
                <div className="mt-6 flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={goToLeads}
                    disabled={!isCompanyComplete}
                    className="rounded-xl bg-slate-900 px-6 py-3 text-sm font-semibold text-white shadow-raised transition hover:bg-slate-800 active:bg-slate-950 disabled:bg-slate-300 disabled:text-slate-600 disabled:shadow-none disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
                  >
                    Hitta leads
                  </button>
                  <button
                    type="button"
                    onClick={() => setFormData(EXAMPLE_DATA)}
                    className="rounded-lg px-3 py-2 text-sm font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition-colors"
                  >
                    Ladda demoexempel
                  </button>
                </div>
                {!isCompanyComplete && (
                  <p className="mt-3 text-xs text-slate-500">Fyll i företagsnamn, vad du säljer och vilka kunder du vill nå för att gå vidare.</p>
                )}
              </div>
              <HistoryPanel
                history={history}
                onLoad={loadHistoryEntry}
                onClear={clearHistory}
              />
            </div>
          )}

          {/* Tab: Hitta leads */}
          {activeTab === 'leads' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              <div className="space-y-4">
                <div className={`${cardClass} p-6 sm:p-7`}>
                  <h3 className="text-base font-semibold text-slate-900 mb-1">Hitta potentiella kunder</h3>
                  <p className="text-sm text-slate-500 mb-5">
                    Ort och branscher föreslås utifrån din företagsprofil och kan ändras. Sökningen hämtar företag ur SCB:s företagsregister.{' '}
                    <button type="button" onClick={() => setActiveTab('company')} className="font-medium text-slate-700 underline underline-offset-2 hover:text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded">Ändra företagsprofil</button>
                  </p>
                  <div className="space-y-4">
                    <Field
                      id="search-city"
                      label="I vilken stad vill du hitta kunder?"
                      hint={firstPlace(formData.companyCity) && formData.searchCity.trim() === firstPlace(formData.companyCity)
                        ? 'En sökning utgår från en kommun. Förslaget är den första orten i din företagsprofil – du kan välja vilken kommun som helst.'
                        : 'En sökning utgår från en kommun. Du kan välja vilken kommun som helst.'}
                    >
                      <input id="search-city" aria-describedby="search-city-hint" className={inputClass} value={formData.searchCity} onChange={e => setFormData({ ...formData, searchCity: e.target.value })} placeholder={(!searchCleared && firstPlace(formData.companyCity)) || 't.ex. Göteborg'} />
                    </Field>
                    <Field id="search-industry" label="Branscher att söka efter" hint="Föreslås utifrån vilka kunder du vill nå. Separera med kommatecken, högst 5.">
                      <input
                        id="search-industry"
                        aria-describedby="search-industry-hint"
                        className={inputClass}
                        value={formData.leadIndustry}
                        onChange={e => setFormData({ ...formData, leadIndustry: e.target.value })}
                        placeholder="t.ex. restaurang, bygg, webbyrå…"
                      />
                      {(() => {
                        const chosen = new Set(formData.leadIndustry.split(/,| och | eller | & |\/|;/i).map(t => t.trim().toLowerCase()).filter(Boolean))
                        const open = industrySuggestions.filter(s => !chosen.has(s.toLowerCase()))
                        return open.length > 0 && (
                          <div className="mt-2">
                            <p className="text-xs text-slate-600 mb-1.5">Förslag utifrån din målgrupp – klicka för att lägga till:</p>
                            <div className="flex flex-wrap gap-1.5">
                              {open.map(s => (
                                <button
                                  key={s} type="button"
                                  onClick={() => setFormData(prev => ({ ...prev, leadIndustry: prev.leadIndustry.trim() ? `${prev.leadIndustry.trim().replace(/,$/, '')}, ${s}` : s }))}
                                  className="rounded-full border border-slate-300 bg-white px-3 py-1 text-xs font-medium text-slate-700 transition hover:bg-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
                                >
                                  + {s}
                                </button>
                              ))}
                            </div>
                          </div>
                        )
                      })()}
                      {branchPreview && (
                        <BranchPreview
                          branches={branchPreview} terms={branchTerms} excluded={excludedSni}
                          onToggle={(kod, checked) => setExcludedSni(prev => { const next = new Set(prev); if (checked) next.delete(kod); else next.add(kod); return next })}
                          confirmPartial={confirmPartial} onConfirmPartial={setConfirmPartial}
                          onAcceptSuggestion={(term, suggestion) => setFormData(prev => ({ ...prev, leadIndustry: replaceTerm(branchTerms, term, suggestion) }))}
                        />
                      )}
                    </Field>
                    {scbMode ? (
                      <div role="group" aria-labelledby="search-size-label" aria-describedby="search-size-hint">
                        <p id="search-size-label" className="block text-sm font-medium text-slate-800 mb-1.5">Storlek på arbetsstället</p>
                        <div className="flex flex-wrap gap-1.5">
                          {SIZE_FILTERS.map(({ id, label }) => (
                            <button
                              key={id}
                              type="button"
                              aria-pressed={sizeFilter === id}
                              onClick={() => setSizeFilter(id)}
                              className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${sizeFilter === id ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-700 border-slate-300 hover:border-slate-400 hover:bg-slate-50'}`}
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                        <p id="search-size-hint" className="mt-1.5 text-xs text-slate-500">Antal anställda på arbetsstället enligt SCB. Uppgiften kan vara inaktuell, särskilt för företag med flera arbetsställen. Arbetsställen utan uppgift ingår bara i Alla storlekar.</p>
                        <div role="group" aria-labelledby="search-sort-label" aria-describedby="search-sort-hint" className="mt-4">
                          <p id="search-sort-label" className="block text-sm font-medium text-slate-800 mb-1.5">Sortering</p>
                          <div className="flex flex-wrap gap-1.5">
                            {SIZE_SORTS.map(({ id, label }) => (
                              <button
                                key={id}
                                type="button"
                                aria-pressed={sizeSort === id}
                                onClick={() => setSizeSort(id)}
                                className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${sizeSort === id ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-700 border-slate-300 hover:border-slate-400 hover:bg-slate-50'}`}
                              >
                                {label}
                              </button>
                            ))}
                          </div>
                          <p id="search-sort-hint" className="mt-1.5 text-xs text-slate-500">Sorteringen påverkar vilka 20 företag som visas först. Storleken avser arbetsstället, inte hela företaget.</p>
                        </div>
                      </div>
                    ) : (
                    <Field id="search-criteria" label="Vill du precisera sökningen? (valfritt)" hint="Till exempel storlek eller inriktning. Du behöver inte upprepa din målgrupp.">
                      <textarea
                        id="search-criteria"
                        aria-describedby="search-criteria-hint"
                        className={inputClass + ' resize-none'}
                        rows={4}
                        value={formData.leadCriteria}
                        onChange={e => setFormData({ ...formData, leadCriteria: e.target.value })}
                        placeholder="t.ex. med take away, nyöppnade eller minst 10 anställda…"
                      />
                    </Field>
                    )}
                    <div role="group" aria-labelledby="search-radius-label" aria-describedby={scbMode ? 'search-radius-hint' : undefined}>
                      <p id="search-radius-label" className="block text-sm font-medium text-slate-800 mb-1.5">{scbMode ? 'Närliggande kommuner inom' : 'Avstånd från staden'}</p>
                      <div className="flex flex-wrap gap-1.5">
                        {RADIUS_OPTIONS.map(({ km, label }) => (
                          <button
                            key={km}
                            type="button"
                            aria-pressed={formData.searchRadiusKm === km}
                            onClick={() => setFormData({ ...formData, searchRadiusKm: km })}
                            className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${formData.searchRadiusKm === km ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-700 border-slate-300 hover:border-slate-400 hover:bg-slate-50'}`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                      {scbMode && (
                        <p id="search-radius-hint" className="mt-1.5 text-xs text-slate-500">Sökningen är kommunbaserad: hela kommuner vars mittpunkt ligger inom vald radie tas med, högst åtta. Avståndet till varje företag är inte känt.</p>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleFindLeads}
                    disabled={loading || Boolean(user && searchBlockedReason)}
                    className="mt-6 w-full py-3 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 active:bg-slate-950 shadow-raised disabled:bg-slate-300 disabled:text-slate-600 disabled:shadow-none text-white font-semibold text-sm transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
                  >
                    {loading ? 'Söker leads…' : `Hitta leads (${CREDIT_COSTS.leadSearch} krediter)`}
                  </button>
                  <p className="mt-2 text-xs text-slate-500 text-center">
                    {user && searchBlockedReason
                      ? searchBlockedReason
                      : `Kostar ${CREDIT_COSTS.leadSearch} krediter och visar upp till 20 företag. Du har ${credits} krediter och ${searches} leadsökningar kvar.`}
                  </p>
                  {error && (
                    <div role="alert" className="mt-4 flex gap-2.5 rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700">
                      <svg aria-hidden="true" className="mt-0.5 h-4 w-4 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m9-.75a9 9 0 11-18 0 9 9 0 0118 0zm-9 3.75h.008v.008H12v-.008z" />
                      </svg>
                      <span>{error}</span>
                    </div>
                  )}
                </div>
                <HistoryPanel
                  history={history}
                  onLoad={loadHistoryEntry}
                  onClear={clearHistory}
                />
              </div>

              <div id="lead-results" className="space-y-3">
                {loading && (
                  <div className={`${cardClass} p-12 flex flex-col items-center gap-4 text-slate-500`}>
                    <Spinner />
                    <p className="text-sm text-center">Söker företag i SCB:s företagsregister…</p>
                  </div>
                )}
                {!loading && (
                  <SearchHistory searches={searchHistory} onOpen={handleOpenSearch} onDelete={handleDeleteSearch}
                    currentId={currentSearchId} busyId={historyBusyId}
                    open={historyOpen} onToggle={setHistoryOpen} showEmpty={historyRequested} />
                )}
                {pendingDelete && (
                  <ConfirmDeleteSearchDialog label={searchLabel(pendingDelete)} busy={historyBusyId === pendingDelete.id} error={deleteError}
                    onConfirm={() => void confirmDeleteSearch()} onCancel={() => { setPendingDelete(null); setDeleteError(null) }} />
                )}
                {!loading && leadResults.length > 0 && (
                  <>
                    {sampleLimited && leadSummary && (
                      <div role="status" className="flex gap-2.5 rounded-xl bg-amber-50 border border-amber-200 px-4 py-3 text-sm text-amber-800">
                        <svg aria-hidden="true" className="mt-0.5 h-4 w-4 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                          <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m9-.75a9 9 0 11-18 0 9 9 0 0118 0zm-9 3.75h.008v.008H12v-.008z" />
                        </svg>
                        <span>{leadSummary}</span>
                      </div>
                    )}
                    <div className="flex items-center justify-between mb-1">
                      <h3 className="text-sm font-semibold text-slate-900">Hittade leads</h3>
                      <p className="text-xs text-slate-500">{(leadResults[0].sourceId === 'scb' && sizeSortResultLabel(resultSort)) || sourcePolicy(leadResults[0].sourceId).sortLabel}</p>
                    </div>
                    {leadResults.map((lead, i) => (
                      <LeadCard key={lead.id || i} lead={lead} onSelect={handleSelectLead} onSave={handleSaveLead} saved={savedLeadIds.has(lead.id)} onRetryContact={retryContact} />
                    ))}
                    {/* Källans attribuering (krävs för Google Places när data visas utan Google-karta) */}
                    <p className="text-xs text-slate-500 text-right">
                      {sourcePolicy(leadResults[0].sourceId).attribution}
                      {leadResults[0].sourceId === 'scb' && sourceUpdatedAt ? ` Registret uppdaterat ${new Date(sourceUpdatedAt).toLocaleDateString('sv-SE')}.` : ''}
                    </p>
                  </>
                )}
                {!loading && leadSummary && !error && !(sampleLimited && leadResults.length > 0) && (
                  <p className="text-xs text-slate-500 text-center py-2">{leadSummary}</p>
                )}
                {!loading && !leadResults.length && !error && !leadSummary && (
                  <div className="rounded-2xl border border-dashed border-slate-300 bg-white/60 p-12 flex flex-col items-center gap-3 text-slate-500">
                    <svg className="w-11 h-11 rounded-xl bg-slate-100 p-2.5 text-slate-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-4.35-4.35m0 0A7.5 7.5 0 103 10.5a7.5 7.5 0 0013.15 6.15z" />
                    </svg>
                    <p className="text-sm text-center">Fyll i stad och bransch, klicka sedan på Hitta leads.</p>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Tab: Skapa mejl */}
          {activeTab === 'email' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              <div className="space-y-4" id="email-form">
                <div className={`${cardClass} p-6 sm:p-7`}>
                  <LeadForm
                    formData={formData}
                    onChange={updateFormData}
                    onSubmit={() => handleGenerate()}
                    onClear={clearAll}
                    onLoadExample={() => updateFormData(EXAMPLE_DATA)}
                    loading={loading}
                    error={error}
                    submitLabel={`Generera 3 mejlförslag (${CREDIT_COSTS.emailGeneration} kredit)`}
                    recipientDetails={chosenLead && <LeadContactDetails lead={chosenLead} />}
                  />
                </div>
                <HistoryPanel
                  history={history}
                  onLoad={loadHistoryEntry}
                  onClear={clearHistory}
                />
              </div>

              <div id="results">
                {loading && (
                  <div className={`${cardClass} p-12 flex flex-col items-center gap-4 text-slate-500`}>
                    <Spinner />
                    <p className="text-sm">Genererar personliga säljmejl…</p>
                  </div>
                )}
                {!loading && result && (
                  <ResultCards
                    key={resultVersion}
                    result={result}
                    onExport={handleExport}
                    onRegenerate={handleRegenerate}
                    regenerateDisabledReason={regenerateDisabledReason}
                    onSelectionChange={setSelectedDraft}
                    initialSelection={currentSelection}
                    onSave={currentHistoryId ? handleSaveDraft : undefined}
                  />
                )}
                {!loading && !result && !error && (
                  <div className="rounded-2xl border border-dashed border-slate-300 bg-white/60 p-12 flex flex-col items-center gap-3 text-slate-500">
                    <svg className="w-11 h-11 rounded-xl bg-slate-100 p-2.5 text-slate-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M21.75 6.75v10.5a2.25 2.25 0 01-2.25 2.25h-15a2.25 2.25 0 01-2.25-2.25V6.75m19.5 0A2.25 2.25 0 0019.5 4.5h-15a2.25 2.25 0 00-2.25 2.25m19.5 0v.243a2.25 2.25 0 01-1.07 1.916l-7.5 4.615a2.25 2.25 0 01-2.36 0L3.32 8.91a2.25 2.25 0 01-1.07-1.916V6.75" />
                    </svg>
                    <p className="text-sm text-center">Fyll i mottagaren och klicka på<br /><span className="font-medium text-slate-600">Generera mejlförslag</span>.</p>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Tab: Utskick */}
          {activeTab === 'outreach' && (
            <OutreachTab
              quota={quota}
              result={result}
              prospectName={formData.prospectName}
              prospectEmail={formData.prospectEmail}
              draft={selectedDraft}
              onCreateEmail={handleCreateEmailFromSaved}
              onLeadRemoved={removed => {
                // Borttaget i pipelinen: visas som ej sparat i Hitta leads (sökresultaten ligger kvar)
                setSavedLeadIds(prev => withoutSavedLead(prev, removed.place_id))
                if (removed.place_id) savedWhilePending.current.delete(removed.place_id)
              }}
            />
          )}
        </div>
      </section>

      <Footer />

      {checkoutPlan && user && (
        <CheckoutPanel planId={checkoutPlan} onOfferChange={() => { fetchBillingStatus().then(setBilling) }} onClose={() => setCheckoutPlan(null)} />
      )}

      {signOutOpen && user && (
        <ConfirmSignOutDialog busy={signingOut} error={signOutError}
          onConfirm={() => void confirmSignOut()} onCancel={() => setSignOutOpen(false)} />
      )}
      {accountOpen && user && (
        <AccountModal email={user.email} onClose={() => setAccountOpen(false)} />
      )}

      {authModal && (
        <AuthModal
          mode={authModal}
          onClose={() => setAuthModal(null)}
          onSwitchMode={mode => setAuthModal(mode)}
        />
      )}
    </div>
  )
}
