// 안경 HUD 의 세 칸(576×288)에 들어갈 글자 — 순수 함수만.
//
//   ┌ 위   강남역8번출구
//   │      1/4 · 갱신 21:04 · 자동 25초
//   ├ 가운데  360번  3분 후 (2정거장)
//   │        N61번  9분 후 (6정거장)
//   │        2호선 삼성행  5분 후
//   │        472번  곧 도착
//   └ 아래  톡 새로고침 · 더블톡 자동 끄기
//           쓸기 즐겨찾기 1/4
//
// 렌즈 폰트에는 이모지·화살표가 없어 글자만 쓴다(lens.ts 가 지운다).

import { truncateToWidth } from './lens'
import type { LensGeometry } from './lens'

export type StopKind = 'bus' | 'subway'

export interface HudArrival {
  kind: StopKind
  route: string
  dir: string
  etaText: string
  stops: number | null
  last: boolean
}

export interface HudInput {
  /** 지금 보고 있는 즐겨찾기(없으면 null). */
  target: { name: string; kind: StopKind } | null
  /** 몇 번째 즐겨찾기인지(0부터) / 모두 몇 개. */
  index: number
  count: number
  arrivals: HudArrival[]
  /** '갱신 21:04' 같은 짧은 시각. */
  updatedText: string
  auto: boolean
  autoSeconds: number
  /** 지금 받아 오는 중인가. */
  busy: boolean
  /** 오류·안내 한 마디(없으면 ''). */
  note: string
}

export interface HudTexts {
  top: string
  center: string
  bottom: string
}

/** 가운데 칸에 넣는 도착 줄 수 — 150px 상자에 5줄까지 들어가지만 4줄이 읽기 좋다. */
export const CENTER_LINES = 4
export const BOTTOM_LINES = 2

function clip(text: string, geo: LensGeometry): string {
  return truncateToWidth(text, geo.maxWidth, geo.measure)
}

/** 버스 번호 뒤에 '번'을 붙일지 — '360' · 'N61' 은 붙이고 '1남양주' 는 그대로. */
export function routeLabel(route: string, kind: StopKind): string {
  const clean = String(route ?? '').trim()
  if (!clean) return ''
  if (kind === 'subway') return clean
  return /^[A-Z]?\d+(-\d+)?$/.test(clean) ? `${clean}번` : clean
}

/** 도착 한 줄 — 360번  3분 후 (2정거장) / 2호선 삼성행  5분 후. */
export function arrivalLine(item: HudArrival): string {
  const route = routeLabel(item.route, item.kind)
  const eta = String(item.etaText ?? '').trim() || '–'
  const parts: string[] = []
  if (item.kind === 'subway') {
    const dir = String(item.dir ?? '').trim()
    parts.push(`${route}${dir ? ` ${dir}` : ''}`.trim())
    parts.push(eta)
    const line = parts.join(' ')
    return item.last ? `${line} (막차)` : line
  }
  parts.push(route)
  parts.push(eta)
  let line = parts.join(' ')
  if (item.stops !== null && item.stops !== undefined && item.stops > 0) line += ` (${item.stops}정거장)`
  if (item.last) line += ' (막차)'
  return line
}

function titleText(input: HudInput, geo: LensGeometry): string {
  const name = input.target ? input.target.name : 'Even Transit'
  return clip(name, geo)
}

function statusText(input: HudInput, geo: LensGeometry): string {
  const position = input.count > 0 ? `${Math.min(input.index + 1, input.count)}/${input.count}` : '0/0'
  const updated = input.updatedText ? ` · ${input.updatedText}` : ''
  const auto = input.auto ? ` · 자동 ${input.autoSeconds}초` : ' · 자동 꺼짐'
  return clip(`${position}${updated}${auto}`, geo)
}

/** 가운데 칸: 도착 4줄(없으면 왜 없는지). */
export function centerLines(input: HudInput, geo: LensGeometry): string[] {
  if (input.arrivals.length) {
    return input.arrivals.slice(0, CENTER_LINES).map((item) => clip(arrivalLine(item), geo))
  }
  if (!input.target) {
    return [clip('폰에서 정류장·역을 골라 즐겨찾기에 넣으세요', geo)]
  }
  if (input.busy) return [clip('불러오는 중…', geo)]
  const note = String(input.note ?? '').trim()
  if (note) return [clip(note, geo)]
  if (input.target.kind === 'subway') return [clip('지금 도착 예정인 열차가 없습니다', geo)]
  return [clip('지금 도착 예정인 버스가 없습니다', geo)]
}

/** 아래 칸: 무엇을 할 수 있는지. */
export function bottomLines(input: HudInput, geo: LensGeometry): string[] {
  const first = input.auto ? '톡 새로고침 · 더블톡 자동 끄기' : '톡 새로고침 · 더블톡 자동 켜기'
  const second = input.count > 1 ? '쓸기 다음 정류장' : '쓸기 정류장 넘기기'
  return [clip(first, geo), clip(second, geo)].slice(0, BOTTOM_LINES)
}

/** 세 칸의 글자. */
export function hudTexts(input: HudInput, geo: LensGeometry): HudTexts {
  return {
    top: [titleText(input, geo), statusText(input, geo)].join('\n'),
    center: centerLines(input, geo).join('\n'),
    bottom: bottomLines(input, geo).join('\n'),
  }
}

/** 폰에서 쓰는 한 줄 요약(즐겨찾기 목록 아래). */
export function summaryLine(input: HudInput): string {
  if (!input.arrivals.length) return input.busy ? '불러오는 중…' : input.note || '도착 예정 없음'
  return input.arrivals
    .slice(0, CENTER_LINES)
    .map((item) => arrivalLine(item))
    .join(' · ')
}
