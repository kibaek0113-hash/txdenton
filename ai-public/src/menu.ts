// ▶ 안경 홈 메뉴 (576×288) — 처음부터 쓸기로 ▶ 커서를 옮기고, 톡으로 들어가고,
// 두 번 톡으로 상위 메뉴로 돌아간다 (홈에서는 앱 종료).
//
//   ▶ 1. AI 비서 (말로 묻기 · 공항 변경)
//     2. 내 공항 (혼잡도·환율·날씨)
//     3. 라운지 · 흡연실 · 길안내
//     4. 근처 맛집 · 길찾기
//     5. 실시간 뉴스 · 통역
//
// 순수 함수만 둔다 — 렌즈에 보낼 글자와 커서 이동, 구글맵 주소.

import { getTextWidth } from '@evenrealities/pretext'
import { getLang, L } from './i18n'
import type { AirportInfo } from './ft/airports'
import { getCountry, getGuide, type AirportGuide } from './ft/guide'
import { DINING, type DiningSpot } from './ft/diningData'

export type MenuScreen = 'home' | 'facilities' | 'food' | 'news-trans' | 'lounge' | 'smoking' | 'transit'

export interface MenuState {
  screen: MenuScreen
  cursor: number
  /** 라운지 상세에서 보고 있는 라운지 번호 */
  loungeIndex: number
}

export const HOME_COUNT = 5
export const FACILITY_COUNT = 4
export const NEWSTRANS_COUNT = 2

export const LINE_MAX = 552

function fit(text: string): string {
  const raw = String(text ?? '').trimEnd()
  if (getTextWidth(raw) <= LINE_MAX) return raw
  const chars = [...raw]
  while (chars.length) {
    chars.pop()
    const cand = `${chars.join('').trimEnd()}…`
    if (getTextWidth(cand) <= LINE_MAX) return cand
  }
  return '…'
}

export function stepCursor(cursor: number, dir: 'next' | 'prev', count: number): number {
  if (count <= 0) return 0
  const c = ((Math.trunc(cursor) % count) + count) % count
  return dir === 'next' ? (c + 1) % count : (c - 1 + count) % count
}

export function homeItems(): { num: number; label: string }[] {
  return [
    { num: 1, label: L('AI 비서 (말로 묻기 · 공항 변경)', 'AI Assistant (voice · change airport)') },
    { num: 2, label: L('내 공항 (혼잡도·환율·날씨)', 'My Airport (congestion·FX·weather)') },
    { num: 3, label: L('라운지 · 흡연실 · 길안내', 'Lounges · Smoking · Directions') },
    { num: 4, label: L('근처 맛집 · 길찾기', 'Nearby Food · Directions') },
    { num: 5, label: L('실시간 뉴스 · 통역', 'Live News · Translate') },
  ]
}

function cursorList(labels: string[], cursor: number, numbered = false): string[] {
  return labels.map((label, i) => `${i === cursor ? '▶' : ' '} ${numbered ? `${i + 1}. ` : ''}${label}`)
}

/** 홈 메뉴 본문. currentAirport 는 지금 고른 공항의 짧은 이름 + 코드. */
export function homeBody(cursor: number, airportLabel: string): string {
  const c = Math.max(0, Math.min(HOME_COUNT - 1, cursor))
  const items = homeItems()
  const lines = items.map((it, i) => (i === c ? `▶ ${it.num}. ${it.label}` : `   ${it.num}. ${it.label}`))
  lines.push('')
  lines.push(fit(`${L('[내 공항]', '[My airport]')} ${airportLabel}`))
  lines.push(fit(L('쓸기: 메뉴 · 톡: 들어가기 · 두 번 톡: 종료', 'Swipe: menu · Tap: open · 2-tap: exit')))
  return lines.map(fit).join('\n')
}

export function homeCursor(cursor: number, _airportLabel: string): string {
  const c = Math.max(0, Math.min(HOME_COUNT - 1, cursor))
  const label = homeItems()[c]?.label ?? ''
  return fit(`▶ ${c + 1}. ${label} · ${L('톡: 들어가기', 'Tap: open')}`)
}

export function facilityItems(): string[] {
  return [
    L('라운지 위치', 'Lounge locations'),
    L('흡연실 위치', 'Smoking rooms'),
    L('공항→시내 교통', 'Airport → city transport'),
    L('구글맵 열기', 'Open Google Maps'),
  ]
}

export function facilitiesBody(cursor: number, airportLabel: string): string {
  const c = Math.max(0, Math.min(FACILITY_COUNT - 1, cursor))
  const labels = facilityItems()
  const lines = cursorList(labels, c)
  lines.push('')
  lines.push(fit(`${L('[공항]', '[Airport]')} ${airportLabel}`))
  lines.push(fit(L('쓸기: 고르기 · 톡: 보기 · 두 번 톡: 뒤로', 'Swipe: choose · Tap: open · 2-tap: back')))
  return lines.map(fit).join('\n')
}

export function facilitiesCursor(cursor: number): string {
  const c = Math.max(0, Math.min(FACILITY_COUNT - 1, cursor))
  return fit(`▶ ${facilityItems()[c]} · ${L('톡: 보기', 'Tap: open')}`)
}

export function newsTransItems(): string[] {
  return [L('실시간 뉴스', 'Live news'), L('통역 시작', 'Start translation')]
}

export function newsTransBody(cursor: number): string {
  const c = Math.max(0, Math.min(NEWSTRANS_COUNT - 1, cursor))
  const lines = cursorList(newsTransItems(), c)
  lines.push('')
  lines.push(fit(L('쓸기: 고르기 · 톡: 들어가기 · 두 번 톡: 뒤로', 'Swipe: choose · Tap: open · 2-tap: back')))
  return lines.map(fit).join('\n')
}

export function newsTransCursor(cursor: number): string {
  const c = Math.max(0, Math.min(NEWSTRANS_COUNT - 1, cursor))
  return fit(`▶ ${newsTransItems()[c]} · ${L('톡: 들어가기', 'Tap: open')}`)
}

// ── 4. 근처 맛집 · 길찾기 ────────────────────────────────────────────────────

export function foodSpots(code: string): DiningSpot[] {
  return DINING[String(code || '').toUpperCase()]?.spots ?? []
}

export function foodCity(code: string): string {
  return DINING[String(code || '').toUpperCase()]?.q ?? ''
}

export function foodItemLabel(spot: DiningSpot): string {
  return [spot.n, spot.d, spot.a].filter(Boolean).join(' · ')
}

export function foodBody(cursor: number, code: string, airport: AirportInfo | null): string {
  const spots = foodSpots(code)
  const title = `${L('근처 맛집', 'Nearby food')} · ${airport ? L(airport.city, airport.en) : foodCity(code)}`
  if (!spots.length) {
    return [
      fit(title),
      '',
      fit(L('이 공항 주변 맛집 목록이 아직 없어요.', 'No restaurant list for this airport yet.')),
      fit(L('두 번 톡: 뒤로', '2-tap: back')),
    ].join('\n')
  }
  const c = Math.max(0, Math.min(spots.length - 1, cursor))
  const lines = [fit(title), '']
  spots.forEach((s, i) => lines.push(fit(`${i === c ? '▶' : ' '} ${i + 1}. ${foodItemLabel(s)}`)))
  lines.push('')
  lines.push(fit(L('쓸기: 고르기 · 톡: 구글맵 도보 길안내 · 두 번 톡: 뒤로', 'Swipe: choose · Tap: walking directions · 2-tap: back')))
  return lines.join('\n')
}

export function foodCursor(cursor: number, code: string): string {
  const spots = foodSpots(code)
  if (!spots.length) return fit(`▶ ${L('근처 맛집', 'Nearby food')} · ${L('목록 없음', 'none')}`)
  const c = Math.max(0, Math.min(spots.length - 1, cursor))
  return fit(`▶ ${spots[c].n} · ${L('톡: 구글맵 길안내', 'Tap: Google Maps')}`)
}

// ── 3. 라운지 · 흡연실 · 교통 상세 ──────────────────────────────────────────

export function loungeCount(guide: AirportGuide | null): number {
  return guide?.lounges.length ?? 0
}

export function loungeBody(guide: AirportGuide | null, index: number, airportLabel: string): string {
  const title = `${L('라운지 위치', 'Lounge locations')} · ${airportLabel}`
  if (!guide || !guide.lounges.length) {
    return [fit(title), '', fit(L('라운지 정보가 없어요.', 'No lounge info.')), fit(L('두 번 톡: 뒤로', '2-tap: back'))].join('\n')
  }
  const i = ((Math.trunc(index) % guide.lounges.length) + guide.lounges.length) % guide.lounges.length
  const l = guide.lounges[i]
  const where = [l.terminal, l.loc].filter(Boolean).join(' · ')
  const hours = [l.hours, l.stayH ? L(`최대 ${l.stayH}시간`, `max ${l.stayH}h`) : ''].filter(Boolean).join(' · ')
  const cards = l.cards.length ? `${L('카드', 'Cards')}: ${l.cards.join(' · ')}` : ''
  const facts = [l.shower ? L('샤워', 'Shower') : '', l.smoking ? L('흡연', 'Smoking') : ''].filter(Boolean).join(' · ')
  const lines = [
    fit(`${title} (${i + 1}/${guide.lounges.length})`),
    '',
    fit(`${i === 0 ? '▶' : ' '} ${l.name}${l.closed ? L(' (휴관)', ' (closed)') : ''}`),
    fit(where || L('위치 정보 없음', 'No location info')),
    fit(hours),
  ]
  if (cards) lines.push(fit(cards))
  if (facts) lines.push(fit(facts))
  if (l.closed && l.note) lines.push(fit(l.note))
  lines.push(fit(L('톡: 다음 라운지 · 두 번 톡: 뒤로', 'Tap: next lounge · 2-tap: back')))
  return lines.join('\n')
}

export function loungeCursor(_guide: AirportGuide | null, _index: number, airportLabel: string): string {
  return fit(`▶ ${L('라운지', 'Lounge')} ${airportLabel} · ${L('톡: 다음', 'Tap: next')}`)
}

export function smokingBody(guide: AirportGuide | null, airportLabel: string): string {
  const title = `${L('흡연실 위치', 'Smoking rooms')} · ${airportLabel}`
  if (!guide) return [fit(title), '', fit(L('흡연실 정보가 없어요.', 'No smoking room info.')), fit(L('톡/두 번 톡: 뒤로', 'Tap / 2-tap: back'))].join('\n')
  const s = guide.smoking
  const none = (v: string) => (v === '__none__' || !v ? L('없음', 'none') : v)
  const lines = [
    fit(title),
    '',
    fit(`${L('국제선 · 보안검색 후', 'Intl · airside')}: ${none(s.intl.airside)}`),
    fit(`${L('국제선 · 일반 구역', 'Intl · public')}: ${none(s.intl.landside)}`),
    fit(`${L('국내선 · 보안검색 후', 'Dom · airside')}: ${none(s.dom.airside)}`),
    fit(`${L('국내선 · 일반 구역', 'Dom · public')}: ${none(s.dom.landside)}`),
    '',
    fit(L('톡: 뒤로 · 두 번 톡: 시설 메뉴', 'Tap: back · 2-tap: facilities')),
  ]
  return lines.join('\n')
}

export function transitBody(guide: AirportGuide | null, airportLabel: string): string {
  const title = `${L('공항→시내 교통', 'Airport → city transport')} · ${airportLabel}`
  if (!guide) return [fit(title), '', fit(L('교통 정보가 없어요.', 'No transport info.')), fit(L('톡/두 번 톡: 뒤로', 'Tap / 2-tap: back'))].join('\n')
  const cur = guide.transit.currency || 'USD'
  const num = (n: number) => n.toLocaleString('en-US')
  const fare = (a: number, b: number) => {
    const lo = Math.min(a, b)
    const hi = Math.max(a, b)
    if (getLang() === 'en') return lo === hi ? `${num(lo)} ${cur}` : `${num(lo)}–${num(hi)} ${cur}`
    if (lo === hi) return `${lo >= 10000 ? `${lo / 10000}만` : num(lo)}${cur === 'VND' ? '동' : cur === 'THB' ? '바트' : cur === 'KRW' ? '원' : cur}`
    const unit = cur === 'VND' ? '동' : cur === 'THB' ? '바트' : cur === 'KRW' ? '원' : cur
    if (cur === 'VND' && lo >= 10000) return `${lo / 10000}~${hi / 10000}만${unit}`
    return `${num(lo)}~${num(hi)}${unit}`
  }
  const km = (m: { timeMin: number; timeMax: number; priceMin: number; priceMax: number; name: string } | undefined, tag: string) =>
    m ? `${tag} ${m.name} ${m.timeMin}~${m.timeMax}${L('분', ' min')} · ${fare(m.priceMin, m.priceMax)}` : ''
  const lines = [
    fit(title),
    '',
    fit(km(guide.transit.modes.taxi, L('택시', 'Taxi'))),
    fit(km(guide.transit.modes.railbus, `  ${L('대중교통', 'Transit')}`)),
    fit(km(guide.transit.modes.private, `  ${L('픽업', 'Transfer')}`)),
    '',
    fit(L('구글맵: 시설 메뉴 4번 · 톡: 뒤로 · 두 번 톡: 시설 메뉴', 'Maps: facility #4 · Tap: back · 2-tap: facilities')),
  ]
  return lines.filter(Boolean).join('\n')
}

// ── 구글맵 주소 ──────────────────────────────────────────────────────────────

/** 공항 위치의 도보 길안내 (구글맵). */
export function airportMapsUrl(airport: AirportInfo | null): string {
  const g = airport ? getGuide(airport.iata) : null
  const coords = g?.coords
  const dest =
    coords && Number.isFinite(coords[0]) && coords[1] !== undefined && coords[0] !== 0
      ? `${coords[0]},${coords[1]}`
      : `${airport?.en || ''} Airport`
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(dest)}&travelmode=walking`
}

/** 맛집 하나의 구글맵 도보 길안내. */
export function foodMapsUrl(spot: DiningSpot, code: string, airport: AirportInfo | null): string {
  const city = foodCity(code) || airport?.en || ''
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(`${spot.n} ${city}`.trim())}&travelmode=walking`
}

/** 국제선 출국 라운지가 있는 터미널·층을 한 줄로 (음성 안내·폰 표시용). */
export function loungeWalkHint(guide: AirportGuide | null, code: string): string {
  if (!guide || !guide.lounges.length) return ''
  const l = guide.lounges.find((x) => !x.closed && x.zone === 'intl') ?? guide.lounges[0]
  const country = getCountry(code)
  void country
  return `${l.name} · ${[l.terminal, l.loc].filter(Boolean).join(' · ')}`
}
