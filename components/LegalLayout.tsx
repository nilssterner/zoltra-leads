import Link from 'next/link'

// Gemensam layout för juridiska sidor och kontaktsidan.

// Datum för sidans senaste faktiska textändring (enligt git). Uppdateras när sidans text ändras; påverkar inte
// versionerna i lib/legal.ts, som styr godkännanden.
export const LEGAL_UPDATED = {
  Integritetspolicy: '27 december 2026',
  Användarvillkor: '27 december 2026',
  Abonnemangsvillkor: '21 december 2026',
  Cookies: '1 november 2026',
  Kontakt: '5 december 2026',
} as const
export type LegalPageTitle = keyof typeof LEGAL_UPDATED

// Sätts till false när dokumenten har granskats av jurist (se docs/juridisk-granskning.md)
export const LEGAL_DRAFT = true

export function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="text-base font-semibold text-slate-900 mb-2">{title}</h2>
      <div className="space-y-2">{children}</div>
    </section>
  )
}

export default function LegalLayout({ title, children }: { title: LegalPageTitle; children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-slate-50">
      <header className="bg-white border-b border-slate-200 px-4 sm:px-6 h-14 flex items-center">
        <Link href="/" className="font-semibold text-slate-900 text-sm hover:text-blue-600 transition-colors">
          ← Tillbaka till Zoltra
        </Link>
      </header>
      <main className="max-w-2xl mx-auto px-4 sm:px-6 py-12">
        <h1 className="text-2xl font-bold text-slate-900 mb-2">{title}</h1>
        <p className="text-sm text-slate-500 mb-8">Senast uppdaterad {LEGAL_UPDATED[title]}</p>
        {LEGAL_DRAFT && (
          <p className="mb-8 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            Utkast. Texten granskas juridiskt före den offentliga lanseringen.
          </p>
        )}
        <div className="space-y-8 text-sm text-slate-700 leading-relaxed [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:space-y-1 [&_a]:text-blue-700 [&_a]:underline">
          {children}
        </div>
        <nav aria-label="Juridiska dokument" className="mt-12 pt-6 border-t border-slate-200 flex flex-wrap gap-x-5 gap-y-2 text-sm">
          <Link href="/integritet" className="text-slate-600 hover:text-slate-900">Integritetspolicy</Link>
          <Link href="/villkor" className="text-slate-600 hover:text-slate-900">Användarvillkor</Link>
          <Link href="/abonnemangsvillkor" className="text-slate-600 hover:text-slate-900">Abonnemangsvillkor</Link>
          <Link href="/cookies" className="text-slate-600 hover:text-slate-900">Cookies</Link>
          <Link href="/kontakt" className="text-slate-600 hover:text-slate-900">Kontakt</Link>
        </nav>
      </main>
    </div>
  )
}
