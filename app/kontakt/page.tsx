import type { Metadata } from 'next'
import LegalLayout, { Section } from '@/components/LegalLayout'

export const metadata: Metadata = { title: 'Kontakt | Zoltra Leads' }

export default function KontaktPage() {
  return (
    <LegalLayout title="Kontakt">
      <Section title="Företagsuppgifter">
        <ul className="!list-none !pl-0">
          <li>Zoltra Handelsbolag</li>
          <li>Organisationsnummer 969804-6092</li>
          <li>Momsregistreringsnummer SE969804609201</li>
          <li>Siguldagatan, 521 40 Falköping, Sverige</li>
        </ul>
      </Section>
      <Section title="E-post">
        <p>
          Frågor om tjänsten, dina personuppgifter eller villkoren skickar du till{' '}
          <a href="mailto:nils@zoltra.se">nils@zoltra.se</a>.
        </p>
      </Section>
    </LegalLayout>
  )
}
