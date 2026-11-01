export default function Trust() {
  return (
    <section className="py-16 sm:py-20 bg-slate-50 border-b border-slate-100">
      <div className="max-w-3xl mx-auto px-4 sm:px-6">
        <h2 className="text-2xl sm:text-3xl font-bold text-slate-900 mb-3 text-center">Du har kontrollen</h2>
        <p className="text-slate-600 text-sm sm:text-base text-center mb-8">
          Zoltra skriver förslag, men skickar inget. Du granskar varje mejl och skickar det själv från ditt eget mejlprogram.
        </p>
        <div className="bg-white border border-slate-200 rounded-xl p-5 text-sm text-slate-700 leading-relaxed">
          <p className="font-semibold text-slate-900 mb-1">Viktig information</p>
          <p>
            Zoltra hjälper dig att skapa mejlförslag. Du ansvarar själv för att din kontakt följer gällande regler, inklusive GDPR och marknadsföringslagen. Skicka aldrig massmejl baserat på köpta listor.
          </p>
        </div>
      </div>
    </section>
  )
}
