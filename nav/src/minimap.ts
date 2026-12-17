// 안경 그림 칸(200×144)에 그리는 큰 방향 화살표의 모델 — 순수 함수만.
//
//   ┌─────────────────┐  그림 칸 200×144 (ImageContainer)
//   │                 │  1.1.2 부터 미니 지도(돌아가는 길 선) 대신
//   │      ⬆  ▲       │  "이번에 어디로 꺾는가"를 큰 흰 화살표 하나로 보여 준다.
//   │     ╱ ─         │  화살표는 GPS·나침반이 아니라 지금 안내할 구간(step)의
//   │                 │  종류(TurnKind)로만 정해진다.
//   └─────────────────┘
//
// 그래서 그림은 구간·미리보기·도착 상태가 바뀔 때만 안경으로 보내면 된다
// (1.1.2 — 1초마다 방위가 돌 때마다 그림을 보내 BLE 가 막히던 것을 멈춘다).

import type { ManeuverKind } from './route'

/** 그림 칸 가운데에 그릴 화살표의 종류. */
export type ArrowKind =
  | 'straight'
  | 'slightLeft'
  | 'left'
  | 'sharpLeft'
  | 'slightRight'
  | 'right'
  | 'sharpRight'
  | 'uturn'
  | 'roundabout'
  | 'arrive'
  | 'idle'

export const ARROW_KINDS: readonly ArrowKind[] = [
  'straight',
  'slightLeft',
  'left',
  'sharpLeft',
  'slightRight',
  'right',
  'sharpRight',
  'uturn',
  'roundabout',
  'arrive',
  'idle',
]

/**
 * 구간의 회전 종류(ManeuverKind) → 그림 칸의 큰 화살표.
 * 경로·구간이 없으면 idle(대기 표시), 도착했으면 arrive(목표 원).
 */
export function arrowKindFor(kind: ManeuverKind | null | undefined, arrived = false): ArrowKind {
  if (arrived) return 'arrive'
  switch (kind) {
    case 'straight':
    case 'depart':
    case 'merge':
    case 'rampOn':
    case 'rampOff':
    case 'other':
      return 'straight'
    case 'slightLeft':
      return 'slightLeft'
    case 'left':
      return 'left'
    case 'sharpLeft':
      return 'sharpLeft'
    case 'slightRight':
      return 'slightRight'
    case 'right':
      return 'right'
    case 'sharpRight':
      return 'sharpRight'
    case 'uturn':
      return 'uturn'
    case 'roundabout':
      return 'roundabout'
    case 'arrive':
      return 'arrive'
    default:
      return 'idle'
  }
}

export interface SketchModel {
  /** 그림 칸에 그릴 큰 방향 화살표. */
  arrow: ArrowKind
}

export interface SketchInput {
  /** 지금 안내할 회전(미리보기 중이면 그 구간의 회전). null / 없음 = 대기. */
  step?: ManeuverKind | null
  /** 목적지에 도착했는가. */
  arrived?: boolean
}

/** 그림 한 장의 재료 — 화살표 종류 하나. */
export function buildSketch(input: SketchInput): SketchModel {
  return { arrow: arrowKindFor(input.step ?? null, input.arrived === true) }
}

export interface SketchState {
  arrow: ArrowKind
  /** 지금 걷는 구간 번호(0부터). */
  stepIndex?: number
  /** 미리 보고 있는 구간(0부터). null / 없음 = 지금 구간. */
  preview?: number | null
  arrived?: boolean
  hasRoute?: boolean
  mode?: string
  /** 구간 수 — 경로가 새로 만들어졌는지 가르는 데 쓴다. */
  stepCount?: number
}

/**
 * 그림 칸을 다시 보낼지 가르는 열쇠. 화살표·구간·미리보기·도착·경로가
 * 그대로면 열쇠도 같다 — 그때는 안경으로 그림을 다시 보내지 않는다.
 */
export function sketchKey(state: SketchState): string {
  return [
    state.arrow,
    state.mode ?? '',
    state.hasRoute ? 1 : 0,
    state.stepIndex ?? 0,
    state.preview ?? '',
    state.arrived ? 1 : 0,
    state.stepCount ?? 0,
  ].join('|')
}
