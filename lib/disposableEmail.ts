// Kända tjänster för tillfälliga e-postadresser (engångsadresser). Konton med sådana adresser skulle kunna
// användas för att ta ut gratiskrediter gång på gång. Listan är medvetet kort och träffar inte vanliga adresser.
const DISPOSABLE_DOMAINS = new Set([
  'mailinator.com', 'guerrillamail.com', 'guerrillamail.net', 'guerrillamail.org', 'guerrillamailblock.com', 'sharklasers.com',
  'grr.la', 'yopmail.com', 'yopmail.net', '10minutemail.com', '10minutemail.net', 'temp-mail.org', 'tempmail.com',
  'tempmail.net', 'tempmailo.com', 'temp-mail.io', 'trashmail.com', 'trashmail.de', 'getnada.com', 'nada.email',
  'dispostable.com', 'maildrop.cc', 'throwawaymail.com', 'fakeinbox.com', 'mintemail.com', 'emailondeck.com',
  'mohmal.com', 'burnermail.io', 'mailnesia.com', 'spamgourmet.com', 'moakt.com', 'mailcatch.com', 'mytemp.email',
  'tempinbox.com', 'getairmail.com', 'discard.email', 'spambox.us', 'mail.tm', 'inboxkitten.com', 'emailfake.com',
])

export function isDisposableEmail(email: string): boolean {
  const domain = email.trim().toLowerCase().split('@')[1] ?? ''
  const parts = domain.split('.')
  // Även underdomäner, t.ex. x.mailinator.com
  return parts.some((_, i) => DISPOSABLE_DOMAINS.has(parts.slice(i).join('.')))
}
