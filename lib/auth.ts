import { betterAuth } from 'better-auth'
import { APIError, createAuthMiddleware, isAPIError } from 'better-auth/api'
import { isDisposableEmail } from '@/lib/disposableEmail'
import { Pool } from 'pg'
import { pool, query } from '@/lib/db'
import { sendAuthEmail, verificationEmail, resetPasswordEmail, authEmailAvailable } from '@/lib/mail/authEmail'
import { LEGAL_VERSIONS } from '@/lib/legal'

/** Personlig licens: högst så här många samtidiga inloggningar per konto. Den äldsta loggas ut. */
export const MAX_SESSIONS_PER_USER = 2

// Kontohantering med Better Auth: e-post + lösenord, verifierad e-post krävs för inloggning.
// Kräver BETTER_AUTH_SECRET (minst 32 tecken) och BETTER_AUTH_URL (appens publika adress).
// Tabeller: lib/db/auth-schema.sql och lib/db/billing-schema.sql.

// Better Auth fångar fel från mejlutskicket och svarar ändå att mejlet skickats. Saknas mejltjänsten stoppas därför
// anropen innan något skapas eller utlovas: inga konton, abonnemang eller villkorsrader, och inga falska besked.
const REGISTRATION_UNAVAILABLE = 'Registreringen är tillfälligt stängd eftersom vi inte kan skicka bekräftelsemejl just nu. Försök igen senare.'
const EMAIL_UNAVAILABLE = 'Vi kan inte skicka mejl just nu. Försök igen senare eller kontakta kontakt@zoltra.se.'
const EMAIL_PATHS: Record<string, { code: string; message: string }> = {
  '/sign-up/email': { code: 'REGISTRATION_UNAVAILABLE', message: REGISTRATION_UNAVAILABLE },
  '/request-password-reset': { code: 'EMAIL_UNAVAILABLE', message: EMAIL_UNAVAILABLE },
  '/send-verification-email': { code: 'EMAIL_UNAVAILABLE', message: EMAIL_UNAVAILABLE },
}

/** Produktionsdomänerna som får anropa kontoroutes (utöver originet i baseURL, som Better Auth alltid litar på). */
export const TRUSTED_ORIGINS = ['https://zoltraleads.se', 'https://www.zoltraleads.se']

export const auth = betterAuth({
  appName: 'Zoltra Leads',
  baseURL: process.env.BETTER_AUTH_URL ?? process.env.NEXT_PUBLIC_BASE_URL ?? 'http://localhost:3000',
  // Kanonisk adress är BETTER_AUTH_URL (https://zoltraleads.se); www-domänen godkänns också. Exakta origins, inga jokertecken.
  trustedOrigins: TRUSTED_ORIGINS,
  secret: process.env.BETTER_AUTH_SECRET,
  // Utan DATABASE_URL misslyckas kontoanropen i stället för att falla tillbaka på en minnesdatabas
  database: pool ?? new Pool({ max: 1 }),
  user: { modelName: 'users' },
  session: {
    modelName: 'sessions',
    expiresIn: 60 * 60 * 24 * 30,  // 30 dagar
    updateAge: 60 * 60 * 24,       // förläng högst en gång per dygn
  },
  account: { modelName: 'accounts' },
  verification: { modelName: 'verifications' },
  emailAndPassword: {
    enabled: true,
    requireEmailVerification: true,
    autoSignIn: false,
    minPasswordLength: 8,
    maxPasswordLength: 128,
    // Glömt lösenord: länk via mejl, gäller en timme; alla inloggningar avslutas efter bytet
    resetPasswordTokenExpiresIn: 60 * 60,
    revokeSessionsOnPasswordReset: true,
    sendResetPassword: async ({ user, url }) => {
      await sendAuthEmail(resetPasswordEmail(user.email, url))
    },
  },
  emailVerification: {
    sendOnSignUp: true,
    sendOnSignIn: true,
    autoSignInAfterVerification: true,
    expiresIn: 60 * 60 * 24,
    sendVerificationEmail: async ({ user, url }) => {
      await sendAuthEmail(verificationEmail(user.email, url))
    },
  },
  rateLimit: {
    enabled: true,
    storage: 'database',
    modelName: 'rate_limits',
    window: 60,
    max: 100,
    customRules: {
      '/sign-in/email': { window: 60, max: 5 },
      '/sign-up/email': { window: 60 * 60, max: 5 },
      '/send-verification-email': { window: 60 * 60, max: 3 },
      '/request-password-reset': { window: 60 * 60, max: 3 },
      '/reset-password': { window: 60 * 60, max: 10 },
    },
  },
  advanced: {
    cookiePrefix: 'zoltra',
    useSecureCookies: process.env.NODE_ENV === 'production',
  },
  telemetry: { enabled: false },
  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      const blocked = EMAIL_PATHS[ctx.path]
      if (blocked && !authEmailAvailable()) throw new APIError('SERVICE_UNAVAILABLE', blocked)
    }),
    // Overifierad inloggning utlovar annars en ny verifieringslänk som aldrig skickas (nekas fortfarande med 403)
    after: createAuthMiddleware(async (ctx) => {
      const returned = ctx.context.returned
      if (ctx.path === '/sign-in/email' && !authEmailAvailable() && isAPIError(returned) && returned.body?.code === 'EMAIL_NOT_VERIFIED') {
        throw new APIError('FORBIDDEN', { code: 'EMAIL_UNAVAILABLE', message: 'Din e-postadress är inte bekräftad, och vi kan inte skicka en ny bekräftelselänk just nu. Försök igen senare.' })
      }
    }),
  },
  databaseHooks: {
    session: {
      create: {
        // Personlig licens: logga ut äldre inloggningar utöver de senaste
        after: async (session) => {
          await query(
            `DELETE FROM sessions WHERE "userId" = $1 AND id NOT IN (
               SELECT id FROM sessions WHERE "userId" = $1 ORDER BY "createdAt" DESC, id DESC LIMIT $2)`,
            [session.userId, MAX_SESSIONS_PER_USER]
          ).catch(err => console.error('[zoltra] Kunde inte begränsa inloggningar:', err))
        },
      },
    },
    user: {
      create: {
        // Tillfälliga e-postadresser kan inte användas (skydd mot upprepade gratiskrediter)
        before: async (user) => {
          if (isDisposableEmail(user.email)) {
            throw new APIError('BAD_REQUEST', { code: 'DISPOSABLE_EMAIL', message: 'Tillfälliga e-postadresser kan inte användas. Registrera dig med din vanliga e-postadress.' })
          }
          return { data: user }
        },
        // Varje nytt konto får Free-plan. Planen kan bara ändras på servern (senare via Stripe).
        after: async (user) => {
          await query(
            'INSERT INTO subscriptions (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING',
            [user.id]
          ).catch(err => console.error('[zoltra] Kunde inte skapa Free-abonnemang:', err))
          // Dokumentera vilka versioner av användarvillkor och integritetspolicy som gällde vid registreringen
          await query(
            `INSERT INTO terms_acceptances (user_id, document, version) VALUES ($1, 'villkor', $2), ($1, 'integritet', $3)
             ON CONFLICT DO NOTHING`,
            [user.id, LEGAL_VERSIONS.villkor, LEGAL_VERSIONS.integritet]
          ).catch(err => console.error('[zoltra] Kunde inte spara godkänd villkorsversion:', err))
        },
      },
    },
  },
})
