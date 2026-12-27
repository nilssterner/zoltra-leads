# Personuppgiftsbiträdesavtal – UTKAST (inte gällande, kräver juristens godkännande)

Utgår från juristens preliminära bedömning: kunden är personuppgiftsansvarig för sina **sparade leads** och sin
**mejlhistorik**; Zoltra är personuppgiftsansvarig för insamlingen och **sökfunktionen** (sökresultat,
kontaktuppslag, sökhistorik, spärrar och invändningar). Hakparenteser = uppgift som ska fyllas i eller bekräftas.

## 1. Parter och bakgrund
Kunden (personuppgiftsansvarig) och Zoltra Handelsbolag, org.nr 969804-6092 (personuppgiftsbiträde). Avtalet är en
bilaga till användarvillkoren och gäller så länge kunden har ett konto.

## 2. Föremål, art och ändamål (artikel 28.3)
- **Behandling:** lagring och visning av kundens sparade leads (företag och kontaktuppgifter, status, anteckningar,
  uppföljning) och kundens mejlhistorik (formulärdata, genererade och redigerade mejlförslag), samt AI-bearbetning av
  kundens egna uppgifter för att skriva mejlförslag.
- **Ändamål:** att tillhandahålla tjänstens funktioner för pipeline och mejlförslag åt kunden.
- **Kategorier av registrerade:** kontaktpersoner hos kundens potentiella kunder; kundens egna användare.
- **Typer av uppgifter:** namn på företag och ibland personer, e-postadress, telefonnummer, webbplats, adress,
  bransch, kundens anteckningar.
- **Varaktighet:** så länge kontot finns. Uppgifter från SCB:s företagsregister tas bort senast 28 dagar efter att de
  först sparades.

## 3. Instruktioner
Zoltra behandlar uppgifterna bara enligt kundens dokumenterade instruktioner, som består av avtalet, villkoren och
kundens användning av tjänstens funktioner. Zoltra informerar kunden om en instruktion strider mot dataskyddsreglerna.

## 4. Sekretess och säkerhet (artikel 32)
Behörighet bara för Zoltras ägare/administratör. Tekniska åtgärder: krypterad överföring (HTTPS, HSTS), åtkomst bara
efter inloggning med lösenord (lagras som hash), sessioner med begränsad livslängd, hastighetsbegränsning,
driftloggar utan personuppgifter och säkerhetsheaders. [Kunden kan begära en mer detaljerad beskrivning.]

## 5. Underbiträden
Kunden lämnar ett allmänt förhandstillstånd för underbiträdena i `docs/juristpaket/leverantorer.md` (Vercel, Neon,
Anthropic och Resend; [bekräfta om Stripe ska anges]). Zoltra informerar om planerade ändringar [30] dagar i förväg och
kunden kan invända. [Överföringsmekanism per underbiträde – se leverantörslistan, ej verifierad.]

## 6. Bistånd
Zoltra bistår kunden med att besvara begäranden från registrerade (bland annat genom exporten och raderingen i
tjänsten) och med säkerhet, incidentanmälan och konsekvensbedömning i skälig omfattning.

## 7. Personuppgiftsincidenter
Zoltra underrättar kunden utan onödigt dröjsmål, senast [inom 48 timmar], efter att ha fått kännedom om en incident
som påverkar kundens uppgifter.

## 8. Radering och återlämnande
När kontot raderas tas kundens sparade leads och mejlhistorik bort direkt. Kunden kan före raderingen ladda ner en kopia
(uppgifter från SCB:s register ingår inte). Kopior i databasens återställningshistorik finns kvar i högst [sex timmar].

## 9. Revision
Zoltra tillhandahåller den information som behövs för att visa att avtalet följs och möjliggör granskning [efter
skriftlig begäran, högst en gång per år, på kundens bekostnad].

## 10. Ansvar och tvist
[Ansvarsbegränsning och tillämplig lag – samordnas med användarvillkoren.]

---
**Teknik efter godkännande:** hänvisning från `/villkor`, ny version i `lib/legal.ts` och godkännande vid registrering
och köp (`terms_acceptances`). Inget är aktiverat i dag.
