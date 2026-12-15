// 안경 그림 칸(미니 지도 + 나침반)의 좌표 — 순수 함수만.
//
// 걷는 중에는 지도가 "내가 보는 방향이 위"로 있어야 한다(heading-up). 그래서
// 경로 좌표를 내 자리 기준 동/북(m)으로 옮긴 뒤, 내가 보는 방위만큼 돌려
// 그림자를 만든다.
//
//   ┌─────────────────┐  그림 칸 200×144 (ImageContainer)
//   │              N↗ │  나침반(방위를 알 때만)
//   │        ╱        │  경로(굵은 선, 앞 150~200m)
//   │   ┌───╱         │  다음 회전 지점에 큰 화살표
//   │   │             │
//   │   ▲             │  내 자리(아래 가운데, 언제나 위를 봄)
//   └─────────────────┘
//
// 좌표는 0..1 정규화해서 돌려준다(폰 미리보기는 같은 그림을 2배로 그린다).

import { haversine, type LatLon } from './geo'
import type { ManeuverKind, TravelMode } from './route'

/** 그림 속 내 자리 — 아래쪽 가운데(앞쪽 길이 더 보이게). */
export const ME_X = 0.5
export const ME_Y = 0.86

/** 그림 높이의 절반이 담는 거리(m). 걷기는 150m, 차는 300m. */
export function sketchRadius(mode: TravelMode): number {
  return mode === 'foot' ? 150 : 300
}

/** 평면 근사에 쓰는 위도 1도의 거리(m). */
export const METERS_PER_DEG_LAT = 110_574
/** 경도 1도의 거리(m) — 위도에 따라 줄어든다. */
export function metersPerDegLon(lat: number): number {
  return 111_320 * Math.max(0.05, Math.cos((lat * Math.PI) / 180))
}

export interface SketchPoint {
  x: number
  y: number
}

export interface SketchTurn {
  at: SketchPoint
  /** 회전한 뒤 진행할 방향 — 화면 위에서 시계방향 각도(0 = 위). */
  angle: number
  kind: ManeuverKind
}

export interface SketchModel {
  kind: 'route' | 'compass'
  me: SketchPoint
  /** 지나온 자리에서 앞으로 갈 길(0..1). */
  path: SketchPoint[]
  turn: SketchTurn | null
  /** 도착 지점(경로가 있을 때). */
  destination: SketchPoint | null
  /** 북쪽이 화면 위에서 시계방향으로 몇 도(음수 = 왼쪽). 방위를 모르면 null. */
  northAngle: number | null
  /** 그림 높이의 절반이 담는 거리(m) — 축척. */
  radius: number
  /** 그림의 기준 방위(0..360). 방위를 몰라 길을 위로만 맞춘 경우도 있다. */
  heading: number
  /** 나침반 방위를 실제로 아는가(N 화살표를 그릴지). */
  northKnown: boolean
}

export interface SketchInput {
  /** 경로 좌표(있으면). */
  points: readonly LatLon[]
  here: LatLon | null
  /** 내가 보는 방위(0..360). null 이면 경로 방위로 대신한다. */
  heading: number | null
  /** 다음 회전 지점과 종류. */
  turn: { at: LatLon; kind: ManeuverKind } | null
  destination?: LatLon | null
  arrived?: boolean
  mode: TravelMode
  /** 그림 칸의 가로/세로 비율 — 픽셀 비율(정사각)을 맞추는 데 쓴다. */
  aspect: number
}

/** 내 자리 기준 동/북 오프셋(m). 북이 +. */
export function localOffset(here: LatLon, target: LatLon): { east: number; north: number } {
  const lat = (here.lat + target.lat) / 2
  return {
    east: (target.lon - here.lon) * metersPerDegLon(lat),
    north: (target.lat - here.lat) * METERS_PER_DEG_LAT,
  }
}

/** 북 기준 시계방향 방위(0..360). */
export function bearingBetween(from: LatLon, to: LatLon): number {
  const { east, north } = localOffset(from, to)
  if (!east && !north) return 0
  const deg = (Math.atan2(east, north) * 180) / Math.PI
  return ((deg % 360) + 360) % 360
}

/**
 * 한 점을 그림 좌표로. `heading` 이 위쪽(12시), 축척은 그림 높이 절반 = radius.
 * `aspect` = 칸 가로/세로 — 가로세로 비율이 같아야 길이 안 늘어난다.
 */
export function projectToSketch(
  target: LatLon,
  here: LatLon,
  heading: number,
  radius: number,
  aspect: number,
): SketchPoint {
  const { east, north } = localOffset(here, target)
  const rad = (heading * Math.PI) / 180
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)
  // 보는 방향이 위(+up), 그 오른쪽이 +x.
  const right = east * cos - north * sin
  const up = east * sin + north * cos
  const perMeter = 0.5 / Math.max(1, radius)
  return {
    x: ME_X + (right * perMeter) / Math.max(0.2, aspect),
    y: ME_Y - up * perMeter,
  }
}

/** `points` 중 `here` 에 가장 가까운 점의 번호. */
export function nearestIndex(points: readonly LatLon[], here: LatLon): number {
  let best = 0
  let bestD = Number.POSITIVE_INFINITY
  for (let i = 0; i < points.length; i++) {
    const d = haversine(here, points[i])
    if (d < bestD) {
      bestD = d
      best = i
    }
  }
  return best
}

/**
 * 지금 자리 주변만 잘라 낸다 — 뒤로 `backM`, 앞으로 `aheadM` 만큼.
 * 경로가 되돌아 나가는 구간까지 한꺼번에 그리면 그림이 엉킨다.
 */
export function slicePath(
  points: readonly LatLon[],
  here: LatLon,
  backM: number,
  aheadM: number,
): LatLon[] {
  if (points.length < 2) return points.slice()
  const at = nearestIndex(points, here)
  let start = at
  let back = 0
  while (start > 0 && back < backM) {
    back += haversine(points[start], points[start - 1])
    start -= 1
  }
  let end = at
  let ahead = 0
  while (end < points.length - 1 && ahead < aheadM) {
    ahead += haversine(points[end], points[end + 1])
    end += 1
  }
  return points.slice(start, end + 1)
}

/** 지금 자리에서 `meters` 앞쪽 지점까지의 방위 — 방위를 모를 때 길을 위로 둔다. */
export function bearingAhead(points: readonly LatLon[], here: LatLon, meters = 25): number | null {
  if (points.length < 2) return null
  const at = nearestIndex(points, here)
  let index = at
  let walked = 0
  while (index < points.length - 1 && walked < meters) {
    walked += haversine(points[index], points[index + 1])
    index += 1
  }
  if (index === at) {
    // 마지막 점 근처 — 들어온 방향을 쓴다.
    return index > 0 ? bearingBetween(points[index - 1], points[index]) : null
  }
  return bearingBetween(points[at], points[index])
}

/** 회전 지점을 지난 뒤의 진행 방위 — 화살표가 가리킬 방향. */
export function bearingAfterTurn(points: readonly LatLon[], at: LatLon): number | null {
  if (points.length < 2) return null
  const index = nearestIndex(points, at)
  const from = points[index]
  const to = points[Math.min(points.length - 1, index + 1)]
  if (!from || !to || (from.lat === to.lat && from.lon === to.lon)) {
    return index > 0 ? bearingBetween(points[index - 1], points[index]) : null
  }
  return bearingBetween(from, to)
}

/** 화면 위 기준 시계방향 각도로 바꾼다(-180..180). */
function relativeAngle(deg: number, up: number): number {
  const diff = (((deg - up) % 360) + 540) % 360 - 180
  return diff === -180 ? 180 : diff
}

/** 그림 한 장의 재료를 만든다. */
export function buildSketch(input: SketchInput): SketchModel {
  const radius = sketchRadius(input.mode)
  const aspect = Math.min(4, Math.max(0.3, input.aspect || 1))
  const here = input.here
  const hasRoute = !!here && input.points.length >= 2
  const path = hasRoute ? slicePath(input.points, here!, radius * 0.5, radius * 1.8) : []
  const fallback = hasRoute ? bearingAhead(input.points, here!, 25) : null
  const up = input.heading !== null ? input.heading : (fallback ?? 0)
  const northKnown = input.heading !== null

  const me: SketchPoint = { x: ME_X, y: ME_Y }
  const model: SketchModel = {
    kind: hasRoute ? 'route' : 'compass',
    me,
    path: path.map((point) => projectToSketch(point, here!, up, radius, aspect)),
    turn: null,
    destination: null,
    northAngle: northKnown ? -up : null,
    radius,
    heading: up,
    northKnown,
  }

  if (!hasRoute) return model

  if (input.destination && input.arrived) {
    model.destination = projectToSketch(input.destination, here!, up, radius, aspect)
    return model
  }

  if (input.turn) {
    const after = bearingAfterTurn(input.points, input.turn.at)
    model.turn = {
      at: projectToSketch(input.turn.at, here!, up, radius, aspect),
      angle: after === null ? 0 : relativeAngle(after, up),
      kind: input.turn.kind,
    }
  }
  if (input.destination) {
    model.destination = projectToSketch(input.destination, here!, up, radius, aspect)
  }
  return model
}

/** 그림 밖으로 너무 멀리 나간 점인가(그리기 전에 버리면 선이 덜 엉킨다). */
export function insideSketch(point: SketchPoint, margin = 0.35): boolean {
  return (
    point.x >= -margin &&
    point.x <= 1 + margin &&
    point.y >= -margin &&
    point.y <= 1 + margin
  )
}
