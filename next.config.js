/** @type {import('next').NextConfig} */
const nextConfig = {
  // Lokala byggkontroller (npm run build:check) skriver till en egen katalog så att de
  // aldrig skriver över .next medan `next dev` körs. Standard (.next) gäller annars, t.ex. på Vercel.
  distDir: process.env.NEXT_DIST_DIR || '.next',
  // next/image används inte. Bildoptimeringen (/_next/image) stängs av: den har kända sårbarheter
  // i Next 14 som bara är rättade i 15.5+.
  images: { unoptimized: true },
  poweredByHeader: false,
  async headers() {
    return [{
      source: '/:path*',
      headers: [
        { key: 'X-Frame-Options', value: 'DENY' },
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
      ],
    }]
  },
}
// Tillfällig spärr (GDPR etapp 2, tests/suppression-preview.check.ts): next build på Vercel bara för Preview av
// stripe-preview (där byggkontrollen först kräver verify ok) – oavsett byggkommando. Production och andra grenar
// spärras. Tas bort först när etapp 2 ska driftsättas i Production.
// Production (main) byggs först när lib/launch-gate.json aktiverar lanseringen; byggkontrollen kräver dessutom verify ok.
module.exports = (phase) => {
  const previewBranch = process.env.VERCEL_ENV === 'preview' && process.env.VERCEL_GIT_COMMIT_REF === 'stripe-preview'
  const productionMain = process.env.VERCEL_ENV === 'production' && process.env.VERCEL_GIT_COMMIT_REF === 'main'
    && require('./lib/launch-gate.json').productionEnabled === true
  if (phase === 'phase-production-build' && process.env.VERCEL && !previewBranch && !productionMain) {
    throw new Error('[suppression-check] next build är spärrat på Vercel utom för Preview av stripe-preview.')
  }
  return nextConfig
}
