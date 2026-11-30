// Sannolikt användningsområde för en e-postadress, bedömt bara utifrån delen före @. En bedömning, ingen garanti
// för att adressen fungerar eller läses. Används för att välja bland flera adresser och för en neutral märkning.
// - general:  allmän kontaktadress (info@, kontakt@, hello@ …)
// - function: uppenbar funktionsadress för t.ex. faktura, ekonomi, HR eller automatiska utskick
// - other:    övriga (personliga adresser, avdelningar, okända)

export type EmailRole = 'general' | 'function' | 'other'

const GENERAL = new Set(['info', 'kontakt', 'contact', 'hello', 'hej', 'hallo', 'post', 'mail', 'office', 'kontoret', 'reception', 'kundtjanst', 'kundservice'])
// Hela delar av adressen (avgränsade av . _ - +), t.ex. "hr.enterpriseab", "finance", "no-reply"
const FUNCTION_PARTS = new Set(['invoice', 'invoices', 'faktura', 'fakturor', 'fakturering', 'billing', 'finance', 'ekonomi', 'economy',
  'accounting', 'accounts', 'payable', 'receivable', 'hr', 'lon', 'payroll', 'rekrytering', 'recruitment', 'jobb', 'jobs', 'career',
  'careers', 'karriar', 'gdpr', 'dataskydd', 'privacy', 'dpo', 'abuse', 'postmaster', 'webmaster', 'bounce', 'mailer'])
const NO_REPLY = new Set(['noreply', 'donotreply', 'dontreply'])

export function emailRole(email: string | null | undefined): EmailRole {
  const local = (email ?? '').split('@')[0].trim().toLowerCase().replace(/[åä]/g, 'a').replace(/ö/g, 'o')
  if (!local) return 'other'
  const compact = local.replace(/[._+-]/g, '')
  if (NO_REPLY.has(compact) || local.split(/[._+-]/).some(part => FUNCTION_PARTS.has(part) || part.startsWith('faktur') || part.startsWith('invoice'))) return 'function'
  return GENERAL.has(compact) ? 'general' : 'other'
}

const RANK: Record<EmailRole, number> = { general: 0, other: 1, function: 2 }

/** Bästa adressen: allmän före övriga före funktionsadresser; vid lika används den ordning adresserna hittades i. */
export function bestEmail(candidates: string[]): string | null {
  return candidates.map((email, i) => ({ email, i, rank: RANK[emailRole(email)] }))
    .sort((a, b) => a.rank - b.rank || a.i - b.i)[0]?.email ?? null
}
