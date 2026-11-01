// Säker felloggning: feltyp, HTTP-status och ett kort meddelande – aldrig AI-svar, formulärdata eller nycklar.
// SyntaxError från JSON.parse innehåller utdrag ur texten som tolkades och loggas därför utan meddelande.
export function safeError(err: unknown): Record<string, unknown> {
  const e = err as { name?: string; message?: string; status?: number; statusCode?: number; code?: string; type?: string }
  return {
    name: e?.name,
    status: e?.status ?? e?.statusCode,
    code: e?.code ?? e?.type,
    message: e?.name === 'SyntaxError' ? undefined : String(e?.message ?? '').slice(0, 200),
  }
}
