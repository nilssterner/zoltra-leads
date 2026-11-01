export default function Footer() {
  return (
    <footer className="bg-slate-900 text-slate-300 py-10">
      <div className="max-w-5xl mx-auto px-4 sm:px-6 flex flex-col sm:flex-row sm:items-start justify-between gap-6 text-sm">
        <div>
          <p className="font-semibold text-white">Zoltra Handelsbolag</p>
          <p className="mt-1">Org.nr 969804-6092, Falköping</p>
          <p className="mt-1">kontakt@zoltra.se</p>
        </div>
        <nav aria-label="Juridiskt och kontakt" className="flex flex-wrap gap-x-5 gap-y-2">
          <a href="/integritet" className="hover:text-white transition-colors">Integritetspolicy</a>
          <a href="/villkor" className="hover:text-white transition-colors">Användarvillkor</a>
          <a href="/abonnemangsvillkor" className="hover:text-white transition-colors">Abonnemangsvillkor</a>
          <a href="/cookies" className="hover:text-white transition-colors">Cookies</a>
          <a href="/kontakt" className="hover:text-white transition-colors">Kontakt</a>
        </nav>
      </div>
    </footer>
  )
}
