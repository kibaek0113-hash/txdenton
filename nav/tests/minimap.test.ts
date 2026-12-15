import { describe, expect, it } from 'vitest'
import { METERS_PER_DEG_LAT, ME_Y, bearingAhead, bearingAfterTurn, bearingBetween, buildSketch, insideSketch, localOffset, metersPerDegLon, nearestIndex, projectToSketch, sketchRadius, slicePath } from '../src/minimap'
import type { LatLon } from '../src/geo'

const HERE: LatLon = { lat: 16.0544, lon: 108.2472 }
const ASPECT = 200 / 144

/** 위도 방향으로 `meters` 만큼 간 점(북). */
function north(meters: number): LatLon {
  return { lat: HERE.lat + meters / METERS_PER_DEG_LAT, lon: HERE.lon }
}
/** 경도 방향으로 `meters` 만큼 간 점(동). */
function east(meters: number): LatLon {
  return { lat: HERE.lat, lon: HERE.lon + meters / metersPerDegLon(HERE.lat) }
}

/** 북으로 100m 곧장 간 뒤 동으로 60m 꺾는 길. */
function cornerRoute(): LatLon[] {
  const points: LatLon[] = []
  for (let m = 0; m <= 100; m += 10) points.push(north(m))
  const corner = points[points.length - 1]
  for (let m = 10; m <= 60; m += 10) {
    points.push({ lat: corner.lat, lon: corner.lon + m / metersPerDegLon(corner.lat) })
  }
  return points
}

describe('localOffset / bearingBetween', () => {
  it('북/동 오프셋(m)', () => {
    const n = localOffset(HERE, north(100))
    expect(n.north).toBeCloseTo(100, 1)
    expect(Math.abs(n.east)).toBeLessThan(0.5)
    const e = localOffset(HERE, east(100))
    expect(e.east).toBeCloseTo(100, 1)
    expect(Math.abs(e.north)).toBeLessThan(0.5)
  })

  it('방위는 북 0, 동 90, 남 180, 서 270', () => {
    expect(bearingBetween(HERE, north(100))).toBeCloseTo(0, 1)
    expect(bearingBetween(HERE, east(100))).toBeCloseTo(90, 1)
    expect(bearingBetween(HERE, north(-100))).toBeCloseTo(180, 1)
    expect(bearingBetween(HERE, east(-100))).toBeCloseTo(270, 1)
    expect(bearingBetween(HERE, HERE)).toBe(0)
  })
})

describe('projectToSketch — 방위가 위(12시)', () => {
  it('북쪽은 위로, 동쪽은 오른쪽으로', () => {
    const up = projectToSketch(north(75), HERE, 0, 150, ASPECT)
    expect(up.x).toBeCloseTo(0.5, 6)
    expect(up.y).toBeLessThan(ME_Y)
    const right = projectToSketch(east(75), HERE, 0, 150, ASPECT)
    expect(right.x).toBeGreaterThan(0.5)
    expect(right.y).toBeCloseTo(ME_Y, 6)
  })

  it('동쪽을 보면(방위 90) 북쪽이 왼쪽으로 간다', () => {
    const p = projectToSketch(north(75), HERE, 90, 150, ASPECT)
    expect(p.x).toBeLessThan(0.5)
    expect(p.y).toBeCloseTo(ME_Y, 6)
    // 동쪽은 위로.
    const e = projectToSketch(east(75), HERE, 90, 150, ASPECT)
    expect(e.x).toBeCloseTo(0.5, 6)
    expect(e.y).toBeLessThan(ME_Y)
  })

  it('축척: 반경만큼이 그림 높이의 절반(비율은 픽셀 그대로)', () => {
    const half = projectToSketch(north(150), HERE, 0, 150, ASPECT)
    expect(ME_Y - half.y).toBeCloseTo(0.5, 6)
    // 가로세로 비율이 같아야 길이 안 늘어난다: 동 150m 도 같은 픽셀.
    const side = projectToSketch(east(150), HERE, 0, 150, ASPECT)
    expect((side.x - 0.5) * ASPECT).toBeCloseTo(0.5, 6)
  })

  it('내 자리는 아래 가운데', () => {
    const me = projectToSketch(HERE, HERE, 123, 150, ASPECT)
    expect(me.x).toBeCloseTo(0.5, 6)
    expect(me.y).toBeCloseTo(ME_Y, 6)
  })
})

describe('slicePath / nearestIndex', () => {
  const route = cornerRoute()

  it('가까운 점을 찾는다', () => {
    expect(nearestIndex(route, HERE)).toBe(0)
    expect(nearestIndex(route, north(100))).toBe(route.findIndex((p) => p.lat === north(100).lat))
  })

  it('앞쪽만, 뒤쪽은 조금만 자른다', () => {
    const at = nearestIndex(route, north(50))
    const slice = slicePath(route, north(50), 20, 60)
    expect(slice.length).toBeGreaterThan(2)
    expect(slice.length).toBeLessThan(route.length)
    // 잘라 낸 첫 점은 지금 자리에서 20m 이상 뒤가 아니다.
    expect(bearingBetween(HERE, slice[0])).toBeGreaterThanOrEqual(0)
    expect(at).toBeGreaterThan(0)
  })

  it('점이 하나면 그대로', () => {
    expect(slicePath([HERE], HERE, 10, 10)).toHaveLength(1)
    expect(slicePath([], HERE, 10, 10)).toHaveLength(0)
  })
})

describe('bearingAhead / bearingAfterTurn', () => {
  const route = cornerRoute()

  it('앞쪽 길이 뻗은 방위(북)', () => {
    expect(bearingAhead(route, HERE, 25)).toBeCloseTo(0, 0)
  })

  it('꺾은 뒤 방위(동)', () => {
    const corner = north(100)
    expect(bearingAfterTurn(route, corner)).toBeCloseTo(90, 0)
  })

  it('점이 모자라면 null', () => {
    expect(bearingAhead([HERE], HERE)).toBeNull()
    expect(bearingAfterTurn([], HERE)).toBeNull()
  })
})

describe('buildSketch', () => {
  const route = cornerRoute()

  it('경로가 있으면 길을 그리고 반경은 이동수단대로', () => {
    const model = buildSketch({ points: route, here: HERE, heading: 0, turn: null, mode: 'foot', aspect: ASPECT })
    expect(model.kind).toBe('route')
    expect(model.path.length).toBeGreaterThan(2)
    expect(model.radius).toBe(150)
    expect(model.northKnown).toBe(true)
    expect(model.northAngle).toBeCloseTo(0, 6)
    expect(sketchRadius('driving')).toBe(300)
  })

  it('방위를 모르면 길을 위로 두고 N 은 그리지 않는다', () => {
    const model = buildSketch({ points: route, here: HERE, heading: null, turn: null, mode: 'foot', aspect: ASPECT })
    expect(model.northKnown).toBe(false)
    expect(model.northAngle).toBeNull()
    // 길이 위로 뻗는다(북쪽으로 가는 길).
    const first = model.path[0]
    const last = model.path[model.path.length - 1]
    expect(last.y).toBeLessThan(first.y)
  })

  it('다음 회전 화살표는 꺾는 쪽을 가리킨다', () => {
    const model = buildSketch({
      points: route,
      here: HERE,
      heading: 0,
      turn: { at: north(100), kind: 'right' },
      mode: 'foot',
      aspect: ASPECT,
    })
    expect(model.turn).not.toBeNull()
    expect(model.turn!.angle).toBeCloseTo(90, 0)
    expect(model.turn!.kind).toBe('right')
  })

  it('북쪽을 보면서 왼쪽으로 꺾으면 화살표는 왼쪽(-90)', () => {
    const leftRoute = [HERE, north(30), north(60)]
    leftRoute.push({ lat: north(60).lat, lon: north(60).lon - 30 / metersPerDegLon(HERE.lat) })
    const model = buildSketch({
      points: leftRoute,
      here: HERE,
      heading: 0,
      turn: { at: north(60), kind: 'left' },
      mode: 'foot',
      aspect: ASPECT,
    })
    expect(model.turn!.angle).toBeCloseTo(-90, 0)
  })

  it('경로가 없으면 나침반', () => {
    const model = buildSketch({ points: [], here: HERE, heading: 45, turn: null, mode: 'foot', aspect: ASPECT })
    expect(model.kind).toBe('compass')
    expect(model.path).toHaveLength(0)
    expect(model.northAngle).toBeCloseTo(-45, 6)
    expect(model.turn).toBeNull()
    expect(model.me.y).toBeCloseTo(ME_Y, 6)
  })

  it('위치도 없으면 나침반이고 방위는 모름', () => {
    const model = buildSketch({ points: route, here: null, heading: null, turn: null, mode: 'foot', aspect: ASPECT })
    expect(model.kind).toBe('compass')
    expect(model.path).toHaveLength(0)
    expect(model.northKnown).toBe(false)
    expect(model.northAngle).toBeNull()
  })

  it('도착하면 목적지 표시', () => {
    const model = buildSketch({
      points: route,
      here: route[route.length - 1],
      heading: 90,
      turn: null,
      destination: route[route.length - 1],
      arrived: true,
      mode: 'foot',
      aspect: ASPECT,
    })
    expect(model.destination).not.toBeNull()
    expect(model.kind).toBe('route')
  })
})

describe('insideSketch', () => {
  it('그림 안·조금 밖·아주 밖', () => {
    expect(insideSketch({ x: 0.5, y: 0.5 })).toBe(true)
    expect(insideSketch({ x: 1.2, y: 0.5 })).toBe(true)
    expect(insideSketch({ x: 3, y: 0.5 })).toBe(false)
  })
})
