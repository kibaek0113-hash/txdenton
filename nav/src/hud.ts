// 안경 HUD 의 세 칸(576×288)에 들어갈 글자 — 순수 함수만.
//
//   ┌ 위   목적지 · 도보 / 2.4km 남음 · 31분 · 18:42 도착
//   ├ 가운데   120m 후 우회전
//   │        Nguyen Van Linh
//   │        (빈 줄)
//   │        구간 3/12
//   └ 아래  다음: 350m 후 좌회전 · Hung Vuong
//            쓸기: 구간 · 톡: 안내 시작 · 더블톡: 중지
//
// 방향 화살표는 글자가 아니라 옆 그림 칸(minimap-draw)의 큰 픽셀 화살표가
// 맡는다(1.1.2). 가운데 글자 칸은 거리·회전·도로명만 담아 넓고 읽기 쉽게 둔다.
// 렌즈 폰트에는 화살표 글자(↑ ↰ ↱)가 없어서 ASCII 아이콘(>>>)을 한 줄 차지하게
// 넣던 것을 1.1.2 에서 뺐다.

import { formatDistance, formatDuration, formatEta } from './geo'
import { clampLines, truncateToWidth } from './lens'
import type { RouteStep, TravelMode } from './route'

export interface HudGeometry {
  maxWidth: number
  measure: (text: string) => number
}

export interface HudTexts {
  top: string
  center: string
  bottom: string
}

export interface HudInput {
  destination: string
  mode: TravelMode
  hasRoute: boolean
  navigating: boolean
  arrived: boolean
  /** 남은 거리·시간(경로가 있으면). */
  remaining: { distance: number; duration: number; toTurn: number } | null
  /** 지금 향하는 회전(경로가 있고 다음 step 이 있으면). */
  step: RouteStep | null
  /** 그다음 회전(아래 줄 미리보기). */
  next: RouteStep | null
  /** 그다음 회전까지의 거리(지금 위치 → 다음 회전 → 그다음 회전). */
  nextDistance: number
  /** 몇 번째 구간인지 / 전체. */
  stepNo: number
  stepCount: number
  /** 손으로 넘겨 보고 있는 구간(0부터). null 이면 지금 구간. */
  preview: number | null
  /** 미리보기 중 그 구간의 회전. */
  previewStep?: RouteStep | null
  /** 경로를 못 받았을 때의 한 마디. */
  locationNote?: string
  /** 목적지는 골랐는데 새 경로를 계산하는 중(모드를 바꿨을 때). */
  routePending?: boolean
}

export const MODE_LABEL: Record<TravelMode, string> = {
  foot: '도보',
  driving: '차량',
}

/** 가운데·아래 칸의 줄 수(glasses.ts 의 상자 높이와 맞춘 값). */
export const CENTER_LINES = 5
export const BOTTOM_LINES = 2

function clip(text: string, geo: HudGeometry): string {
  return truncateToWidth(text, geo.maxWidth, geo.measure)
}

function statusText(input: HudInput): string {
  if (input.arrived) return `도착 · ${MODE_LABEL[input.mode]}`
  if (!input.hasRoute) {
    if (input.routePending) return `경로 계산 중 · ${MODE_LABEL[input.mode]}`
    return input.locationNote ?? (input.destination ? '위치를 받는 중…' : '목적지를 골라 주세요')
  }
  const rem = input.remaining
  if (!rem) return MODE_LABEL[input.mode]
  const head = `${formatDistance(rem.distance)} 남음 · ${formatDuration(rem.duration)}`
  if (!input.navigating) return `${head} · ${MODE_LABEL[input.mode]}`
  const eta = formatEta(rem.duration)
  return eta ? `${head} · ${eta} 도착` : head
}

/** 아래 칸 첫 줄: 그다음 회전 미리보기. */
function nextLine(input: HudInput): string {
  if (input.arrived) return '안내를 마쳤습니다'
  if (!input.hasRoute) return '폰에서 목적지를 검색하세요'
  if (input.preview !== null) {
    return `구간 ${input.preview + 1}/${input.stepCount} 미리보기`
  }
  const next = input.next
  if (!next) return '이 구간을 지나면 목적지'
  if (next.kind === 'arrive') return '이 구간을 지나면 목적지'
  return `다음: ${formatDistance(input.nextDistance)} 후 ${next.instruction}${next.road ? ` · ${next.road}` : ''}`
}

/** 아래 칸 둘째 줄: 지금 무엇을 할 수 있는지. */
function helpLine(input: HudInput): string {
  if (input.arrived) return '톡: 새 목적지 · 더블톡: 안내 끄기'
  if (!input.hasRoute) return '톡: 위치 갱신'
  if (input.preview !== null) return '톡: 지금 구간으로 · 쓸기: 구간 넘기기'
  if (input.navigating) return '쓸기: 구간 · 톡: 위치 갱신 · 더블톡: 중지'
  return '톡: 안내 시작 · 쓸기: 구간 보기'
}

/** 가운데 칸: 거리·회전 + 도로명 + 구간(화살표는 옆 그림 칸이 맡는다). */
export function centerLines(input: HudInput, geo: HudGeometry): string[] {
  const lines: string[] = []
  const previewing = input.preview !== null
  const step = previewing ? (input.previewStep ?? input.step) : input.step

  if (input.arrived) {
    lines.push(clip('목적지 도착', geo))
    const name = input.destination ? clip(input.destination, geo) : ''
    lines.push(name || ' ')
    return lines.slice(0, CENTER_LINES)
  }

  if (!input.hasRoute || !step) {
    const head = input.routePending
      ? '경로를 다시 계산하는 중…'
      : input.hasRoute
        ? '경로를 받는 중…'
        : input.destination
          ? (input.locationNote ?? '위치를 받는 중…')
          : '목적지 없음'
    lines.push(clip(head, geo))
    return lines.slice(0, CENTER_LINES)
  }

  const distance = previewing ? step.distance : (input.remaining?.toTurn ?? step.distance)
  const head =
    step.kind === 'arrive'
      ? '목적지 도착'
      : step.kind === 'depart'
        ? '출발'
        : `${formatDistance(distance)} 후 ${step.instruction}`
  const headLines = clampLines(head, { ...geo, maxLines: 2 }, 2)
  lines.push(...headLines)

  if (step.road) lines.push(clip(step.road, geo))
  while (lines.length < CENTER_LINES - 1) lines.push(' ')
  lines.push(clip(previewing ? `구간 ${input.preview! + 1}/${input.stepCount} 미리보기` : `구간 ${input.stepNo}/${input.stepCount}`, geo))
  return lines.slice(0, CENTER_LINES)
}

/** 세 칸의 글자. */
export function hudTexts(input: HudInput, geo: HudGeometry): HudTexts {
  const title = input.destination ? `${input.destination} · ${MODE_LABEL[input.mode]}` : `Even Navi · ${MODE_LABEL[input.mode]}`
  const topLines = [clip(title, geo), clip(statusText(input), geo)]
  const bottom = [clip(nextLine(input), geo), clip(helpLine(input), geo)]
  return {
    top: topLines.join('\n'),
    center: centerLines(input, geo).join('\n'),
    bottom: bottom.join('\n'),
  }
}

/** 안내를 시작할 때 이어폰으로 읽는 한 마디. */
export function startLine(input: HudInput, routeTotal: { distance: number; duration: number } | null): string {
  const dest = input.destination || '목적지'
  if (!routeTotal) return `${dest} 안내를 시작합니다.`
  return `${dest}까지 ${formatDistance(routeTotal.distance)}, ${formatDuration(routeTotal.duration)}입니다. 안내를 시작합니다.`
}

/** 안내를 멈출 때 읽는 한 마디. */
export const STOP_LINE = '안내를 멈췄습니다.'
