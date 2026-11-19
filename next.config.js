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
// Tillfällig spärr (GDPR etapp 2, tests/suppression-preview.check.ts): ingen next build på Vercel förrän ankaret är
// initierat och verifierat – oavsett byggkommando. Tas bort först när etapp 2 ska driftsättas.
module.exports = (phase) => {
  if (phase === 'phase-production-build' && process.env.VERCEL) {
    throw new Error('[suppression-check] next build är spärrat på Vercel tills GDPR etapp 2 är aktiverad.')
  }
  return nextConfig
}
