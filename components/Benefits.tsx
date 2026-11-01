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
    <section className="py-12 sm:py-14 bg-slate-50 border-b border-slate-100">
      <div className="max-w-5xl mx-auto px-4 sm:px-6">
        <h2 className="sr-only">Det här får du med Zoltra</h2>
        <ul className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {BENEFITS.map(b => (
            <li key={b.title} className="rounded-xl border border-slate-200 bg-white p-5">
              <h3 className="font-semibold text-slate-900 text-base mb-1.5">{b.title}</h3>
              <p className="text-sm text-slate-600 leading-relaxed">{b.text}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}
