// Ikoner (24×24, linjestil) i samma ordning som fördelarna
const ICONS = [
  'M21 21l-4.35-4.35m0 0A7.5 7.5 0 103 10.5a7.5 7.5 0 0013.15 6.15z',
  'M21.75 6.75v10.5a2.25 2.25 0 01-2.25 2.25h-15a2.25 2.25 0 01-2.25-2.25V6.75m19.5 0A2.25 2.25 0 0019.5 4.5h-15a2.25 2.25 0 00-2.25 2.25m19.5 0v.243a2.25 2.25 0 01-1.07 1.916l-7.5 4.615a2.25 2.25 0 01-2.36 0L3.32 8.91a2.25 2.25 0 01-1.07-1.916V6.75',
  'M9 12.75L11.25 15 15 9.75M21 12a9 9 0 11-18 0 9 9 0 0118 0z',
]

const BENEFITS = [
  {
    title: 'Hitta relevanta företag',
    text: 'Sök efter potentiella kunder utifrån bransch, geografiskt område och din målgrupp.',
  },
  {
    title: 'Skapa personliga säljmejl',
    text: 'Få tre olika mejlförslag och välj själv ton, språk och längd.',
  },
  {
    title: 'Håll ordning på dina affärsmöjligheter',
    text: 'Spara företag, följ upp dina kontakter manuellt och behåll överblicken.',
  },
]

export default function Benefits() {
  return (
    <section className="py-16 sm:py-20 bg-slate-50 border-b border-slate-200">
      <div className="max-w-6xl mx-auto px-4 sm:px-6">
        <h2 className="sr-only">Det här får du med Zoltra</h2>
        <ul className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {BENEFITS.map((b, i) => (
            <li key={b.title} className="group rounded-2xl border border-slate-200 bg-white p-6 shadow-card transition hover:border-slate-300 hover:shadow-raised">
              <span aria-hidden="true" className="mb-5 inline-flex h-10 w-10 items-center justify-center rounded-xl bg-slate-900 text-white">
                <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.75}>
                  <path strokeLinecap="round" strokeLinejoin="round" d={ICONS[i]} />
                </svg>
              </span>
              <h3 className="font-semibold text-slate-900 text-base mb-2">{b.title}</h3>
              <p className="text-sm text-slate-600 leading-relaxed">{b.text}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}
