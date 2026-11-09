import ProductPreview from '@/components/ProductPreview'

const TRUST_POINTS = [
  'Inga automatiska utskick',
  'Du granskar alltid innan du skickar',
  'Företagsdata från SCB',
]

function CheckIcon() {
  return (
    <svg aria-hidden="true" className="h-4 w-4 flex-shrink-0 text-slate-900" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.25}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
    </svg>
  )
}

export default function Hero() {
  return (
    <section className="relative overflow-hidden bg-white border-b border-slate-200">
      {/* Diskret rutnät som tonar ut mot sidorna */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-[560px] bg-[linear-gradient(to_right,#EDEFF3_1px,transparent_1px),linear-gradient(to_bottom,#EDEFF3_1px,transparent_1px)] bg-[size:48px_48px] [mask-image:radial-gradient(ellipse_70%_60%_at_50%_0%,#000_40%,transparent_100%)]"
      />
      <div className="relative max-w-6xl mx-auto px-4 sm:px-6 pt-14 pb-16 sm:pt-20 sm:pb-20">
        <div className="max-w-3xl mx-auto text-center">
          <p className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-medium text-slate-600 shadow-card mb-6">
            <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-accent-500" />
            För svenska företag som säljer till andra företag
          </p>
          <h1 className="text-4xl sm:text-6xl font-bold text-slate-900 leading-[1.08] tracking-[-0.03em] mb-5">
            Hitta rätt kunder. <span className="text-slate-500">Skapa bättre första kontakter.</span>
          </h1>
          <p className="text-base sm:text-lg text-slate-600 mb-8 max-w-2xl mx-auto leading-relaxed">
            Zoltra hjälper dig att hitta relevanta företag, förstå deras behov och skriva personliga säljmejl. Allt på ett ställe.
          </p>
          <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
            <a
              href="#app"
              className="w-full sm:w-auto inline-flex items-center justify-center px-7 py-3.5 rounded-xl bg-slate-900 text-white font-semibold text-[15px] shadow-raised hover:bg-slate-800 active:bg-slate-950 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
            >
              Hitta mina första leads
            </a>
            <a
              href="#demo"
              className="w-full sm:w-auto inline-flex items-center justify-center px-7 py-3.5 rounded-xl bg-white text-slate-800 font-semibold text-[15px] border border-slate-300 shadow-card hover:border-slate-400 hover:bg-slate-50 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
            >
              Se exempel
            </a>
          </div>
          <p className="mt-5 text-sm text-slate-500">
            Prova gratis med 30 krediter. Du behöver inget betalkort.
          </p>
          <ul className="mt-8 flex flex-wrap items-center justify-center gap-x-6 gap-y-2.5 border-t border-slate-200 pt-6 text-sm font-medium text-slate-700">
            {TRUST_POINTS.map(point => (
              <li key={point} className="inline-flex items-center gap-2">
                <CheckIcon />
                {point}
              </li>
            ))}
          </ul>
        </div>
        <ProductPreview />
      </div>
    </section>
  )
}
