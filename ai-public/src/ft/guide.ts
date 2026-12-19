// 공항 안내 데이터(라운지·흡연실·교통·입국신고·주의·긴급·환율)를 화면이 쓰기 좋게 다루는 순수 함수들.
// 원본 데이터는 fasttrack-radar (2026-12-19 · 104개 공항) 에서 scripts/build-guide-data.mjs 로 뽑았다.

import { AIRPORTS, AIRPORT_LIST, getAirport, type AirportInfo } from './airports'
import { getLang, L } from '../i18n'
import {
  GUIDE_DATA,
  COUNTRY_DATA,
  CITY_KO,
  CURRENCY_UNIT,
  FALLBACK_RATES,
  CONSULAR,
} from './guideData'
import {
  GUIDE_DATA as GUIDE_DATA_EN,
  COUNTRY_DATA as COUNTRY_DATA_EN,
  CITY_EN,
  CURRENCY_UNIT_EN,
  FALLBACK_RATES_EN,
  CONSULAR_EN,
} from './guideDataEn'

export { CONSULAR }

export function guideData(): Record<string, any> {
  return getLang() === 'en' ? GUIDE_DATA_EN : GUIDE_DATA
}
export function countryData(): Record<string, any> {
  return getLang() === 'en' ? COUNTRY_DATA_EN : COUNTRY_DATA
}
export function consular() {
  return getLang() === 'en' ? CONSULAR_EN : CONSULAR
}
export function fallbackRates(): Record<string, number> {
  return getLang() === 'en' ? FALLBACK_RATES_EN : FALLBACK_RATES
}

export interface GuideLounge {
  name: string
  zone: string
  terminal: string
  loc: string
  hours: string
  stayH: number
  cards: string[]
  shower: boolean
  smoking: boolean
  closed: boolean
  note: string
}

export interface TransitMode {
  name: string
  timeMin: number
  timeMax: number
  priceMin: number
  priceMax: number
}

export interface AirportGuide {
  verified: string
  terminals: { intl: string; dom: string }
  smoking: {
    intl: { airside: string; landside: string }
    dom: { airside: string; landside: string }
  }
  lounges: GuideLounge[]
  tips: {
    grab: { loc: string; why: string }
    atm: { loc: string; why: string }
    luggage: { loc: string; why: string }
    night: { loc: string; wifi: string }
    food: { n: string; loc: string; price: string }
    local: string
  }
  transit: { currency: string; modes: Record<string, TransitMode> }
  coords: [number, number]
}

export interface EntryItem {
  sys: string
  short: string
  name: string
  status: string
  url: string
  free: boolean
  fee: string
  when: string
  who: string
}

export interface CountryGuide {
  currency: string
  emergency: { police: string; ambulance: string; fire: string }
  entry: { status: string; items: EntryItem[]; note: string }
  customs: { kind: string; level: string; ko: string }[]
  customsShort: string
}

export function getGuide(code: string | null | undefined): AirportGuide | null {
  const key = String(code ?? '').toUpperCase()
  return (guideData() as Record<string, AirportGuide>)[key] ?? null
}

/** 공항 코드나 국가 코드로 국가 안내를 찾는다. */
export function getCountry(codeOrCountry: string | null | undefined): CountryGuide | null {
  const raw = String(codeOrCountry ?? '').toUpperCase()
  if (!raw) return null
  const countries = countryData() as Record<string, CountryGuide>
  if (countries[raw]) return countries[raw]
  const ap = getAirport(raw)
  if (ap && countries[ap.country]) return countries[ap.country]
  return null
}

export function getCityKo(code: string | null | undefined): string {
  const key = String(code ?? '').toUpperCase()
  if (getLang() === 'en') return CITY_EN[key] || key
  return CITY_KO[key] || key
}

// ── 가까운 공항 (GPS) ─────────────────────────────────────────────────────────

export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371.0088
  const toRad = (d: number) => (d * Math.PI) / 180
  const dLat = toRad(lat2 - lat1)
  const dLon = toRad(lon2 - lon1)
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2)
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)))
}

/** 104개 공항 중 지금 위치에서 가장 가까운 공항. */
export function nearestAirport(lat: number, lon: number): { airport: AirportInfo; km: number } | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null
  let best: AirportInfo | null = null
  let bestKm = Number.POSITIVE_INFINITY
  for (const ap of AIRPORT_LIST) {
    const g = getGuide(ap.iata)
    if (!g || !Array.isArray(g.coords)) continue
    const [aLat, aLon] = g.coords
    if (!Number.isFinite(aLat) || !Number.isFinite(aLon)) continue
    const km = haversineKm(lat, lon, aLat, aLon)
    if (km < bestKm) {
      bestKm = km
      best = ap
    }
  }
  return best ? { airport: best, km: bestKm } : null
}

// ── 돈·환율 ──────────────────────────────────────────────────────────────────

const WAN_CURRENCIES = new Set(['VND', 'IDR', 'KHR', 'LAK'])

function comma(n: number): string {
  return Math.round(n).toLocaleString('en-US')
}

function trimDecimals(n: number): string {
  const r = Math.round(n * 10) / 10
  return Number.isInteger(r) ? String(r) : r.toFixed(1)
}

export function unitWord(currency: string): string {
  const cur = String(currency || '').toUpperCase()
  if (getLang() === 'en') return CURRENCY_UNIT_EN[cur] || cur
  return CURRENCY_UNIT[cur] || cur
}

/** 한 금액을 짧게: 120000 VND → "12만동" / "120,000 VND". */
export function fmtMoney(amount: number, currency: string): string {
  const cur = String(currency || '').toUpperCase()
  const unit = unitWord(cur)
  const n = Number(amount) || 0
  if (getLang() === 'en') return `${comma(n)} ${unit}`
  if (WAN_CURRENCIES.has(cur) && Math.abs(n) >= 10000) {
    return `${trimDecimals(n / 10000)}만${unit}`
  }
  return `${comma(n)}${unit}`
}

/** 요금 범위: "12~20만동", "4,750~18,000원" / "120,000–200,000 VND". */
export function fmtFareRange(min: number, max: number, currency: string): string {
  const cur = String(currency || '').toUpperCase()
  const unit = unitWord(cur)
  const a = Number(min) || 0
  const b = Number(max) || 0
  const lo = Math.min(a, b)
  const hi = Math.max(a, b)
  if (getLang() === 'en') return lo === hi ? `${comma(lo)} ${unit}` : `${comma(lo)}–${comma(hi)} ${unit}`
  if (lo === hi) return fmtMoney(lo, cur)
  if (WAN_CURRENCIES.has(cur) && lo >= 10000) {
    const loW = trimDecimals(lo / 10000)
    const hiW = trimDecimals(hi / 10000)
    return loW === hiW ? `${hiW}만${unit}` : `${loW}~${hiW}만${unit}`
  }
  return `${comma(lo)}~${comma(hi)}${unit}`
}

/** 환율표(USD 기준) — 서버 값이 없으면 번들 fallback. */
export function mergeRates(rates: Record<string, number> | null | undefined): Record<string, number> {
  const out: Record<string, number> = { ...fallbackRates() }
  if (rates) {
    for (const [k, v] of Object.entries(rates)) {
      if (typeof v === 'number' && Number.isFinite(v) && v > 0) out[k.toUpperCase()] = v
    }
  }
  return out
}

/** 현지 통화 1단위가 원화로 얼마인지. */
export function krwPerUnit(currency: string, rates: Record<string, number> | null | undefined): number | null {
  const cur = String(currency || '').toUpperCase()
  if (!cur) return null
  const r = mergeRates(rates)
  if (cur === 'KRW') return 1
  const local = r[cur]
  const krw = r.KRW
  if (!local || !krw) return null
  return krw / local
}

/** 현지 금액 → 원화(정수). */
export function toKrw(amount: number, currency: string, rates: Record<string, number> | null | undefined): number | null {
  const per = krwPerUnit(currency, rates)
  if (per === null) return null
  return Math.round(amount * per)
}

/** 원화 요금 범위: "약 15,600~26,100원". */
export function krwRange(min: number, max: number, currency: string, rates: Record<string, number> | null | undefined): string {
  const a = toKrw(Math.min(min, max), currency, rates)
  const b = toKrw(Math.max(min, max), currency, rates)
  if (a === null || b === null) return ''
  if (currency === 'KRW') return ''
  if (getLang() === 'en') return a === b ? `≈ ${comma(a)} KRW` : `≈ ${comma(a)}–${comma(b)} KRW`
  return a === b ? `약 ${comma(a)}원` : `약 ${comma(a)}~${comma(b)}원`
}

export interface FxAnchor {
  amount: number
  label: string
  krw: number
  currency: string
}

/** 렌즈에 크게 보여 줄 환율 기준: 1만동 · 100바트 · 100엔 · 1달러 · 1유로 … */
export function fxAnchor(currency: string, rates: Record<string, number> | null | undefined): FxAnchor | null {
  const r = mergeRates(rates)
  const krw = r.KRW
  if (!krw) return null
  const cur = String(currency || 'USD').toUpperCase()
  if (cur === 'KRW' || cur === 'USD' || !r[cur]) {
    return { amount: 1, label: getLang() === 'en' ? '1 USD' : `1달러`, krw: Math.round(krw), currency: 'USD' }
  }
  const rate = r[cur]
  const unit = unitWord(cur)
  let amount = 1
  let label = `1${unit}`
  if (rate >= 3000) {
    amount = 10000
    label = getLang() === 'en' ? `10,000 ${unit}` : `1만${unit}`
  } else if (rate >= 10) {
    amount = 100
    label = `100${unit}`
  }
  const value = Math.round((amount / rate) * krw)
  return { amount, label, krw: value, currency: cur }
}

/** "1만동=약 516원" / "10,000 VND = 516 KRW" */
export function fxLine(currency: string, rates: Record<string, number> | null | undefined): string {
  const a = fxAnchor(currency, rates)
  if (!a) return ''
  if (getLang() === 'en') return `${a.label} = ${comma(a.krw)} KRW`
  return `${a.label}=약 ${comma(a.krw)}원`
}

// ── 날씨 ─────────────────────────────────────────────────────────────────────

/** Open-Meteo WMO 코드 → 아주 짧은 한국어 (렌즈 한 줄용). */
export function wmoShort(code: number | undefined): string {
  if (code === undefined || !Number.isFinite(code)) return ''
  if (code === 0) return L('맑음', 'Clear')
  if (code <= 2) return L('대체로 맑음', 'Mostly clear')
  if (code === 3) return L('흐림', 'Cloudy')
  if (code === 45 || code === 48) return L('안개', 'Fog')
  if (code <= 57) return L('이슬비', 'Drizzle')
  if (code <= 67) return L('비', 'Rain')
  if (code <= 77) return L('눈', 'Snow')
  if (code <= 82) return L('소나기', 'Showers')
  if (code <= 86) return L('눈 소나기', 'Snow showers')
  return L('뇌우', 'Thunderstorm')
}

export interface WeatherLike {
  available: boolean
  code?: number
  tmin?: number
  tmax?: number
}

/** "23~28도 비" — 자료가 없으면 빈 문자열. */
export function weatherShort(w: WeatherLike | null | undefined): string {
  if (!w || !w.available) return ''
  const parts: string[] = []
  const deg = getLang() === 'en' ? '°C' : '도'
  if (typeof w.tmin === 'number' && typeof w.tmax === 'number') {
    parts.push(`${Math.round(w.tmin)}~${Math.round(w.tmax)}${deg}`)
  } else if (typeof w.tmin === 'number') parts.push(`${Math.round(w.tmin)}${deg}`)
  else if (typeof w.tmax === 'number') parts.push(`${Math.round(w.tmax)}${deg}`)
  const t = wmoShort(w.code)
  if (t) parts.push(t)
  return parts.join(' ')
}

// ── 라운지·흡연실·교통·입국신고 ────────────────────────────────────────────────

const FREE_CARD_WORDS = /^(PP|드래곤패스|더라운지|LoungeKey|스카이팀|스타얼라이언스|원월드|크레딧카드|항공사|가루다|에미레이트|제주항공|체이스 사파이어|델타 원|에티하드|에어링구스|Diners Club)/

/** 렌즈·폰 대표 라운지: 국제선(출국) 중 휴관 아닌 첫 곳 → 없으면 아무거나. */
export function primaryLounge(guide: AirportGuide | null | undefined): GuideLounge | null {
  if (!guide || !guide.lounges.length) return null
  const open = guide.lounges.filter((l) => !l.closed)
  const intl = open.filter((l) => l.zone === 'intl' || l.zone === 'both')
  return intl[0] || open[0] || guide.lounges[0]
}

/** 카드 무료로 들어갈 수 있다고 표시된 카드만. */
export function freeCards(lounge: GuideLounge | null | undefined): string[] {
  if (!lounge) return []
  return lounge.cards.filter((c) => FREE_CARD_WORDS.test(c) && !/유료/.test(c))
}

/** 흡연실 대표 위치 — 국제선 보안검색 후(airside) 우선, 없으면 landside. */
export function primarySmoking(guide: AirportGuide | null | undefined): string {
  if (!guide) return ''
  const s = guide.smoking.intl
  return s.airside || s.landside || guide.smoking.dom.airside || ''
}

/** 흡연실 전체(국제선) 안내 — 폰 상세용. */
export function smokingList(guide: AirportGuide | null | undefined): { label: string; text: string }[] {
  if (!guide) return []
  const out: { label: string; text: string }[] = []
  const add = (label: string, text: string) => {
    if (text) out.push({ label, text })
  }
  add(L('국제선 · 보안검색 후', 'International · airside'), guide.smoking.intl.airside)
  add(L('국제선 · 도착장(일반 구역)', 'International · public area'), guide.smoking.intl.landside)
  add(L('국내선 · 보안검색 후', 'Domestic · airside'), guide.smoking.dom.airside)
  add(L('국내선 · 일반 구역', 'Domestic · public area'), guide.smoking.dom.landside)
  return out
}

/** 대표 입국신고: 무료(의무/권장) → 첫 항목 → 없으면 null. */
export function primaryEntry(country: CountryGuide | null | undefined): EntryItem | null {
  if (!country || !country.entry.items.length) return null
  const items = country.entry.items
  return (
    items.find((it) => it.free && (it.status === 'mandatory' || it.status === 'recommended')) ||
    items.find((it) => it.status === 'mandatory') ||
    items[0]
  )
}

/** 렌즈에 쓸 짧은 입국신고 요약 두 줄: [윗줄, 아랫줄]. */
export function entryLensLines(country: CountryGuide | null | undefined): [string, string] {
  if (!country) return [L('입국신고 정보 없음', 'No arrival-card info'), '']
  const it = primaryEntry(country)
  if (!it) {
    if (country.entry.status === 'none' || country.entry.status === 'upcoming') {
      return [L('입국신고: 온라인 신고 없음 (무료)', 'Arrival card: no online form (free)'), L('기내 입국신고서 작성 · 무료', 'Paper arrival card on board · free')]
    }
    return [L('입국신고: 온라인 신고 없음', 'Arrival card: no online form'), '']
  }
  let host = ''
  try {
    host = new URL(it.url).host.replace(/^www\./, '')
  } catch {
    host = it.url
  }
  const head = it.free
    ? L(`무료입국신고: ${it.short} (수수료 0원)`, `FREE arrival card: ${it.short} ($0 fee)`)
    : L(`사전신고: ${it.short}${it.fee ? ` (${it.fee})` : ''}`, `Pre-declaration: ${it.short}${it.fee ? ` (${it.fee})` : ''}`)
  return [head, host ? `  ${host}` : '']
}

/** 바가지·사기 주의 한 줄 재료: "호객꾼 무시 · ATM 수수료 확인" */
export function scamShort(guide: AirportGuide | null | undefined): string {
  if (!guide) return L('호객꾼·바가지 택시 주의', 'Ignore touts · avoid overpriced taxis')
  const parts: string[] = []
  if (guide.tips.grab.why) parts.push(guide.tips.grab.why)
  if (guide.tips.atm.why && !parts.includes(guide.tips.atm.why)) parts.push(guide.tips.atm.why)
  return parts.join(' · ') || L('호객꾼·바가지 택시 주의', 'Ignore touts · avoid overpriced taxis')
}

/** 교통 수단 이름 분류 — 버스·철도·택시. */
export function transitKind(mode: 'railbus' | 'taxi' | 'private'): string {
  if (mode === 'taxi') return L('택시', 'Taxi')
  if (mode === 'railbus') return L('대중교통', 'Public transit')
  return L('픽업', 'Transfer')
}

/** railbus 이름을 렌즈용으로 짧게: "AREX All-stop · Airport Limousine Bus" → "AREX All-stop" */
export function shortModeName(name: string): string {
  const first = String(name || '').split(' · ')[0].trim()
  return first || String(name || '')
}

export function railKindLabel(name: string): string {
  const s = String(name || '')
  if (/bus|songthaew/i.test(s)) return L('버스', 'Bus')
  if (/rail|train|metro|skyliner|express|rer|arex|link|line|s-bahn/i.test(s)) return L('철도', 'Rail')
  return L('버스·철도', 'Bus / Rail')
}

/** 택시 이름을 짧게: "Grab · Taxi" → "Grab", "Taxi · Kakao T" → "Kakao T". */
export function taxiLabel(name: string): string {
  const generic = /^(taxi|airport taxi|official taxi|공항 택시|택시)$/i
  const parts = String(name || '')
    .split(' · ')
    .map((s) => s.trim())
    .filter((s) => s && !generic.test(s))
  return parts[0] || shortModeName(name)
}

/** 렌즈 3/4 교통 줄: [택시, 대중교통]. */
export function transitLensLines(guide: AirportGuide | null | undefined): [string, string] {
  if (!guide) return ['', '']
  const cur = guide.transit.currency || 'USD'
  const taxi = guide.transit.modes.taxi
  const rail = guide.transit.modes.railbus
  const taxiLine = taxi
    ? L(`교통 택시 ${taxiLabel(taxi.name)} ${taxi.timeMin}~${taxi.timeMax}분 · ${fmtFareRange(taxi.priceMin, taxi.priceMax, cur)}`, `Taxi ${taxiLabel(taxi.name)} ${taxi.timeMin}~${taxi.timeMax} min · ${fmtFareRange(taxi.priceMin, taxi.priceMax, cur)}`)
    : ''
  const railLine = rail
    ? L(`  ${railKindLabel(rail.name)} ${shortModeName(rail.name)} ${rail.timeMin}~${rail.timeMax}분 · ${fmtFareRange(rail.priceMin, rail.priceMax, cur)}`, `  ${railKindLabel(rail.name)} ${shortModeName(rail.name)} ${rail.timeMin}~${rail.timeMax} min · ${fmtFareRange(rail.priceMin, rail.priceMax, cur)}`)
    : ''
  return [taxiLine, railLine]
}

export function emergencyLine(country: CountryGuide | null | undefined): string {
  const e = country?.emergency
  if (!e) return ''
  const parts: string[] = []
  if (e.police) parts.push(L(`경찰 ${e.police}`, `Police ${e.police}`))
  if (e.ambulance) parts.push(L(`구급 ${e.ambulance}`, `Ambulance ${e.ambulance}`))
  if (e.fire) parts.push(L(`화재 ${e.fire}`, `Fire ${e.fire}`))
  return parts.join(L('·', ' · '))
}

export function airportCountryCode(ap: AirportInfo | null | undefined): string {
  return ap?.country || ''
}

/** 검색 결과 상단 고정용 — 공항 코드 목록이 104개인지 확인하는 테스트가 쓴다. */
export const AIRPORT_COUNT = Object.keys(AIRPORTS).length
