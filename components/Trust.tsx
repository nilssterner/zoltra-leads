const PRINCIPLES = [
  { title: 'Förslag, inte utskick', text: 'Zoltra skickar inga mejl. Du kopierar förslaget till ditt eget mejlprogram.' },
  { title: 'Du granskar varje mejl', text: 'Välj förslag, redigera fritt och bestäm själv vad som skickas.' },
  { title: 'Uppgifter med källa', text: 'Företagsuppgifterna kommer från SCB:s företagsregister och märks med källa.' },
]

export default function Trust() {
  return (
    <section className="py-16 sm:py-24 bg-slate-900 text-slate-300">
      <div className="max-w-6xl mx-auto px-4 sm:px-6">
        <div className="grid grid-cols-1 lg:grid-cols-5 gap-10 lg:gap-14 items-start">
          <div className="lg:col-span-2">
            <p className="text-xs font-semibold uppercase tracking-wider text-accent-400 mb-3">Ansvarsfull kontakt</p>
            <h2 className="text-3xl sm:text-4xl font-bold text-white tracking-tight mb-4">Du har kontrollen</h2>
            <p className="text-base leading-relaxed mb-8">
              Zoltra skriver förslag, men skickar inget. Du granskar varje mejl och skickar det själv från ditt eget mejlprogram.
            </p>
            <div className="flex flex-col sm:flex-row gap-3">
              <a
                href="#app"
                className="inline-flex items-center justify-center px-6 py-3 rounded-xl bg-white text-slate-900 font-semibold text-sm hover:bg-slate-100 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-slate-900"
              >
                Hitta mina första leads
              </a>
              <a
                href="#pris"
                className="inline-flex items-center justify-center px-6 py-3 rounded-xl border border-slate-700 text-white font-semibold text-sm hover:border-slate-500 hover:bg-slate-800 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-slate-900"
              >
                Se planer och priser
              </a>
            </div>
          </div>
          <div className="lg:col-span-3 space-y-4">
            <ul className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {PRINCIPLES.map(p => (
                <li key={p.title} className="rounded-xl border border-slate-800 bg-slate-800/50 p-5">
                  <p className="font-semibold text-white text-sm mb-1.5">{p.title}</p>
                  <p className="text-sm leading-relaxed text-slate-300">{p.text}</p>
                </li>
              ))}
            </ul>
            <div className="rounded-xl border border-slate-700 bg-slate-950/40 p-5 text-sm leading-relaxed">
              <p className="font-semibold text-white mb-1">Viktig information</p>
              <p>
                Zoltra hjälper dig att skapa mejlförslag. Du ansvarar själv för att din kontakt följer gällande regler, inklusive GDPR och marknadsföringslagen. Skicka aldrig massmejl baserat på köpta listor.
              </p>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
