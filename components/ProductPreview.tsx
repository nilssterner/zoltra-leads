import LeadCard from '@/components/LeadCard'
import { LeadResult } from '@/lib/types'

// Statisk förhandsvisning av appen på startsidan. Påhittade exempeldata, inga API-anrop och inga krediter.

const lead = (id: string, name: string, distanceKm: number, rating: number, matchReason: string, isBestMatch = false): LeadResult => ({
  id, name, address: 'Exempelgatan, Göteborg', phone: '', website: '', email: null,
  rating, reviewCount: null, googleMapsUrl: '', source: 'Exempel', distanceKm, isBestMatch, matchReason,
})

const LEADS: LeadResult[] = [
  lead('ex-1', 'Exempelkaféet AB', 1.2, 4.6, 'Kafé med lunchservering nära centrum som passar er målgrupp.', true),
  lead('ex-2', 'Kontorshuset Exempel', 3.8, 4.3, 'Kontor med många hyresgäster som kan behöva kaffeservice.'),
]

const EMAIL = {
  title: 'Personlig och relevant',
  subject: 'Kaffe till era lunchgäster',
  body: `Hej,

Jag såg att ni har lunchservering nära centrum och ville höra om kaffet är något ni funderar på att se över.

Vi levererar kaffe och maskiner till kaféer i Göteborg och sköter service och påfyllning.

Vill ni att jag skickar ett förslag?

Vänliga hälsningar
Kaffe i Väst AB`,
}

export default function ProductPreview() {
  return (
    <figure id="demo" className="mt-10 sm:mt-12 text-left scroll-mt-20">
      <div className="rounded-2xl border border-slate-200 bg-slate-50 overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-slate-200 bg-white">
          <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Så ser Zoltra ut</p>
          <p className="text-xs text-slate-500">Exempel med påhittade företag</p>
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 p-4">
          <div className="space-y-3">
            <p className="text-sm font-semibold text-slate-900">Potentiella kunder i Göteborg</p>
            {LEADS.map(l => <LeadCard key={l.id} lead={l} />)}
          </div>
          <div className="space-y-3">
            <p className="text-sm font-semibold text-slate-900">Mejlförslag 2 av 3</p>
            <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-100 bg-slate-50">
                <h3 className="text-sm font-semibold text-slate-700">Förslag 2: {EMAIL.title}</h3>
              </div>
              <div className="px-4 py-4 space-y-3">
                <p className="text-sm text-slate-700"><span className="text-slate-500">Ämne:</span> <span className="font-medium">{EMAIL.subject}</span></p>
                <p className="text-sm text-slate-700 leading-relaxed whitespace-pre-wrap">{EMAIL.body}</p>
              </div>
            </div>
          </div>
        </div>
      </div>
      <figcaption className="mt-3 text-center text-sm text-slate-500">
        Du får tre förslag per sökt företag och väljer, redigerar och skickar själv.
      </figcaption>
    </figure>
  )
}
