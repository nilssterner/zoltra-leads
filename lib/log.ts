// Säker felloggning: feltyp, HTTP-status och ett kort meddelande – aldrig AI-svar, formulärdata eller nycklar.
// SyntaxError från JSON.parse innehåller utdrag ur texten som tolkades och loggas därför utan meddelande.
export function safeError(err: unknown): Record<string, unknown> {
  const e = err as { name?: string; message?: string; status?: number; statusCode?: number; code?: string; type?: string }
  return {
    name: e?.name,
    status: e?.status ?? e?.statusCode,
    code: e?.code ?? e?.type,
    message: e?.name === 'SyntaxError' ? undefined : String(e?.message ?? '').slice(0, 200),
  }
}

// Strukturerade driftloggar: en JSON-rad per händelse, så att Vercels loggar kan filtreras och larmas på
// (t.ex. `"zoltra":"cron_run"` som uteblir, eller `"outcome":"error"`). Bara uttryckligen angivna fält loggas:
// id-nummer från Stripe, typer, utfall, antal och tider – aldrig personuppgifter, tokens eller hemligheter.

type Value = string | number | boolean | null | undefined
export type LogFields = Record<string, Value | Record<string, number | boolean>>

const SAFE_CODE = /^[A-Za-z0-9_.:-]{1,64}$/

/** Tar bort sådant som kan vara personuppgifter eller hemligheter ur ett felmeddelande och kortar det. */
export function scrubMessage(message: string): string {
  return message
    .replace(/[^\s@]+@[^\s@]+/g, '[e-post]')
    .replace(/\b(sk|rk|pk)_(live|test)_[A-Za-z0-9]+/g, '[nyckel]')
    .replace(/\bwhsec_[A-Za-z0-9]+/g, '[hemlighet]')
    // Stripe-id för kund, abonnemang, betalning m.m. kan kopplas till en person (händelse-id loggas som eget fält)
    .replace(/\b(cus|sub|si|pi|ch|in|cs|pm|py|re|dp|cn|sub_sched|bps)_[A-Za-z0-9]+/g, '[stripe-id]')
    .replace(/\b[A-Za-z]+:\/\/[^\s'"]+/g, '[adress]')
    .replace(/\b[A-Za-z0-9_-]{24,}\b/g, '[token]')
    .replace(/\d[\d\s-]{5,}\d/g, '[nummer]')
    .slice(0, 200)
}

/** Felets kategori utan innehåll: klassnamn, felkod (Postgres/Stripe) och ett rensat meddelande. */
export function errorCategory(err: unknown): { errorName: string; errorCode?: string; errorMessage?: string } {
  const e = err as { name?: unknown; code?: unknown; type?: unknown; message?: unknown; constructor?: { name?: string } } | null
  const errorName = (typeof e?.constructor?.name === 'string' && e.constructor.name !== 'Object' ? e.constructor.name : undefined)
    ?? (typeof e?.name === 'string' ? e.name : 'Error')
  const rawCode = typeof e?.code === 'string' ? e.code : typeof e?.type === 'string' ? e.type : undefined
  return {
    errorName: SAFE_CODE.test(errorName) ? errorName : 'Error',
    ...(rawCode && SAFE_CODE.test(rawCode) ? { errorCode: rawCode } : {}),
    // SyntaxError från JSON.parse innehåller utdrag ur texten som tolkades och loggas utan meddelande (som safeError)
    ...(typeof e?.message === 'string' && e.message && errorName !== 'SyntaxError' ? { errorMessage: scrubMessage(e.message) } : {}),
  }
}

export function opsLog(level: 'info' | 'warn' | 'error', event: string, fields: LogFields = {}): void {
  const line = JSON.stringify({ zoltra: event, level, at: new Date().toISOString(), ...fields })
  if (level === 'error') console.error(line)
  else if (level === 'warn') console.warn(line)
  else console.info(line)
}

/** Oväntat serverfel i en API-route: loggas med kategori, användaren får bara ett allmänt felmeddelande. */
export function logServerError(route: string, err: unknown): void {
  opsLog('error', 'server_error', { route, ...errorCategory(err) })
}
