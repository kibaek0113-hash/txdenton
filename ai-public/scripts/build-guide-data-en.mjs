#!/usr/bin/env node
// fasttrack-radar 데이터에서 공항 안내의 English 판을 뽑는다.
//   node scripts/build-guide-data-en.mjs [fasttrack-radar 경로]
// 원본 hub.js 의 영문 원문 · i18n.en · entry/extras 의 en 필드를 쓴다.
// 결과: src/ft/guideDataEn.ts (GUIDE_DATA · COUNTRY_DATA · CITY_EN · CURRENCY_UNIT · FALLBACK_RATES · CONSULAR)

import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import fs from 'node:fs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const FTR = path.resolve(process.argv[2] || '/workspace/fasttrack-radar', 'assets')
const require = createRequire(import.meta.url)
const ftr = (name) => require(path.join(FTR, name))

const airportsMod = ftr('airports.js')
const hub = ftr('hub.js')
const transit = ftr('transit.js')
const entry = ftr('entry.js')
const extras = ftr('extras.js')
const travel = ftr('travel.js')
const i18n = ftr('i18n.js')

const AIRPORTS = airportsMod.AIRPORTS
const CITIES = airportsMod.CITIES
const HUB = hub.AIRPORT_HUB
const CITY_TRANSIT = transit.CITY_TRANSIT
const I18N_EN = (i18n.I18N && i18n.I18N.en) || {}
const codes = Object.keys(AIRPORTS)

const CARD_EN = {
  '드래곤패스': 'DragonPass',
  '더라운지': 'The Lounge',
  '스카이팀': 'SkyTeam',
  '스타얼라이언스': 'Star Alliance',
  '원월드': 'oneworld',
  '항공사': 'Airline',
  '크레딧카드': 'Credit card',
  '체이스 사파이어': 'Chase Sapphire',
  '델타 원': 'Delta One',
  '가루다': 'Garuda Indonesia',
  '에미레이트': 'Emirates',
  '제주항공': 'Jeju Air',
  '에어링구스': 'Aer Lingus',
  '에티하드': 'Etihad',
  '유료 입장': 'Paid entry',
  '유료 입장 (QAR 200)': 'Paid entry (QAR 200)',
  '스카이팀 전용 (비즈니스·엘리트)': 'SkyTeam only (business/elite)',
  '방콕항공 전용 (비즈니스·엘리트)': 'Bangkok Airways only (business/elite)',
}
const cardEn = (c) => CARD_EN[String(c || '').trim()] || String(c || '').trim()

const loc = (s) => {
  const raw = String(s ?? '').trim()
  if (!raw) return ''
  try {
    return hub.localizeHubText(raw, 'en') || raw
  } catch {
    return raw
  }
}
const whyText = (key) => {
  const raw = String(I18N_EN[key] || (I18N_EN[key] ? '' : '') || key || '').replace(/[^\x20-\x7E·().~\-]/g, '').trim()
  return raw || 'Caution'
}

const guide = {}
for (const code of codes) {
  const ap = AIRPORTS[code]
  const h = HUB[code] || {}
  const t = CITY_TRANSIT[code] || {}
  const tips = h.tips || {}
  const smoking = h.smoking
    ? {
        intl: { airside: loc(h.smoking.intl && h.smoking.intl.airside), landside: loc(h.smoking.intl && h.smoking.intl.landside) },
        dom: { airside: loc(h.smoking.dom && h.smoking.dom.airside), landside: loc(h.smoking.dom && h.smoking.dom.landside) },
      }
    : { intl: { airside: '', landside: '' }, dom: { airside: '', landside: '' } }

  const lounges = (h.lounges || []).map((l) => ({
    name: String(l.name || ''),
    zone: String(l.zone || 'intl'),
    terminal: String(l.terminal || ''),
    loc: loc(l.loc),
    hours: loc(l.hours),
    stayH: Number(l.stayH) || 0,
    cards: (l.cards || []).map(cardEn),
    shower: !!l.shower,
    smoking: !!l.smoking,
    closed: l.closed === true,
    note: l.note ? String(I18N_EN[l.note] || l.note) : '',
  }))

  const modes = {}
  for (const m of ['railbus', 'taxi', 'private']) {
    const x = t.modes && t.modes[m]
    if (!x) continue
    modes[m] = {
      name: String(x.name || ''),
      timeMin: Number(x.timeMin) || 0,
      timeMax: Number(x.timeMax) || 0,
      priceMin: Number(x.priceMin) || 0,
      priceMax: Number(x.priceMax) || 0,
    }
  }

  guide[code] = {
    verified: String(h.verified || ''),
    terminals: { intl: String((h.terminals && h.terminals.intl) || ''), dom: String((h.terminals && h.terminals.dom) || '') },
    smoking,
    lounges,
    tips: {
      grab: { loc: loc(tips.grab && tips.grab.loc), why: whyText(tips.grab && tips.grab.why) },
      atm: { loc: loc(tips.atm && tips.atm.loc), why: whyText(tips.atm && tips.atm.why) },
      luggage: { loc: loc(tips.luggage && tips.luggage.loc), why: whyText(tips.luggage && tips.luggage.why) },
      night: { loc: loc(tips.night && tips.night.loc), wifi: loc(tips.night && tips.night.wifi) },
      food: { n: String((tips.food && tips.food.n) || ''), loc: loc(tips.food && tips.food.loc), price: String((tips.food && tips.food.price) || '') },
      local: String((tips.local && tips.local.text && tips.local.text.en) || ''),
    },
    transit: { currency: String(t.currency || ''), modes },
    coords: [Number(ap.lat), Number(ap.lon)],
  }
}

const SYS_SHORT_EN = {
  PAI_VN: 'Vietnam PAI', EVISA_VN: 'Vietnam e-Visa', TDAC: 'Thailand TDAC', ALLID: 'Indonesia e-CD',
  ETVL: 'Philippines eTravel', UKETA: 'UK ETA', ETIAS: 'EU ETIAS (from 2027)', EAC_KR: 'Korea e-Arrival',
  KETA: 'K-ETA', VJW: 'Japan Visit Japan Web', TWAC: 'Taiwan TWAC', ARR_CN: 'China online arrival card',
  SGAC: 'Singapore SGAC', ESTA: 'USA ESTA', MDAC: 'Malaysia MDAC', EVISA_LA: 'Laos e-Visa',
  EAR_KH: 'Cambodia e-Arrival', ETA_CA: 'Canada eTA', ETA_AU: 'Australia ETA', ATD_AU: 'Australia ATD',
  NZETA: 'New Zealand NZeTA', NZTD: 'New Zealand NZTD', EVISA_IN: 'India e-Visa', EVISA_EG: 'Egypt e-Visa',
}

const CUSTOMS_SHORT_EN = {
  SG: 'Vapes banned (confiscated)',
  TH: 'Vapes banned · 1 carton of cigarettes max',
  VN: 'Vapes banned (fine 3–5 million ₫)',
  HK: 'Vapes banned',
  TW: 'Vapes and meat banned',
  KR: 'Meat products banned (quarantine)',
}

const countries = {}
const countryCodes = [...new Set(Object.values(AIRPORTS).map((a) => a.country))]
for (const cc of countryCodes) {
  const rule = entry.RULES[cc] || { status: 'none', items: [] }
  const meta = travel.COUNTRY_TRAVEL[cc] || {}
  const emg = extras.EMERGENCY[cc] || {}
  const customs = (extras.CUSTOMS[cc] && extras.CUSTOMS[cc].items) || []
  const items = (rule.items || []).map((it) => ({
    sys: String(it.sys || ''),
    short: SYS_SHORT_EN[it.sys] || (entry.SYS[it.sys] && entry.SYS[it.sys].en) || String(it.sys || ''),
    name: (entry.SYS[it.sys] && entry.SYS[it.sys].en) || String(it.sys || ''),
    status: String(it.st || ''),
    url: String(it.url || ''),
    free: it.free === true,
    fee: String(it.fee || ''),
    when: String(it.when || ''),
    who: String(it.who || ''),
  }))
  countries[cc] = {
    currency: String(meta.currency || ''),
    emergency: { police: String(emg.p || ''), ambulance: String(emg.a || ''), fire: String(emg.f || '') },
    entry: {
      status: String(rule.status || 'none'),
      items,
      note: String((entry.NOTES[cc] && entry.NOTES[cc].en) || ''),
    },
    customs: customs.map((c) => ({ kind: String(c.kind || ''), level: String(c.level || ''), ko: String((c.text && c.text.en) || '') })),
    customsShort: CUSTOMS_SHORT_EN[cc] || '',
  }
}

const cityEn = {}
for (const [code, names] of Object.entries(CITIES)) {
  const en = Array.isArray(names) ? names[0] : ''
  if (en) cityEn[code] = String(en)
}

const fallbackRates = {}
for (const [k, v] of Object.entries(travel.FALLBACK_RATES)) {
  if (typeof v === 'number' && Number.isFinite(v) && v > 0) fallbackRates[k] = v
}

const CURRENCY_UNIT_EN = {
  VND: 'VND', THB: 'THB', IDR: 'IDR', PHP: 'PHP', EUR: 'EUR', GBP: 'GBP', AED: 'AED', TRY: 'TRY',
  KRW: 'KRW', JPY: 'JPY', TWD: 'TWD', CNY: 'CNY', SGD: 'SGD', HKD: 'HKD', USD: 'USD', MYR: 'MYR',
  LAK: 'LAK', KHR: 'KHR', MOP: 'MOP', CHF: 'CHF', CZK: 'CZK', CAD: 'CAD', AUD: 'AUD', NZD: 'NZD',
  INR: 'INR', EGP: 'EGP', BRL: 'BRL', MXN: 'MXN', QAR: 'QAR', DKK: 'DKK',
}

const header = `// 자동 생성 파일 — scripts/build-guide-data-en.mjs (fasttrack-radar 영어 원문)\n// 공항 ${codes.length}개 · 국가 ${countryCodes.length}개 · 도시 ${Object.keys(cityEn).length}개\n/* eslint-disable */\n`
const out =
  header +
  `export const GUIDE_DATA: Record<string, any> = ${JSON.stringify(guide)}\n\n` +
  `export const COUNTRY_DATA: Record<string, any> = ${JSON.stringify(countries)}\n\n` +
  `export const CITY_EN: Record<string, string> = ${JSON.stringify(cityEn)}\n\n` +
  `export const CURRENCY_UNIT_EN: Record<string, string> = ${JSON.stringify(CURRENCY_UNIT_EN)}\n\n` +
  `export const FALLBACK_RATES_EN: Record<string, number> = ${JSON.stringify(fallbackRates)}\n\n` +
  `export const CONSULAR_EN = ${JSON.stringify({ phone: extras.CONSULAR.phone, local: extras.CONSULAR.local, portal: extras.CONSULAR.portal })}\n`

const target = path.join(ROOT, 'src', 'ft', 'guideDataEn.ts')
fs.writeFileSync(target, out)
console.log(`wrote ${path.relative(ROOT, target)} (${Math.round(Buffer.byteLength(out) / 1024)} KB)`)
