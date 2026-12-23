'use client'
import { useEffect, useRef } from 'react'
import './globals.css'

// Sista felgränsen (Next.js 14): ersätter rotlayouten vid oväntade renderingsfel och måste därför ha egna <html> och
// <body>. Visar aldrig felets meddelande, stack eller digest – de kan innehålla tekniska detaljer. Felet loggas redan
// på servern (Vercels loggar) när det uppstår där.
export default function GlobalError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const headingRef = useRef<HTMLHeadingElement>(null)
  // Fokus till rubriken så att skärmläsare och tangentbord börjar vid felmeddelandet
  useEffect(() => { headingRef.current?.focus() }, [])

  return (
    <html lang="sv">
      <body className="min-h-screen bg-slate-50 text-slate-900">
        <main className="min-h-screen flex items-center justify-center px-4 py-12">
          <section role="alert" aria-labelledby="global-error-title" className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            <h1 id="global-error-title" ref={headingRef} tabIndex={-1} className="text-xl font-bold focus:outline-none">
              Något gick fel
            </h1>
            <p className="mt-2 text-sm text-slate-700">
              Sidan kunde inte visas på grund av ett tillfälligt fel. Försök igen, eller gå tillbaka till startsidan.
              Kvarstår problemet kan du kontakta oss på nils@zoltra.se.
            </p>
            <div className="mt-5 flex flex-col gap-2 sm:flex-row">
              <button
                type="button"
                onClick={() => reset()}
                className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-blue-600 px-5 text-sm font-semibold text-white hover:bg-blue-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
              >
                Försök igen
              </button>
              {/* Vanlig länk (inte next/link): laddar om sidan helt om klientens tillstånd är trasigt */}
              <a
                href="/"
                className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-slate-300 px-5 text-sm font-semibold text-slate-700 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
              >
                Till startsidan
              </a>
            </div>
          </section>
        </main>
      </body>
    </html>
  )
}
