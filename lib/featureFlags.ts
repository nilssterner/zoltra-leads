// Funktionsflaggor utan serverberoenden (kan importeras i klientkomponenter). Se lib/features.ts.
// Gmail/Outlook (OAuth, utskick, uppföljningar och svarskontroll) ingår inte i första lanseringen. Avsiktligt
// hårdkodat (inte en miljövariabel): ska inte aktiveras förrän OAuth-tokens krypteras.
export const MAIL_INTEGRATIONS_ENABLED = false
