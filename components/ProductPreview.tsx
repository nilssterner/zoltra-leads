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

Många kaféer med lunchgäster vill kunna lita på att kaffet håller samma kvalitet hela dagen. Är det något ni funderar på att se över?

Vi levererar kaffe och maskiner till kaféer i Göteborg och sköter service och påfyllning.

Vill ni att jag skickar ett förslag?

Vänliga hälsningar
Kaffe i Väst AB`,
}

export default function ProductPreview() {
  return (
    <figure id="demo" className="mt-16 sm:mt-20 text-left scroll-mt-24">
      <div className="rounded-2xl border border-slate-200 bg-white p-1.5 shadow-elevated">
        <div className="rounded-xl border border-slate-200 bg-slate-50 overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 sm:px-5 py-3 border-b border-slate-200 bg-white">
            <div className="flex items-center gap-2.5">
              <span aria-hidden="true" className="h-2 w-2 rounded-full bg-accent-500" />
              <p className="text-xs font-semibold text-slate-900 uppercase tracking-wider">Så ser Zoltra ut</p>
            </div>
            <p className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600">Exempel med påhittade företag</p>
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-2 lg:divide-x divide-slate-200">
            <div className="space-y-3 p-4 sm:p-5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-semibold text-slate-900">Potentiella kunder i Göteborg</p>
                <p className="text-xs text-slate-500">Steg 2</p>
              </div>
              {LEADS.map(l => <LeadCard key={l.id} lead={l} />)}
            </div>
            <div className="space-y-3 p-4 sm:p-5 border-t border-slate-200 lg:border-t-0">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-semibold text-slate-900">Mejlförslag 2 av 3</p>
                <p className="text-xs text-slate-500">Steg 3</p>
              </div>
              <div className="bg-white rounded-xl border border-slate-200 shadow-card overflow-hidden">
                <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-slate-200">
                  <h3 className="text-sm font-semibold text-slate-900">Förslag 2: {EMAIL.title}</h3>
                  <span aria-hidden="true" className="flex gap-1">
                    <span className="h-1.5 w-4 rounded-full bg-slate-200" />
                    <span className="h-1.5 w-4 rounded-full bg-slate-900" />
                    <span className="h-1.5 w-4 rounded-full bg-slate-200" />
                  </span>
                </div>
                <div className="px-4 py-3 border-b border-slate-100 bg-slate-50/60">
                  <p className="text-sm text-slate-700"><span className="text-slate-500">Ämne:</span> <span className="font-semibold text-slate-900">{EMAIL.subject}</span></p>
                </div>
                <div className="px-4 py-4">
                  <p className="text-sm text-slate-700 leading-relaxed whitespace-pre-wrap">{EMAIL.body}</p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
      <figcaption className="mt-4 text-center text-sm text-slate-500">
        Du får tre förslag per sökt företag och väljer, redigerar och skickar själv.
      </figcaption>
    </figure>
  )
}
