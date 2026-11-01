import ProductPreview from '@/components/ProductPreview'

export default function Hero() {
  return (
    <section className="bg-white border-b border-slate-100">
      <div className="max-w-5xl mx-auto px-4 sm:px-6 pt-12 pb-14 sm:pt-16 sm:pb-16">
        <div className="max-w-3xl mx-auto text-center">
          <h1 className="text-3xl sm:text-5xl font-bold text-slate-900 leading-tight tracking-tight mb-4">
            Hitta rätt kunder. Skapa bättre första kontakter.
          </h1>
          <p className="text-base sm:text-lg text-slate-600 mb-7 max-w-2xl mx-auto leading-relaxed">
            Zoltra hjälper dig att hitta relevanta företag, förstå deras behov och skriva personliga säljmejl. Allt på ett ställe.
          </p>
          <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
            <a
              href="#app"
              className="w-full sm:w-auto inline-flex items-center justify-center px-6 py-3 rounded-xl bg-slate-900 text-white font-semibold text-sm hover:bg-slate-800 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
            >
              Hitta mina första leads
            </a>
            <a
              href="#demo"
              className="w-full sm:w-auto inline-flex items-center justify-center px-6 py-3 rounded-xl text-slate-700 font-semibold text-sm border border-slate-200 hover:bg-slate-50 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
            >
              Se exempel
            </a>
          </div>
          <p className="mt-5 text-sm text-slate-500">
            Prova gratis med 30 krediter. Du behöver inget betalkort.
          </p>
        </div>
        <ProductPreview />
      </div>
    </section>
  )
}
