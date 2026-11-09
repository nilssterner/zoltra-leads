const STEPS = [
  {
    n: '1',
    title: 'Beskriv ditt företag',
    text: 'Ange vad du säljer och vilka kunder du vill nå. Uppgifterna sparas till nästa gång du loggar in.',
  },
  {
    n: '2',
    title: 'Hitta potentiella kunder',
    text: 'Zoltra söker i SCB:s företagsregister efter företag i den kommun och de branscher du väljer.',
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
    <section className="py-16 sm:py-24 bg-white border-b border-slate-200">
      <div className="max-w-6xl mx-auto px-4 sm:px-6">
        <div className="max-w-2xl mx-auto text-center mb-12">
          <p className="text-xs font-semibold uppercase tracking-wider text-accent-700 mb-3">Arbetsflödet</p>
          <h2 className="text-3xl sm:text-4xl font-bold text-slate-900 tracking-tight mb-3">Så fungerar det</h2>
          <p className="text-slate-600 text-base">Fyra steg från företagsprofil till färdigt mejlförslag.</p>
        </div>
        <ol className="relative grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {/* Linje som binder ihop stegen på bred skärm */}
          <span aria-hidden="true" className="hidden lg:block absolute left-[12.5%] right-[12.5%] top-[2.625rem] h-px bg-slate-300" />
          {STEPS.map(step => (
            <li key={step.n} className="relative rounded-2xl border border-slate-200 bg-white p-6 shadow-card">
              <span className="relative z-10 mb-5 flex h-9 w-9 items-center justify-center rounded-full bg-slate-900 text-sm font-semibold text-white ring-4 ring-white">
                {step.n}
              </span>
              <h3 className="font-semibold text-slate-900 text-base mb-2">{step.title}</h3>
              <p className="text-sm text-slate-600 leading-relaxed">{step.text}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  )
}
