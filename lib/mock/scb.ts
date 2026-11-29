// Testdata för SCB:s företagsregister i samma format som API v1 (OpenAPI-specifikationen).
// Används i lokalt testläge och i automatiska tester. Koder och företag är PÅHITTADE testvärden,
// inte verkliga SNI-koder eller företag.

type Row = Record<string, unknown>

const KOMMUNER = [
  { kod: '1480', klartext: 'Göteborg' },
  { kod: '1499', klartext: 'Falköping' },
  { kod: '0180', klartext: 'Stockholm' },
  { kod: '1496', klartext: 'Skövde' },
]

const NARINGSGRENAR = [
  { kod: '56110', klartext: 'Restaurangverksamhet (testdata)' },
  { kod: '56301', klartext: 'Caféverksamhet (testdata)' },
  { kod: '47110', klartext: 'Livsmedelshandel (testdata)' },
  { kod: '55101', klartext: 'Hotellverksamhet med restaurangrörelse (testdata)' },
]

const ANSTKL_KODER = ['Uppgift saknas', '0 anställda', '1-4 anställda', '5-9 anställda', '10-19 anställda', '20-49 anställda', '50-99 anställda',
  '100-199 anställda', '200-499 anställda', '500-999 anställda', '1000-1499 anställda', '1500-1999 anställda', '2000-2999 anställda',
  '3000-3999 anställda', '4000-4999 anställda', '5000-9999 anställda', '10000- anställda']

// SCB:s verkliga spärrkoder (kontrollerade 2026-11-29), med testdatamärkning i klartexten
const SPARRKODER: Record<string, { kod: number; klartext: string }[]> = {
  reklamsparrtypkoder: [{ kod: 1, klartext: 'Tar emot reklam (testdata)' }, { kod: 2, klartext: 'Har frånsagt sig reklam (testdata)' }],
  telefonsparrtypkoder: [
    { kod: 1, klartext: 'Ej telefonnummerspärrat (testdata)' }, { kod: 2, klartext: 'Telefonnummerspärr telemarketing (testdata)' },
    { kod: 3, klartext: 'Nix-telefon (testdata)' },
  ],
  epostsparrtypkoder: [{ kod: 1, klartext: 'Ej epostspärrat (testdata)' }, { kod: 2, klartext: 'Epostspärrat (testdata)' }],
}

const ae = (cfarNr: number, peOrgNr: string, ben: string, sni: string, extra: Row = {}): Row => ({
  cfarNr, peOrgNr, ben,
  primarNaringsgren: { rangordning: 1, naringsgren: sni, andelProcent: 100, avdelningsKod: 'I' },
  postAdress: { gatuAdress: 'Box 1', coAdress: '', postNr: '41101', postOrt: 'GÖTEBORG' },
  belagenhetsadress: { lan: '14', kommun: '1480', bGatuAdress: `Testgatan ${cfarNr % 100}`, bPostNr: '411 01', bPostOrt: 'Göteborg' },
  aeStat: '1', anstKl: '3', reklamSparrTyp: 1, telefonSparrTyp: 1, epostSparrTyp: 1,
  ...extra,
})

const GOTEBORG_PAGE_1 = [
  ae(1001, '165560000001', 'Restaurang Hamnen (testdata)', '56110', { anstKl: '5' }),
  ae(1002, '169690000002', 'Café Kvarnen (testdata)', '56301', { anstKl: '2' }),
  ae(1003, '198001011234', 'Anna Andersson (testdata)', '56110'), // enskild näringsidkare
  ae(1004, '165560000004', 'Reklamspärrad Krog (testdata)', '56110', { reklamSparrTyp: 2 }),
  ae(1005, '165560000005', 'Bistro Telefonspärr (testdata)', '56110', { telefonSparrTyp: 2 }),
  ae(1006, '165560000006', 'Livs Hörnet (testdata)', '47110'),
]
const GOTEBORG_PAGE_2 = [
  ae(1001, '165560000001', 'Restaurang Hamnen (testdata)', '56110', { anstKl: '5' }), // dubblett
  ae(1007, '165560000007', '', '56110'), // saknar benämning
  ae(1008, '165560000008', 'Nedlagd Restaurang (testdata)', '56110', { aeStat: '9' }), // ej verksam
]

// Falköping och grannkommunen Skövde (ca 30 km) – för sökning med radie
const OTHER_KOMMUNER = [
  ae(1101, '165560001101', 'Falköpings Krog (testdata)', '56110', { belagenhetsadress: { lan: '14', kommun: '1499', bGatuAdress: 'Storgatan 1', bPostNr: '521 41', bPostOrt: 'Falköping' } }),
  // Samma företag: ett arbetsställe på annan adress och en exakt dubblett (samma adress)
  ae(1102, '165560001101', 'Falköpings Krog Stationen (testdata)', '56110', { belagenhetsadress: { lan: '14', kommun: '1499', bGatuAdress: 'Stationsgatan 2', bPostNr: '521 42', bPostOrt: 'Falköping' } }),
  ae(1103, '165560001101', 'Falköpings Krog (testdata)', '56110', { belagenhetsadress: { lan: '14', kommun: '1499', bGatuAdress: 'STORGATAN 1', bPostNr: '52141', bPostOrt: 'Falköping' } }),
  ae(1201, '165560001201', 'Skövde Restaurang (testdata)', '56110', { anstKl: '5', belagenhetsadress: { lan: '14', kommun: '1496', bGatuAdress: 'Hertig Johans torg 1', bPostNr: '541 30', bPostOrt: 'Skövde' } }),
]

const FULL: Record<number, Row> = {
  1001: { tel: '031-100 10 01', epost: 'info@hamnen.example' },
  1002: { epost: 'kontakt@kvarnen.example' }, // saknar telefon
  1005: { tel: '031-100 10 05', epost: 'bistro@telefonsparr.example' },
  1007: { tel: '', epost: 'inte-en-adress' },
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': status < 400 ? 'application/json' : 'application/problem+json' },
  })
}

const notFound = () => json({ title: 'Not Found', status: 404 }, 404)

/** Svar för en sökväg relativt https://apiafr.scb.se/v1 (t.ex. "/arbetsstallen/kommun/1480?limit=5000"). */
export function mockScbResponse(pathWithQuery: string): Response {
  const [path, query = ''] = pathWithQuery.split('?')
  const params = new URLSearchParams(query)
  const all = [...GOTEBORG_PAGE_1, ...GOTEBORG_PAGE_2, ...OTHER_KOMMUNER]

  switch (path) {
    case '/kodtabeller/kommunkoder': return json(KOMMUNER)
    case '/kodtabeller/naringsgrenkoder': return json(NARINGSGRENAR)
    case '/kodtabeller/reklamsparrtypkoder':
    case '/kodtabeller/telefonsparrtypkoder':
    case '/kodtabeller/epostsparrtypkoder': return json(SPARRKODER[path.slice('/kodtabeller/'.length)])
    // Samma koder som SCB:s kodtabell (kontrollerad 2026-11-10), med testdatamärkning i klartexten
    case '/kodtabeller/anstklkoder': return json(ANSTKL_KODER.map((klartext, kod) => ({ kod, klartext: `${klartext} (testdata)` })))
    case '/api-info': return json({ apiNamn: 'AFR API (testdata)', senasteUppdateringsDatum: '2026-10-28T03:03:47Z' })
    case '/kodtabeller/aestatkoder': return json([{ kod: 1, klartext: 'Är verksam (testdata)' }, { kod: 9, klartext: 'Är ej längre verksam (testdata)' }])
  }

  let m = path.match(/^\/arbetsstallen\/kommun\/([^/]+)(\/count)?$/)
  if (m) {
    const rows = all.filter(r => (r.belagenhetsadress as { kommun: string }).kommun === m![1])
    if (m[2]) return json({ count: rows.length, path })
    if (m[1] !== '1480') return json({ pagination: { nextCursorId: null, limit: 5000, hasMore: false }, arbetsstallen: rows })
    return params.get('cursorId') === '2'
      ? json({ pagination: { nextCursorId: null, limit: 5000, hasMore: false }, arbetsstallen: GOTEBORG_PAGE_2 })
      : json({ pagination: { nextCursorId: 2, limit: 5000, hasMore: true }, arbetsstallen: GOTEBORG_PAGE_1 })
  }

  m = path.match(/^\/arbetsstallen\/naringsgren\/([^/]+)(\/count)?$/)
  if (m) {
    const rows = all.filter(r => (r.primarNaringsgren as { naringsgren: string }).naringsgren === m![1])
    if (m[2]) return json({ count: 100_000 + rows.length, path }) // stora nationella listor → kommunfilter väljs
    return json({ pagination: { nextCursorId: null, limit: 5000, hasMore: false }, arbetsstallen: rows })
  }

  // Uppslag utan /full (omkontrollen av spärrar): samma uppgifter men utan telefon och e-post
  m = path.match(/^\/arbetsstallen\/(\d+)$/)
  if (m) {
    const base = all.find(r => r.cfarNr === Number(m![1]))
    return base ? json(base) : notFound()
  }

  m = path.match(/^\/arbetsstallen\/(\d+)\/full$/)
  if (m) {
    const base = all.find(r => r.cfarNr === Number(m![1]))
    if (!base) return notFound()
    const { primarNaringsgren, aeStat, anstKl, ...rest } = base
    return json({ ...rest, aeStat: Number(aeStat), anstKl: Number(anstKl), naringsgrenar: [primarNaringsgren], ...FULL[base.cfarNr as number] })
  }

  m = path.match(/^\/juridiskaenheter\/([^/]+)$/)
  if (m) {
    return m[1] === '165560000007'
      ? json({ peOrgNr: m[1], orgNr: '5560000007', namn: 'Namnlösa Restaurangen AB (testdata)', jurform: '49' })
      : notFound()
  }

  return notFound()
}
