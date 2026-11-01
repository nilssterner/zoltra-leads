const STEPS = [
  {
    n: '1',
    title: 'Beskriv ditt företag',
    text: 'Ange vad du säljer och vilka kunder du vill nå. Uppgifterna sparas till nästa gång du loggar in.',
  },
  {
    n: '2',
    title: 'Hitta potentiella kunder',
    text: 'Zoltra söker bland företag i den ort du väljer och gör en relevansbedömning utifrån din målgrupp.',
  },
  {
    n: '3',
    title: 'Få tre mejlförslag',
    text: 'Du får tre olika förslag som bygger på uppgifterna om ditt företag och det företag du har valt.',
  },
  {
    n: '4',
    title: 'Granska och skicka själv',
    text: 'Välj ett förslag, redigera det och skicka det från ditt eget mejlprogram.',
  },
]

export default function HowItWorks() {
  return (
    <section className="py-16 sm:py-20 bg-white border-b border-slate-100">
      <div className="max-w-4xl mx-auto px-4 sm:px-6">
        <div className="text-center mb-10">
          <h2 className="text-2xl sm:text-3xl font-bold text-slate-900 mb-3">Så fungerar det</h2>
          <p className="text-slate-600 text-sm sm:text-base">Fyra steg från företagsprofil till färdigt mejlförslag.</p>
        </div>
        <ol className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {STEPS.map(step => (
            <li key={step.n} className="bg-white rounded-xl p-5 border border-slate-200">
              <div className="flex items-center gap-3 mb-2">
                <span className="w-7 h-7 rounded-full border border-slate-300 text-slate-700 flex items-center justify-center font-semibold text-xs flex-shrink-0">
                  {step.n}
                </span>
                <h3 className="font-semibold text-slate-900 text-sm">{step.title}</h3>
              </div>
              <p className="text-sm text-slate-600 leading-relaxed">{step.text}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  )
}
