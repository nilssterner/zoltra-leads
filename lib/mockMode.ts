// Externa tjänster (Google Places, Claude) i lokal utveckling:
// - `next dev` använder ALLTID testdata (lib/mock/external.ts) som standard.
// - Riktiga anrop lokalt kräver uttryckligen ZOLTRA_LIVE_TEST=1 (och att ZOLTRA_MOCK_EXTERNAL inte är 1).
//   Då gäller låga kostnadstak (se lib/costCaps.ts).
// I ett produktionsbygge är NODE_ENV alltid 'production' och tjänsterna anropas på riktigt.
// På Vercel gäller aldrig testdata eller lokalt testläge.

/** `next dev` på den egna datorn. Systemmejl skickas då aldrig, oavsett testläge. */
export const isLocalDevelopment = () => process.env.NODE_ENV === 'development' && !process.env.VERCEL

export function isLiveTestMode(): boolean {
  return isLocalDevelopment() && process.env.ZOLTRA_LIVE_TEST === '1' && process.env.ZOLTRA_MOCK_EXTERNAL !== '1'
}

export function isMockMode(): boolean {
  return isLocalDevelopment() && !isLiveTestMode()
}
