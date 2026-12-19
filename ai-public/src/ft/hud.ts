// ✈️ 공항 탭 안경 렌즈(576×288) — FastTrack Radar 의 입국·출국 혼잡도, 날씨, 환율,
// 라운지·흡연실·교통, 무료 입국신고를 4페이지로 나눠 보여 준다.
//
//   1/4  입국·출국 혼잡도 · 피크 · 대기 · 날씨 · 환율 · 웹 보기
//   2/4  다음 도착 항공편 · 붐비는 시간
//   3/4  라운지 · 흡연실 · 교통
//   4/4  무료 입국신고 · 주의 · 긴급 · 웹 주소
//
// 톡: 다음 페이지 · 쓸기: 탭 고르기 · 두 번 톡: 종료(shutDownPageContainer(1)).
// 모든 문구는 getLang() 에 따라 한국어/English 로 바뀐다.

import { getTextWidth } from '@evenrealities/pretext'
import { getLang, L } from '../i18n'
import type { AirportInfo } from './airports'
import type { TravelInfo } from './api'
import {
  adviceLabel,
  fmtTime,
  focusWindow,
  meterText,
  pickNowIndex,
  verdictLabel,
  type ArrivalAnalysis,
  type EnrichedFlight,
  type HourlyPoint,
} from './congestion'
import {
  consular,
  emergencyLine,
  entryLensLines,
  freeCards,
  fxLine,
  getCityKo,
  getCountry,
  getGuide,
  primaryLounge,
  primarySmoking,
  transitLensLines,
  weatherShort,
  type AirportGuide,
} from './guide'
import { truncateToWidth } from './lens'

export const AIRPORT_PAGE_COUNT = 4
/** 한 줄 최대 폭(안경 576px − 좌우 여백 − 양끝 안전 여유). 실제 pretext 폭으로 잰다. */
export const AIRPORT_LINE_MAX = 552

export interface AirportLensState {
  airport: AirportInfo
  status: 'loading' | 'ready' | 'error'
  page: number
  date: string
  analysis: ArrivalAnalysis | null
  departure: ArrivalAnalysis | null
  travel: TravelInfo
  /** 공항 현지 지금 시각(분, 0~1439) */
  nowMinutes: number
  error?: string
}

export function nextAirportPage(page: number): number {
  const p = Math.round(Number(page) || 1)
  return (Math.min(Math.max(p, 1), AIRPORT_PAGE_COUNT) % AIRPORT_PAGE_COUNT) + 1
}

export function clampAirportPage(page: unknown): number {
  const p = Math.round(Number(page))
  if (!Number.isFinite(p) || p < 1 || p > AIRPORT_PAGE_COUNT) return 1
  return p
}

/** 레일 이름: 한국어는 짧은 이름, English 는 도시+공항 이름. */
export function airportName(a: AirportInfo): string {
  return getLang() === 'en' ? `${a.en} Airport` : a.ko
}

export function airportShortName(a: AirportInfo): string {
  return getLang() === 'en' ? a.en : a.ko
}

export function airportPageLabel(page: number): string {
  const labels = L('요약|항공편|라운지·교통|입국·신고', 'Summary|Flights|Facilities|Entry').split('|')
  return labels[Math.max(0, Math.min(labels.length - 1, page - 1))]
}

function fit(text: string): string {
  return truncateToWidth(text, AIRPORT_LINE_MAX, getTextWidth)
}

function title(a: AirportInfo, page: number): string {
  return fit(`${airportName(a)} ${a.iata}  [${page}/${AIRPORT_PAGE_COUNT}]`)
}

/** 지금 시각(분)이 속한 시간대의 혼잡도 점수. */
export function hourPoint(analysis: ArrivalAnalysis | null | undefined, nowMinutes: number): HourlyPoint | null {
  if (!analysis || !analysis.hourly.length) return null
  const h = Math.floor((((nowMinutes % 1440) + 1440) % 1440) / 60)
  return analysis.hourly.find((p) => p.hour === h) ?? null
}

function nowLine(label: string, analysis: ArrivalAnalysis | null, nowMinutes: number): string | null {
  const p = hourPoint(analysis, nowMinutes)
  if (!p || p.count === 0) return null
  return `${label} ${meterText(p.score)} ${p.score}/100 ${verdictLabel(p.verdict)}`
}

function peakLine(label: string, analysis: ArrivalAnalysis | null, nowMinutes: number): string | null {
  const focus = focusWindow(analysis ?? ({ flights: [] } as unknown as ArrivalAnalysis), 'peak', nowMinutes)
  if (!focus) return null
  const f = focus.flight
  return `${label} ${L('피크', 'Peak')} ${fmtTime(f.minutes)} · ${L('대기', 'wait')} ~${f.waitMin}${L('분', ' min')}`
}

function weatherFxLine(state: AirportLensState): string {
  const country = getCountry(state.airport.iata)
  const currency = country?.currency || 'USD'
  const wx = weatherShort(state.travel.weather)
  const fx = fxLine(currency, state.travel.rates)
  const parts: string[] = []
  parts.push(`${L('날씨', 'Weather')} ${wx || L('정보 없음', 'n/a')}`)
  if (fx) parts.push(`${L('환율', 'FX')} ${fx}`)
  return parts.join(' · ')
}

function customsShort(state: AirportLensState): string {
  const country = getCountry(state.airport.iata)
  if (!country) return ''
  if (country.customsShort) return country.customsShort
  const it = country.customs.find((c) => c.kind === 'vape' || c.kind === 'meat') || country.customs[0]
  if (!it) return ''
  const local = it.ko || ''
  return local.length > 0 && getLang() !== 'en' ? local.slice(0, 28) : it.kind === 'vape' ? L('전자담배 반입 확인', 'Vape rules') : L('세관 신고 확인', 'Customs rules')
}

function page1(state: AirportLensState): string[] {
  const { airport, analysis, departure, nowMinutes } = state
  const lines: string[] = [title(airport, 1)]
  if (state.status === 'loading') {
    lines.push(fit(L('입국·날씨·환율 불러오는 중…', 'Loading arrivals, weather, FX…')))
  } else if (state.status === 'error') {
    lines.push(fit(L('공항 정보를 불러오지 못했어요', 'Could not load airport data')))
    if (state.error) lines.push(fit(state.error))
  } else {
    const arrNow = nowLine(L('입국', 'Arrival'), analysis, nowMinutes)
    if (arrNow) lines.push(fit(arrNow))
    const arrPeak = peakLine(L('입국', 'Arrival'), analysis, nowMinutes)
    const advice = analysis && focusWindow(analysis, 'peak', nowMinutes) ? adviceLabel(focusWindow(analysis, 'peak', nowMinutes)!.flight.verdict, airport.ft) : ''
    if (arrPeak) lines.push(fit(advice ? `${arrPeak} · ${advice}` : arrPeak))
    else lines.push(fit(L('오늘 입국 항공편이 없어요', 'No international arrivals today')))
    const depPeak = peakLine(L('출국', 'Departure'), departure, nowMinutes)
    const depNow = nowLine(L('출국', 'Departure'), departure, nowMinutes)
    if (depNow) lines.push(fit(depNow))
    else if (depPeak) lines.push(fit(depPeak))
    lines.push(fit(weatherFxLine(state)))
  }
  lines.push(fit(L(`웹: 맛집·할인·마사지 보기 → fasttrackradar.com/airport/${airport.iata}`, `Web: food · deals · massage → fasttrackradar.com/airport/${airport.iata}`)))
  lines.push(
    state.status === 'error'
      ? L('톡: 다시 시도 | 2톡: 메뉴', 'Tap: retry | 2-tap: menu')
      : L('톡: 다음 | 2톡: 메뉴', 'Tap: next | 2-tap: menu'),
  )
  // 7줄(제목·입국 지금·피크·출국·날씨/환율·웹·안내) 안으로만 둔다.
  return lines.slice(0, 7)
}

/** 지금부터 다가오는 도착 항공편 — 코드셰어(같은 비행기 다른 편명)는 대표 편명만. */
export function upcomingFlights(analysis: ArrivalAnalysis, nowMinutes: number, count = 3): EnrichedFlight[] {
  const list = analysis.flights
  if (!list.length) return []
  const start = Math.max(0, pickNowIndex(analysis, nowMinutes))
  const out: EnrichedFlight[] = []
  for (let i = start; i < list.length && out.length < count; i++) {
    const f = list[i]
    if (f.codeshare) continue
    out.push(f)
  }
  if (!out.length) {
    const last = list[list.length - 1]
    if (last && !last.codeshare) out.push(last)
  }
  return out
}

function topHours(analysis: ArrivalAnalysis, count = 2): HourlyPoint[] {
  return analysis.hourly
    .filter((h) => h.count > 0)
    .slice()
    .sort((a, b) => b.score - a.score || a.hour - b.hour)
    .slice(0, count)
}

function flightLine(f: EnrichedFlight): string {
  const place = f.origin || f.destination || ''
  const city = getCityKo(place)
  const originPart = city && city !== place ? `${place} ${city}` : place
  return `${fmtTime(f.minutes)} ${f.flight} · ${originPart} · ${f.score}${L('점', '')} ${verdictLabel(f.verdict)}`
}

function page2(state: AirportLensState): string[] {
  const { airport, analysis, nowMinutes } = state
  const lines: string[] = [title(airport, 2)]
  lines.push(fit(L(`다음 도착 항공편 · 현지 ${fmtTime(nowMinutes)}`, `Next arrivals · local ${fmtTime(nowMinutes)}`)))
  if (!analysis || !analysis.flights.length) {
    lines.push(fit(state.status === 'loading' ? L('불러오는 중…', 'Loading…') : L('오늘 도착 항공편이 없어요', 'No arrivals left today')))
  } else {
    const next = upcomingFlights(analysis, nowMinutes, 3)
    if (next.length) for (const f of next) lines.push(fit(flightLine(f)))
    else lines.push(fit(L('남은 도착 항공편이 없어요', 'No more arrivals today')))
    const hours = topHours(analysis, 2)
    if (hours.length) {
      const parts = hours.map((h) => `${String(h.hour).padStart(2, '0')}${L('시', 'h')} ${h.score}${L('점', '')} ${verdictLabel(h.verdict)}`)
      lines.push(fit(L(`붐비는 시간 ${parts.join(' · ')}`, `Busiest ${parts.join(' · ')}`)))
    }
  }
  lines.push(L('톡: 라운지·교통 | 2톡: 메뉴', 'Tap: facilities | 2-tap: menu'))
  // 7줄(제목·머리·항공편 3·붐비는 시간·안내) 안으로만 둔다.
  return lines.slice(0, 7)
}

function loungeLines(guide: AirportGuide | null): [string, string] {
  if (!guide) return [L('라운지 정보 없음', 'No lounge info'), '']
  const lounge = primaryLounge(guide)
  if (!lounge) return [L('라운지 정보 없음', 'No lounge info'), '']
  const where = [lounge.terminal, lounge.loc].filter(Boolean).join(' ')
  const prefix = L('라운지 ', 'Lounge ')
  const tail = where ? ` · ${where}` : ''
  const name = truncateToWidth(lounge.name, 220, getTextWidth)
  const first = lounge.closed
    ? `${prefix}${name} (${L('휴관', 'closed')})`
    : `${prefix}${name}${tail}`
  const cards = freeCards(lounge)
  const cardText = cards.length
    ? `${L('카드무료', 'Free with')}: ${cards.slice(0, 3).join('·')}`
    : lounge.cards.length
      ? `${L('입장', 'Access')}: ${lounge.cards.slice(0, 2).join('·')}`
      : L('입장 조건 확인 필요', 'Check access')
  const stay = lounge.stayH ? L(` · 최대 ${lounge.stayH}시간`, ` · max ${lounge.stayH}h`) : ''
  return [fit(first), fit(`${cardText}${stay}`)]
}

function page3(state: AirportLensState): string[] {
  const { airport } = state
  const guide = getGuide(airport.iata)
  const lines: string[] = [title(airport, 3)]
  const [l1, l2] = loungeLines(guide)
  lines.push(l1)
  if (l2) lines.push(l2)
  const smoking = primarySmoking(guide)
  lines.push(fit(`${L('흡연실', 'Smoking')} ${smoking === '__none__' ? L('없음', 'none') : smoking || L('정보 없음', 'n/a')}`))
  const [taxi, rail] = transitLensLines(guide)
  if (taxi) lines.push(fit(taxi))
  if (rail) lines.push(fit(rail))
  if (!taxi && !rail) lines.push(L('교통 정보 없음', 'No transit info'))
  lines.push(L('톡: 입국·신고 | 2톡: 메뉴', 'Tap: entry info | 2-tap: menu'))
  // 7줄(제목·라운지 2·흡연실·교통 2·안내) 안으로만 둔다.
  return lines.slice(0, 7)
}

function page4(state: AirportLensState): string[] {
  const { airport } = state
  const guide = getGuide(airport.iata)
  const country = getCountry(airport.iata)
  const lines: string[] = [title(airport, 4)]
  const [e1, e2] = entryLensLines(country)
  lines.push(fit(e1))
  if (e2) lines.push(fit(e2))
  lines.push(fit(`${L('주의', 'Caution')}: ${scamLines(guide)}`))
  const caveat = customsShort(state) || (guide?.tips.atm.loc ? `ATM ${guide.tips.atm.loc}` : '')
  if (caveat) lines.push(fit(`  ${caveat}`))
  // 네이티브 리스트 개편: 영사 번호(+82-2-3210-0404)가 잘리지 않게 한 줄에 통째로 둔다.
  // 한국어는 긴급·영사를 한 줄에 합치고, 영어는 영사·안내를 한 줄에 둔다.
  const emg = emergencyLine(country) || L('현지 응급번호 확인', 'Check local emergency numbers')
  const emgLine = `${L('긴급', 'Emergency')} ${emg}`
  const consularLine = `${L('영사', 'Consular')} ${consular().phone}`
  const hint = L('톡: 요약 | 2톡: 메뉴', 'Tap: summary | 2-tap: menu')
  const web = `fasttrackradar.com/airport/${airport.iata}`
  const combined = getLang() === 'en' ? '' : `${emgLine} · ${consularLine}`
  if (combined && getTextWidth(combined) <= AIRPORT_LINE_MAX) {
    lines.push(combined)
    lines.push(fit(`웹: ${web} · ${hint}`))
  } else {
    lines.push(fit(emgLine))
    lines.push(fit(`${consularLine} · ${hint}`))
  }
  // 7줄(제목·입국신고 1~2·주의·세관·긴급/영사·안내) 안으로만 둔다.
  return lines.slice(0, 7)
}

function scamLines(guide: AirportGuide | null): string {
  if (!guide) return L('호객꾼·바가지 택시 주의', 'Ignore touts · avoid overpriced taxis')
  const parts: string[] = []
  if (guide.tips.grab.why) parts.push(guide.tips.grab.why)
  if (guide.tips.atm.why && !parts.includes(guide.tips.atm.why)) parts.push(guide.tips.atm.why)
  return parts.join(' · ') || L('호객꾼·바가지 택시 주의', 'Ignore touts · avoid overpriced taxis')
}

/** 안경 본문 한 덩어리 (페이지별 6~9줄). */
export function airportLensBody(state: AirportLensState): string {
  const page = clampAirportPage(state.page)
  let lines: string[]
  if (state.status === 'loading' && page === 1) lines = page1(state)
  else if (state.status === 'error' && page === 1) lines = page1(state)
  else if (page === 2) lines = page2(state)
  else if (page === 3) lines = page3(state)
  else if (page === 4) lines = page4(state)
  else lines = page1(state)
  return lines.join('\n')
}

/** 상태 줄에 붙는 짧은 문구 (탭 줄은 paintPage 가 앞에 붙인다). */
export function airportLensStatus(state: AirportLensState): string {
  const page = clampAirportPage(state.page)
  const label = airportPageLabel(page)
  if (state.status === 'loading') return `${label} · ${L('불러오는 중', 'loading')}`
  if (state.status === 'error') return `${label} · ${L('오류', 'error')}`
  const p = hourPoint(state.analysis, state.nowMinutes)
  const arr = p && p.count > 0 ? ` ${p.score}/100` : ''
  return `${state.airport.iata} · ${L('입국', 'Arr')}${arr} · ${label} ${page}/${AIRPORT_PAGE_COUNT}`
}

/** 안경 폭 측정이 pretext 를 쓰는지 확인하는 작은 내보내기(테스트용). */
export const measureLine = (s: string) => getTextWidth(s)
