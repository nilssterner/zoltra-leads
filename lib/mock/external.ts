import { FormData, GenerateResponse } from '@/lib/types'
import { EMAIL_ANGLES } from '@/lib/buildSalesEmailPrompt'

// Testdata för lokalt testläge (se lib/mockMode.ts). Inga nätverksanrop görs här.
// Alla företag och adresser är påhittade och märkta som testdata; .example-domäner kan inte ta emot mejl.

interface GeoPoint { lat: number; lng: number }

const slug = (text: string) => text.toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'foretag'

export async function mockGeocode(): Promise<GeoPoint> {
  return { lat: 57.7089, lng: 11.9746 }
}

export async function mockSearchPlaces(query: string, origin: GeoPoint) {
  const term = query.replace(/ företag$/, '')
  const places = Array.from({ length: 8 }, (_, i) => ({
    id: `test-${slug(term)}-${i + 1}`,
    displayName: { text: `${term.charAt(0).toUpperCase()}${term.slice(1)} Testföretag ${i + 1} (testdata)` },
    formattedAddress: `Testgatan ${i + 1}, Teststad`,
    nationalPhoneNumber: `010-000 00 ${String(i + 1).padStart(2, '0')}`,
    websiteUri: `https://${slug(term)}-${i + 1}.example/`,
    rating: 3.5 + ((i * 7) % 15) / 10,
    userRatingCount: (i + 1) * 13,
    googleMapsUri: '',
    location: { latitude: origin.lat + i * 0.004, longitude: origin.lng + i * 0.003 },
  }))
  return { places, error: null as string | null }
}

/** Varannan testwebbplats har en kontaktadress, så att båda fallen syns. */
export async function mockExtractEmail(url: string): Promise<string | null> {
  const host = new URL(url).hostname
  return Number(host.match(/-(\d+)\.example$/)?.[1] ?? 1) % 2 === 0 ? `info@${host}` : null
}

export async function mockRankLeads(candidates: { id: string }[]) {
  const reasons: Record<string, string> = {}
  candidates.forEach((c, i) => { reasons[c.id] = `Testmotivering ${i + 1}: matchar sökt bransch (testdata)` })
  return { order: candidates.map(c => c.id), reasons }
}

export function mockEmailResult(form: FormData, previousSubjects: string[]): GenerateResponse {
  const english = form.language === 'Engelska'
  const round = previousSubjects.length ? (english ? ' (new)' : ' (nya)') : ''
  const stamp = new Date().toLocaleTimeString('sv-SE')
  const emails = EMAIL_ANGLES.map((angle, i) => ({
    title: angle.title,
    subject: `[Test] ${angle.title} – ${form.prospectName}${round} ${stamp}`,
    body: english
      ? `Hi,\n\nThis is test email ${i + 1} (${form.tone}, ${form.length}) from ${form.companyName} to ${form.prospectName}. No AI was used.\n\nBest regards,\n${form.companyName}`
      : `Hej!\n\nDet här är testmejl ${i + 1} (${form.tone}, ${form.length}) från ${form.companyName} till ${form.prospectName}. Ingen AI har använts.\n\nVänliga hälsningar\n${form.companyName}`,
  }))
  return {
    customerAnalysis: `Testanalys av ${form.prospectName} (testdata – ingen AI har använts).`,
    emails,
    subjectLines: emails.map(e => e.subject),
    linkedinMessage: `Testmeddelande till ${form.prospectName} (testdata).`,
    followUpEmail: `Testuppföljning till ${form.prospectName} (testdata).`,
  }
}
