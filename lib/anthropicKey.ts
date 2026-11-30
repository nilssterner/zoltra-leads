/**
 * Om ANTHROPIC_API_KEY finns och inte är tom i den körande miljön. Läses vid varje anrop.
 * Returnerar bara ja/nej – aldrig värdet, delar av det eller längden.
 */
export function anthropicKeyConfigured(): boolean {
  const key = process.env.ANTHROPIC_API_KEY
  return typeof key === 'string' && key.trim().length > 0
}
