import Logo from '@/components/Logo'

const LINKS = [
  { href: '/integritet', label: 'Integritetspolicy' },
  { href: '/villkor', label: 'Användarvillkor' },
  { href: '/abonnemangsvillkor', label: 'Abonnemangsvillkor' },
  { href: '/cookies', label: 'Cookies' },
  { href: '/kontakt', label: 'Kontakt' },
]

export default function Footer() {
  return (
    <footer className="bg-slate-950 text-slate-400">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 pt-14 pb-8 text-sm">
        <div className="flex flex-col md:flex-row md:items-start justify-between gap-10">
          <div className="max-w-sm">
            <a href="/" className="inline-block rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-white">
              <Logo inverted />
            </a>
            <p className="mt-4 leading-relaxed">
              Hitta relevanta företag och skriv personliga säljmejl. Du granskar och skickar alltid själv.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-8 sm:gap-16">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-300 mb-3">Företaget</p>
              <p className="font-medium text-white">Zoltra Handelsbolag</p>
              <p className="mt-1">Org.nr 969804-6092 · Momsreg.nr SE969804609201</p>
              <p className="mt-1">Siguldagatan, 521 40 Falköping, Sverige</p>
              <p className="mt-1">nils@zoltra.se</p>
            </div>
            <nav aria-label="Juridiskt och kontakt">
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-300 mb-3">Information</p>
              <ul className="space-y-2">
                {LINKS.map(l => (
                  <li key={l.href}>
                    <a href={l.href} className="hover:text-white transition-colors focus:outline-none focus-visible:text-white focus-visible:underline">{l.label}</a>
                  </li>
                ))}
              </ul>
            </nav>
          </div>
        </div>
        <div className="mt-12 border-t border-slate-800 pt-6 text-xs">
          © {new Date().getFullYear()} Zoltra Handelsbolag
        </div>
      </div>
    </footer>
  )
}
