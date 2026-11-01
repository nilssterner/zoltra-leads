import type { Metadata } from 'next'
import LegalLayout, { Section } from '@/components/LegalLayout'

export const metadata: Metadata = { title: 'Cookies | Zoltra Leads' }

const COOKIES = [
  {
    name: 'zoltra.session_token (på https: __Secure-zoltra.session_token)',
    purpose: 'Håller dig inloggad och kopplar dina förfrågningar till ditt konto. Sätts när du loggar in eller bekräftar din e-postadress. Kan inte läsas av skript på sidan och skickas inte med förfrågningar som startas från andra webbplatser.',
    duration: 'Högst 30 dagar, eller tills du loggar ut eller raderar ditt konto.',
  },
]

export default function CookiesPage() {
  return (
    <LegalLayout title="Cookies">
      <Section title="Vilka cookies vi använder">
        <p>
          Zoltra använder endast cookies som är nödvändiga för att tjänsten ska fungera. Därför frågar vi inte om samtycke.
          Vi använder inga cookies för statistik eller marknadsföring, och inga cookies från andra företag.
        </p>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm border border-slate-200 bg-white">
            <thead className="bg-slate-50">
              <tr>
                <th scope="col" className="px-3 py-2 font-semibold text-slate-900">Namn</th>
                <th scope="col" className="px-3 py-2 font-semibold text-slate-900">Syfte</th>
                <th scope="col" className="px-3 py-2 font-semibold text-slate-900">Giltighet</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {COOKIES.map(c => (
                <tr key={c.name}>
                  <td className="px-3 py-2 font-mono text-xs break-all">{c.name}</td>
                  <td className="px-3 py-2">{c.purpose}</td>
                  <td className="px-3 py-2">{c.duration}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section title="Annan lagring i webbläsaren">
        <p>
          Zoltra sparar inget i webbläsarens lokala lagring. Historik, inställningar och sparade leads sparas på ditt konto.
        </p>
        <p>
          Äldre versioner av Zoltra sparade cookien zoltra_quota och historik i webbläsarens lokala lagring. Båda tas bort
          automatiskt när du använder Zoltra.
        </p>
      </Section>

      <Section title="Så tar du bort cookies">
        <p>
          Du kan ta bort cookies i webbläsarens inställningar. Om du tar bort inloggningscookien loggas du ut.
        </p>
      </Section>
    </LegalLayout>
  )
}
