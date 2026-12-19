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
import { DINING_KO } from './ft/diningDataKo'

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

// ── 네이티브 리스트 메뉴 (menu 레이아웃: 안경 펌웨어가 고르기·스크롤을 한다) ──────
// 각 항목은 네이티브 ListContainerProperty 의 itemName 한 줄이고, 상태줄 글자는
// 하단 리스트 위 1줄 STATUS_ID 로 간다. 라벨은 렌즈 한 줄 폭(552px)과 SDK 의
// itemName 한도(64자)에 맞춰 자른다.

/** Even Hub SDK 의 ListItemContainerProperty.itemName 한도. */
export const LIST_ITEM_CHARS = 64

function fitItem(text: string): string {
  const f = fit(text)
  const chars = [...f]
  if (chars.length <= LIST_ITEM_CHARS) return f
  return `${chars.slice(0, LIST_ITEM_CHARS - 1).join('').trimEnd()}…`
}

export function homeList(): string[] {
  return homeItems().map((it) => fitItem(`${it.num}. ${it.label}`))
}

/** 홈 메뉴 상태줄: 지금 고른 공항 (탭 막대의 대괄호는 하나만 둔다). */
export function homeStatus(airportLabel: string): string {
  return fit(`${L('내 공항', 'My airport')} · ${airportLabel}`)
}

/** 홈 메뉴 본문(글자판) — 예전 본문 미러·테스트용. */
export function homeBody(cursor: number, airportLabel: string): string {
  const c = Math.max(0, Math.min(HOME_COUNT - 1, cursor))
  const lines = homeList().map((item, i) => fit(i === c ? `▶ ${item}` : `   ${item}`))
  lines.push('')
  lines.push(fit(`${L('[내 공항]', '[My airport]')} ${airportLabel}`))
  lines.push(fit(L('쓸기: 메뉴 · 톡: 들어가기 · 두 번 톡: 종료', 'Swipe: menu · Tap: open · 2-tap: exit')))
  return lines.join('\n')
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

export function facilityList(): string[] {
  return facilityItems().map((s) => fitItem(s))
}

/** 시설 하위 메뉴 상태줄: 지금 공항. */
export function facilitiesStatus(airportLabel: string): string {
  return fit(`${L('공항', 'Airport')} · ${airportLabel}`)
}

export function facilitiesBody(cursor: number, airportLabel: string): string {
  const c = Math.max(0, Math.min(FACILITY_COUNT - 1, cursor))
  const lines = cursorList(facilityList(), c)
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

export function newsTransList(): string[] {
  return newsTransItems().map((s) => fitItem(s))
}

export function newsTransStatus(): string {
  return fit(L('실시간 뉴스 · 통역', 'Live news · Translate'))
}

export function newsTransBody(cursor: number): string {
  const c = Math.max(0, Math.min(NEWSTRANS_COUNT - 1, cursor))
  const lines = cursorList(newsTransList(), c)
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
  const key = String(code || '').toUpperCase()
  if (getLang() !== 'en') {
    const ko = DINING_KO[key]?.q
    if (ko) return ko
  }
  return DINING[key]?.q ?? ''
}

/**
 * 한 맛집의 표시 이름·대표메뉴·지역. 한국어 모드에서는 DINING_KO 의 한국어판을 쓰고,
 * 영어 모드(또는 한국어판이 없는 공항)에서는 원본 FastTrack Radar 글자를 그대로 쓴다.
 * 길찾기에는 원본 이름(spot.n)을 쓴다 — 구글맵이 현지 이름을 가장 잘 안다.
 */
export function foodItemView(spot: DiningSpot, code = '', index = 0): { n: string; d: string; a: string } {
  if (getLang() !== 'en') {
    const ko = DINING_KO[String(code || '').toUpperCase()]?.spots[index]
    if (ko) return { n: ko.n || spot.n, d: ko.d || spot.d, a: ko.a || spot.a }
  }
  return { n: spot.n, d: spot.d, a: spot.a }
}

export function foodItemLabel(spot: DiningSpot, code = '', index = 0): string {
  const v = foodItemView(spot, code, index)
  return [v.n, v.d, v.a].filter(Boolean).join(' · ')
}

/** 네이티브 리스트의 맛집 항목들 (1. 이름 · 대표메뉴 · 지역). */
export function foodList(code: string, airport: AirportInfo | null = null): string[] {
  void airport
  return foodSpots(code).map((s, i) => fitItem(`${i + 1}. ${foodItemLabel(s, code, i)}`))
}

/** 맛집 목록 상태줄: `근처 맛집 · 서울(인천)`. */
export function foodStatus(code: string, airport: AirportInfo | null = null): string {
  const spots = foodSpots(code)
  const title = `${L('근처 맛집', 'Nearby food')} · ${airport ? L(airport.city, airport.en) : foodCity(code)}`
  return fit(spots.length ? title : `${title} · ${L('목록 없음', 'none')}`)
}

export function foodBody(cursor: number, code: string, airport: AirportInfo | null): string {
  const spots = foodSpots(code)
  const title = foodStatus(code, airport)
  if (!spots.length) {
    return [
      fit(title),
      '',
      fit(L('이 공항 주변 맛집 목록이 아직 없어요.', 'No restaurant list for this airport yet.')),
      fit(L('두 번 톡: 뒤로', '2-tap: back')),
    ].join('\n')
  }
  const c = Math.max(0, Math.min(spots.length - 1, cursor))
  const items = foodList(code, airport)
  const lines = [fit(title), '']
  items.forEach((item, i) => lines.push(fit(`${i === c ? '▶' : ' '} ${item}`)))
  lines.push('')
  lines.push(fit(L('쓸기: 고르기 · 톡: 구글맵 도보 길안내 · 두 번 톡: 뒤로', 'Swipe: choose · Tap: walking directions · 2-tap: back')))
  return lines.join('\n')
}

export function foodCursor(cursor: number, code: string): string {
  const spots = foodSpots(code)
  if (!spots.length) return fit(`▶ ${L('근처 맛집', 'Nearby food')} · ${L('목록 없음', 'none')}`)
  const c = Math.max(0, Math.min(spots.length - 1, cursor))
  const v = foodItemView(spots[c], code, c)
  return fit(`▶ ${v.n} · ${L('톡: 구글맵 길안내', 'Tap: Google Maps')}`)
}

// ── 3. 라운지 · 흡연실 · 교통 상세 ──────────────────────────────────────────

export function loungeCount(guide: AirportGuide | null): number {
  return guide?.lounges.length ?? 0
}

export function loungeBody(guide: AirportGuide | null, index: number, airportLabel: string): string {
  const title = `${L('라운지 위치', 'Lounge locations')} · ${airportLabel}`
  if (!guide || !guide.lounges.length) {
    return [fit(title), fit(L('라운지 정보가 없어요.', 'No lounge info.')), fit(L('두 번 톡: 뒤로', '2-tap: back'))].join('\n')
  }
  const i = ((Math.trunc(index) % guide.lounges.length) + guide.lounges.length) % guide.lounges.length
  const l = guide.lounges[i]
  const where = [l.terminal, l.loc].filter(Boolean).join(' · ')
  const hours = [l.hours, l.stayH ? L(`최대 ${l.stayH}시간`, `max ${l.stayH}h`) : ''].filter(Boolean).join(' · ')
  const cards = l.cards.length ? `${L('카드', 'Cards')}: ${l.cards.join(' · ')}` : ''
  const facts = [l.shower ? L('샤워', 'Shower') : '', l.smoking ? L('흡연', 'Smoking') : ''].filter(Boolean).join(' · ')
  // 7줄 안으로: 제목 · 이름 · 위치 · 운영시간 · 카드/편의 · 휴관 안내 · 안내줄.
  const meta = [cards, facts].filter(Boolean).join(' · ')
  const lines = [
    fit(`${title} (${i + 1}/${guide.lounges.length})`),
    fit(`${i === 0 ? '▶' : ' '} ${l.name}${l.closed ? L(' (휴관)', ' (closed)') : ''}`),
    fit(where || L('위치 정보 없음', 'No location info')),
  ]
  if (hours) lines.push(fit(hours))
  if (meta) lines.push(fit(meta))
  if (l.closed && l.note) lines.push(fit(l.note))
  lines.push(fit(L('톡: 다음 라운지 · 두 번 톡: 뒤로', 'Tap: next lounge · 2-tap: back')))
  return lines.join('\n')
}

export function loungeCursor(guide: AirportGuide | null, index: number, airportLabel: string): string {
  const count = guide?.lounges.length ?? 0
  if (!count) return fit(`${L('라운지 위치', 'Lounge locations')} · ${airportLabel}`)
  const i = ((Math.trunc(index) % count) + count) % count
  return fit(`${L('라운지 위치', 'Lounge locations')} · ${airportLabel} (${i + 1}/${count})`)
}

export function smokingBody(guide: AirportGuide | null, airportLabel: string): string {
  const title = `${L('흡연실 위치', 'Smoking rooms')} · ${airportLabel}`
  if (!guide) return [fit(title), fit(L('흡연실 정보가 없어요.', 'No smoking room info.')), fit(L('톡/두 번 톡: 뒤로', 'Tap / 2-tap: back'))].join('\n')
  const s = guide.smoking
  const none = (v: string) => (v === '__none__' || !v ? L('없음', 'none') : v)
  const lines = [
    fit(title),
    fit(`${L('국제선 · 보안검색 후', 'Intl · airside')}: ${none(s.intl.airside)}`),
    fit(`${L('국제선 · 일반 구역', 'Intl · public')}: ${none(s.intl.landside)}`),
    fit(`${L('국내선 · 보안검색 후', 'Dom · airside')}: ${none(s.dom.airside)}`),
    fit(`${L('국내선 · 일반 구역', 'Dom · public')}: ${none(s.dom.landside)}`),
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

/** 맛집 하나의 구글맵 도보 길안내 (지도에는 현지·원본 이름을 그대로 쓴다). */
export function foodMapsUrl(spot: DiningSpot, code: string, airport: AirportInfo | null): string {
  const city = DINING[String(code || '').toUpperCase()]?.q || airport?.en || ''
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
