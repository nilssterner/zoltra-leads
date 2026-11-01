// Härleder sökbranscher från företagsprofilens målgrupp ("Vilka kunder vill du nå?") utan AI-anrop.
// Används som förslag i formuläret och som reserv på servern när användaren inte angett branscher.

const MAX_TERMS = 5

export function suggestIndustries(targetAudience: string | undefined): string {
  const terms = (targetAudience ?? '')
    .replace(/^\s*(t\.ex\.|till exempel|främst|framför allt)\s*/i, '')
    .split(/,|;|\/|&|\n| och | eller | samt /i)
    .map(t => t.trim().replace(/[.…!?]+$/, '').trim())
    .filter(t => t.length > 1)
  // Dubbletter tas bort; användarens första stavning behålls
  const unique = terms.filter((t, i) => terms.findIndex(o => o.toLowerCase() === t.toLowerCase()) === i)
  return unique.slice(0, MAX_TERMS).join(', ')
}
