// Aktuell tid för tidsstyrda regler (t.ex. introduktionserbjudandets sista dag). Systemtiden om inte ett test har
// ställt klockan.
let fixed: number | null = null

export const nowMs = (): number => fixed ?? Date.now()

/** Endast för tester: ställ klockan (null = systemtiden). */
export function setNowForTests(ms: number | null) { fixed = ms }
