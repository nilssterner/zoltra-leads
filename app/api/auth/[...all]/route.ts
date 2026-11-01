import { toNextJsHandler } from 'better-auth/next-js'
import { auth } from '@/lib/auth'

// Registrering, inloggning, utloggning, verifiering och sessioner.
// /api/auth/gmail och /api/auth/outlook har egna rutter och går före denna.
export const { GET, POST } = toNextJsHandler(auth)
