// Svenska arbetsdagar (Europe/Stockholm) för påminnelser om granskningsärenden. Helger, allmänna helgdagar och de
// dagar som i praktiken är lediga (midsommarafton, julafton, nyårsafton) räknas inte.

const DAY_MS = 24 * 60 * 60 * 1000

/** Datum i svensk tid som 'YYYY-MM-DD' */
function stockholmDate(ms: number): string {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm', year: 'numeric', month: '2-digit', day: '2-digit' }).format(ms)
}

/** Påskdagen (gregoriansk, Meeus/Jones/Butcher) som UTC-millisekunder */
function easter(year: number): number {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100, d = Math.floor(b / 4), e = b % 4
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451)
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1
  return Date.UTC(year, month - 1, day)
}

const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10)

function holidays(year: number): Set<string> {
  const e = easter(year)
  // Midsommarafton: fredagen 19–25 juni
  let midsummerEve = Date.UTC(year, 5, 19)
  while (new Date(midsummerEve).getUTCDay() !== 5) midsummerEve += DAY_MS
  return new Set([
    `${year}-01-01`, `${year}-01-06`, `${year}-05-01`, `${year}-06-06`, `${year}-12-24`, `${year}-12-25`, `${year}-12-26`, `${year}-12-31`,
    iso(e - 2 * DAY_MS), iso(e + DAY_MS), iso(e + 39 * DAY_MS), iso(midsummerEve),
  ])
}

export function isSwedishBusinessDay(date: string): boolean {
  const ms = Date.parse(`${date}T12:00:00Z`)
  const weekday = new Date(ms).getUTCDay()
  return weekday !== 0 && weekday !== 6 && !holidays(Number(date.slice(0, 4))).has(date)
}

/** Har minst `days` hela svenska arbetsdagar passerat efter dagen då ärendet skapades? */
export function businessDaysElapsed(createdMs: number, nowMs: number, days = 2): boolean {
  const today = stockholmDate(nowMs)
  let date = stockholmDate(createdMs)
  let count = 0
  // Räkna arbetsdagar efter skapandedagen till och med i går (svensk tid)
  for (let i = 0; i < 60 && count < days; i++) {
    date = stockholmDate(Date.parse(`${date}T12:00:00Z`) + DAY_MS)
    if (date >= today) break
    if (isSwedishBusinessDay(date)) count++
  }
  return count >= days
}
