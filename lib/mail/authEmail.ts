// Systemmejl för konton (t.ex. verifiering av e-postadress) via Resends HTTP-API.
// Kräver RESEND_API_KEY och AUTH_EMAIL_FROM. Utan dem loggas mejlet i utvecklingsläge
// i stället för att skickas; i produktion stoppas registrering och mejlutskick redan innan
// något skapas (fail closed, se hooks i lib/auth.ts).

import { isLocalDevelopment } from '@/lib/mockMode'

interface AuthEmail {
  to: string
  subject: string
  text: string
}

/** Lokal testinkorg (endast testläge): mejl som skulle ha skickats, visas på /testmejl. */
const devOutbox = ((globalThis as { __zoltraDevOutbox?: (AuthEmail & { sentAt: string })[] }).__zoltraDevOutbox ??= [])

export function getDevOutbox(): (AuthEmail & { sentAt: string })[] {
  return isLocalDevelopment() ? [...devOutbox].reverse() : []
}

/**
 * Kan systemmejl skickas? I produktion (även förhandsversioner på Vercel) krävs RESEND_API_KEY och AUTH_EMAIL_FROM.
 * Utanför produktion visas mejlen i terminalen och i den lokala testinkorgen.
 */
export function authEmailAvailable(): boolean {
  return process.env.NODE_ENV !== 'production' || Boolean(process.env.RESEND_API_KEY && process.env.AUTH_EMAIL_FROM)
}

/** idempotencyKey: Resend skickar inte samma mejl två gånger inom 24 timmar vid ett nytt försök med samma nyckel */
export async function sendAuthEmail({ to, subject, text }: AuthEmail, idempotencyKey?: string): Promise<void> {
  const apiKey = process.env.RESEND_API_KEY
  const from = process.env.AUTH_EMAIL_FROM

  // Lokalt (även i testläget med riktiga API-anrop) skickas aldrig riktiga mejl – de visas i terminalen och på /testmejl
  if (isLocalDevelopment() || !apiKey || !from) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('E-postutskick är inte konfigurerat (RESEND_API_KEY/AUTH_EMAIL_FROM saknas)')
    }
    if (isLocalDevelopment()) {
      devOutbox.push({ to, subject, text, sentAt: new Date().toISOString() })
      if (devOutbox.length > 20) devOutbox.shift()
    }
    console.info(`[zoltra] Mejl till ${to} skickas inte i utvecklingsläge:\n${subject}\n\n${text}`)
    return
  }

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}) },
    body: JSON.stringify({ from, to, subject, text }),
  })
  // status följer med felet (t.ex. 409 när Resend redan har tagit emot samma idempotensnyckel)
  if (!res.ok) throw Object.assign(new Error(`E-postutskick misslyckades: ${res.status}`), { status: res.status })
}

export function resetPasswordEmail(to: string, url: string): AuthEmail {
  return {
    to,
    subject: 'Välj ett nytt lösenord för Zoltra Leads',
    text: [
      'Hej!',
      '',
      'Vi har fått en begäran om att återställa lösenordet för ditt Zoltra-konto. Klicka på länken nedan för att välja ett nytt lösenord:',
      '',
      url,
      '',
      'Länken gäller i en timme. Om du inte har begärt detta kan du bortse från mejlet – ditt lösenord ändras inte.',
      '',
      'Vänliga hälsningar',
      'Zoltra Leads',
    ].join('\n'),
  }
}

export function verificationEmail(to: string, url: string): AuthEmail {
  return {
    to,
    subject: 'Bekräfta din e-postadress för Zoltra Leads',
    text: [
      'Hej!',
      '',
      'Klicka på länken nedan för att bekräfta din e-postadress och aktivera ditt Zoltra-konto:',
      '',
      url,
      '',
      'Länken gäller i 24 timmar. Om du inte har skapat ett konto hos Zoltra kan du bortse från det här mejlet.',
      '',
      'Vänliga hälsningar',
      'Zoltra Leads',
    ].join('\n'),
  }
}
