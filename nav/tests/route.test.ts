import { describe, expect, it } from 'vitest'
import {
  advance,
  announceRadius,
  announceText,
  arriveRadius,
  initialProgress,
  kindInstruction,
  maneuverKind,
  maneuverLine,
  mapLinks,
  nextStep,
  footRouteUrl,
  inKorea,
  parseGeometry,
  parseRoute,
  parseStep,
  parseTmapRoute,
  parseTmapStep,
  remaining,
  routeUrl,
  tmapInstruction,
  tmapKind,
  tmapWalkUrl,
  travelDuration,
  type Route,
} from '../src/route'

/** OSRM 데모 서버의 실제 답을 줄인 것(벤타인 시장 근처, 오른쪽·로터리·도착). */
const OSRM = {
  code: 'Ok',
  routes: [
    {
      distance: 620,
      duration: 95,
      geometry: {
        type: 'LineString',
        coordinates: [
          [106.698, 10.7725],
          [106.7, 10.773],
          [106.705, 10.776],
          [106.71, 10.78],
        ],
      },
      legs: [
        {
          steps: [
            {
              maneuver: { type: 'depart', location: [106.698, 10.7725], bearing_after: 330 },
              name: 'Lê Lợi',
              distance: 120,
              duration: 30,
            },
            {
              maneuver: { type: 'turn', modifier: 'right', location: [106.7, 10.773], bearing_after: 20 },
              name: 'Nguyễn Huệ',
              distance: 200,
              duration: 30,
            },
            {
              maneuver: { type: 'roundabout', modifier: 'right', exit: 2, location: [106.705, 10.776] },
              name: 'Vòng xoay Mỹ Khê',
              distance: 300,
              duration: 35,
            },
            {
              maneuver: { type: 'arrive', location: [106.71, 10.78] },
              name: '',
              distance: 0,
              duration: 0,
            },
          ],
        },
      ],
    },
  ],
}

function buildRoute(mode: 'foot' | 'driving' = 'foot'): Route {
  const route = parseRoute(OSRM, {
    mode,
    to: { lat: 10.78, lon: 106.71 },
    destinationName: '미케비치',
  })
  if (!route) throw new Error('fixture should parse')
  return route
}

describe('maneuverKind', () => {
  it('OSRM 종류를 우리 회전으로', () => {
    expect(maneuverKind('depart', '')).toBe('depart')
    expect(maneuverKind('arrive', '')).toBe('arrive')
    expect(maneuverKind('turn', 'right')).toBe('right')
    expect(maneuverKind('turn', 'sharp left')).toBe('sharpLeft')
    expect(maneuverKind('turn', 'slight right')).toBe('slightRight')
    expect(maneuverKind('turn', 'uturn')).toBe('uturn')
    expect(maneuverKind('new name', '')).toBe('straight')
    expect(maneuverKind('fork', 'left')).toBe('left')
    expect(maneuverKind('roundabout', 'right')).toBe('roundabout')
    expect(maneuverKind('roundabout', '')).toBe('roundabout')
    expect(maneuverKind('merge', '')).toBe('merge')
    expect(maneuverKind('on ramp', '')).toBe('rampOn')
    expect(maneuverKind('off ramp', '')).toBe('rampOff')
    expect(maneuverKind('', '')).toBe('other')
  })
})

describe('kindInstruction — 한국어 턴바이턴', () => {
  it('기본 회전', () => {
    expect(kindInstruction('left')).toBe('좌회전')
    expect(kindInstruction('right')).toBe('우회전')
    expect(kindInstruction('straight')).toBe('직진')
    expect(kindInstruction('uturn')).toBe('유턴')
    expect(kindInstruction('slightLeft')).toBe('왼쪽으로 살짝')
    expect(kindInstruction('sharpRight')).toBe('급우회전')
  })

  it('도로 끝·갈림길은 앞에 붙인다', () => {
    expect(kindInstruction('left', 'end of road')).toBe('도로 끝에서 좌회전')
    expect(kindInstruction('right', 'fork')).toBe('갈림길에서 우회전')
  })

  it('로터리는 출구 번호까지', () => {
    expect(kindInstruction('roundabout', 'roundabout', 2)).toBe('로터리 2번째 출구')
    expect(kindInstruction('roundabout', 'roundabout')).toBe('로터리에서 진입')
  })

  it('출발·도착·합류', () => {
    expect(kindInstruction('depart')).toBe('출발')
    expect(kindInstruction('arrive')).toBe('목적지 도착')
    expect(kindInstruction('merge')).toBe('합류')
  })
})

describe('parseStep', () => {
  it('maneuver.location 은 [경도, 위도] 순서다', () => {
    const step = parseStep({
      maneuver: { type: 'turn', modifier: 'right', location: [106.7, 10.773] },
      name: 'Nguyễn Huệ',
      distance: 200,
      duration: 30,
    })
    expect(step).not.toBeNull()
    expect(step!.location).toEqual({ lat: 10.773, lon: 106.7 })
    expect(step!.instruction).toBe('우회전')
    // 베트남어 발음기호는 안경 글꼴에 없어 ASCII 로 옮긴다.
    expect(step!.road).toBe('Nguyen Hue')
  })

  it('좌표가 없으면 null', () => {
    expect(parseStep({ maneuver: { type: 'turn' }, name: 'x' })).toBeNull()
    expect(parseStep(null)).toBeNull()
  })
})

describe('parseRoute', () => {
  it('전체 거리와 step 을 읽는다', () => {
    const route = buildRoute()
    expect(route.steps).toHaveLength(4)
    expect(route.distance).toBe(620)
    expect(route.steps[1].instruction).toBe('우회전')
    expect(route.steps[2].instruction).toBe('로터리 2번째 출구')
    expect(route.steps[3].kind).toBe('arrive')
  })

  it('도보 시간은 4.8km/h 로 다시 계산한다', () => {
    const route = buildRoute('foot')
    // 620m / 1.333m/s ≈ 465s
    expect(route.duration).toBeGreaterThan(440)
    expect(route.duration).toBeLessThan(490)
  })

  it('차량 시간은 OSRM 값을 쓴다', () => {
    expect(buildRoute('driving').duration).toBe(95)
  })

  it('Ok 가 아니면 null', () => {
    expect(parseRoute({ code: 'NoRoute', routes: [] }, { mode: 'foot', to: { lat: 1, lon: 1 }, destinationName: 'x' })).toBeNull()
    expect(parseRoute(null, { mode: 'foot', to: { lat: 1, lon: 1 }, destinationName: 'x' })).toBeNull()
  })

  it('경로의 선(geometry)을 순서대로 담는다 — 안경 그림에 그린다', () => {
    const route = buildRoute()
    expect(route.points).toHaveLength(4)
    expect(route.points[0]).toEqual({ lat: 10.7725, lon: 106.698 })
    expect(route.points[3]).toEqual({ lat: 10.78, lon: 106.71 })
  })

  it('선이 없으면 회전 지점들로라도 길을 만든다', () => {
    const withoutGeometry = {
      ...OSRM,
      routes: [{ ...OSRM.routes[0], geometry: undefined }],
    }
    const route = parseRoute(withoutGeometry, { mode: 'foot', to: { lat: 10.78, lon: 106.71 }, destinationName: '미케비치' })
    expect(route).not.toBeNull()
    expect(route!.points).toHaveLength(4)
    expect(route!.points[0]).toEqual({ lat: 10.7725, lon: 106.698 })
  })
})

describe('parseGeometry', () => {
  it('[경도,위도] 를 LatLon 으로, 이상한 값은 버린다', () => {
    expect(parseGeometry({ type: 'LineString', coordinates: [[1, 2], [3, 4]] })).toEqual([
      { lat: 2, lon: 1 },
      { lat: 4, lon: 3 },
    ])
    expect(parseGeometry({ coordinates: [[1], [3, 4], ['x', 'y']] })).toEqual([{ lat: 4, lon: 3 }])
    expect(parseGeometry(null)).toEqual([])
    expect(parseGeometry({})).toEqual([])
  })
})

describe('routeUrl', () => {
  it('도보는 foot 프로필, 좌표는 경도,위도 순서', () => {
    const url = routeUrl({ mode: 'foot', from: { lat: 10.7, lon: 106.69 }, to: { lat: 10.8, lon: 106.71 } })
    expect(url).toContain('/route/v1/foot/106.690000,10.700000;106.710000,10.800000')
    expect(url).toContain('steps=true')
    // 안경 그림에 길을 그리려면 경로의 선이 필요하다(1.1.0).
    expect(url).toContain('overview=full')
    expect(url).toContain('geometries=geojson')
  })

  it('차량은 driving 프로필', () => {
    expect(routeUrl({ mode: 'driving', from: { lat: 10.7, lon: 106.69 }, to: { lat: 10.8, lon: 106.71 } })).toContain(
      '/route/v1/driving/',
    )
  })
})

describe('travelDuration', () => {
  it('도보는 거리로, 차량은 OSRM 값(없으면 속도로)', () => {
    expect(travelDuration(1333, 'foot')).toBeCloseTo(1000, 0)
    expect(travelDuration(1000, 'driving', 90)).toBe(90)
    expect(travelDuration(1000, 'driving', 0)).toBeCloseTo(240, 0)
  })
})

describe('advance — GPS 로 구간 넘기기', () => {
  const route = buildRoute()

  it('회전 지점 20m 안에 들면 다음 구간', () => {
    let p = initialProgress()
    expect(p.index).toBe(0)
    // 106.70,10.773 바로 옆(약 3m)
    p = advance(route, p, { lat: 10.77301, lon: 106.70001 }, 'foot')
    expect(p.index).toBe(1)
    expect(p.changed).toBe(true)
    expect(arriveRadius('foot')).toBe(20)
  })

  it('멀리 있으면 그대로', () => {
    const p = advance(route, initialProgress(), { lat: 10.7725, lon: 106.698 }, 'foot')
    expect(p.index).toBe(0)
    expect(p.changed).toBe(false)
    expect(p.lastDistance).toBeGreaterThan(100)
  })

  it('지나쳤으면(거리가 다시 늘면) 넘어간다', () => {
    // 회전 지점 40m 앞(lastDistance 37)까지 갔다가, 다음 갱신에서 90m 지나친 경우
    const near = advance(
      route,
      { index: 0, lastDistance: 37, arrived: false, changed: false },
      { lat: 10.773, lon: 106.69963 },
      'foot',
    )
    expect(near.index).toBe(0)
    const passed = advance(route, near, { lat: 10.773, lon: 106.70082 }, 'foot')
    expect(passed.index).toBe(1)
  })

  it('한 번에 세 구간까지만 넘어간다', () => {
    const p = advance(route, initialProgress(), { lat: 10.78, lon: 106.71 }, 'foot')
    expect(p.index).toBeLessThanOrEqual(3)
  })

  it('목적지 반경 안이면 arrived', () => {
    const p = advance(route, { index: 2, lastDistance: 30, arrived: false, changed: false }, { lat: 10.78001, lon: 106.71001 }, 'foot')
    expect(p.arrived).toBe(true)
  })
})

describe('remaining', () => {
  it('다음 회전까지 + 다음 회전에서 시작하는 구간부터 모두 더한다', () => {
    const route = buildRoute()
    const fromStart = { lat: 10.7725, lon: 106.698 }
    const p = initialProgress()
    const rem = remaining(route, p, fromStart, 'foot')
    // steps[0].distance=120(출발→첫 회전), steps[1]=200(첫 회전→둘째),
    // steps[2]=300(둘째→도착), steps[3]=0(도착).
    // 지금 서 있는 index 0 에서는 다음 회전(steps[1])까지의 좌표 거리 + steps[1] + steps[2].
    // 예전엔 steps[1] 을 빼먹어 500m 남짓으로 셌다.
    expect(rem.toTurn).toBeGreaterThan(200)
    expect(rem.toTurn).toBeLessThan(260)
    expect(rem.distance).toBeCloseTo(rem.toTurn + 200 + 300, 5)
    expect(rem.duration).toBeCloseTo(rem.distance / (4800 / 3600), 0)
  })

  it('구간이 넘어갈 때 남은 거리가 그 구간 길이만큼 튀지 않는다(340m→730m 회귀)', () => {
    // 실제 티맵 응답처럼 8구간, 길이가 제각각(짧은 18m 뒤 283m)인 직선 경로.
    // steps[i].distance = steps[i] → steps[i+1] 구간이다.
    const legDistances = [19, 18, 283, 79, 30, 366, 22, 0]
    const metersPerDegLat = (6371008.8 * Math.PI) / 180
    let walked = 0
    const steps = legDistances.map((distance, i) => {
      const location = { lat: 35.1462 + walked / metersPerDegLat, lon: 126.8441 }
      walked += distance
      return {
        kind: i === 0 ? ('depart' as const) : i === legDistances.length - 1 ? ('arrive' as const) : ('straight' as const),
        instruction: i === 0 ? '출발' : i === legDistances.length - 1 ? '목적지 도착' : '직진',
        road: '',
        distance,
        duration: 0,
        location,
        type: '',
        modifier: '',
      }
    })
    const route: Route = {
      mode: 'foot',
      destination: { name: '도착', ...steps[steps.length - 1].location },
      distance: legDistances.reduce((a, b) => a + b, 0),
      duration: 0,
      steps,
      points: steps.map((s) => s.location),
    }

    // 출발점에서는 다음 회전(19m) + 남은 모든 구간(18+283+79+30+366+22) = 전체 817m.
    const startRem = remaining(route, initialProgress(), steps[0].location, 'foot')
    expect(startRem.toTurn).toBeCloseTo(19, 1)
    expect(startRem.distance).toBeCloseTo(817, 1)

    // 구간 2/8 에 닿기 5m 전에서 구간 3/8 로 넘어가는 순간.
    const turn2 = steps[2].location
    const beforeFix = { lat: turn2.lat - 5 / metersPerDegLat, lon: turn2.lon }
    const beforeProgress = { index: 1, lastDistance: 5, arrived: false, changed: false }
    const afterProgress = advance(route, beforeProgress, beforeFix, 'foot')
    expect(afterProgress.index).toBe(2)
    const before = remaining(route, beforeProgress, beforeFix, 'foot')
    const after = remaining(route, afterProgress, beforeFix, 'foot')
    // 넘어간 뒤에도 그 구간 길이(283m)가 사라지거나 한꺼번에 더해지지 않는다.
    expect(Math.abs(after.distance - before.distance)).toBeLessThan(2)
    expect(before.distance).toBeGreaterThan(750)
    expect(after.distance).toBeGreaterThan(750)
  })

  it('좌표가 흔들려 앞 구간으로 돌아가도 이미 넘어간 구간을 역행하지 않는다', () => {
    const legDistances = [100, 100, 100, 0]
    const metersPerDegLat = (6371008.8 * Math.PI) / 180
    let walked = 0
    const steps = legDistances.map((distance, i) => {
      const location = { lat: 35.1462 + walked / metersPerDegLat, lon: 126.8441 }
      walked += distance
      return {
        kind: i === 0 ? ('depart' as const) : i === legDistances.length - 1 ? ('arrive' as const) : ('straight' as const),
        instruction: '',
        road: '',
        distance,
        duration: 0,
        location,
        type: '',
        modifier: '',
      }
    })
    const route: Route = {
      mode: 'foot',
      destination: { name: '도착', ...steps[steps.length - 1].location },
      distance: legDistances.reduce((a, b) => a + b, 0),
      duration: 0,
      steps,
      points: steps.map((s) => s.location),
    }
    let p = initialProgress()
    p = advance(route, p, steps[1].location, 'foot')
    expect(p.index).toBe(1)
    p = advance(route, p, steps[2].location, 'foot')
    expect(p.index).toBe(2)
    // GPS·중계가 갑자기 이전 구간(출발점·구간 1)으로 튀어도 index 는 내려가지 않는다.
    const backToStart = advance(route, p, steps[0].location, 'foot')
    expect(backToStart.index).toBe(2)
    expect(backToStart.changed).toBe(false)
    expect(backToStart.arrived).toBe(false)
    const backToOne = advance(route, backToStart, steps[1].location, 'foot')
    expect(backToOne.index).toBe(2)
    expect(backToOne.changed).toBe(false)
    // 다시 현재 회전 지점으로 돌아와도 그대로다.
    const backOnTrack = advance(route, backToOne, steps[2].location, 'foot')
    expect(backOnTrack.index).toBe(2)
  })

  it('도착하면 목적지까지의 직선거리만', () => {
    const route = buildRoute()
    const p = { index: 3, lastDistance: 0, arrived: true, changed: true }
    const rem = remaining(route, p, { lat: 10.7799, lon: 106.7099 }, 'foot')
    expect(rem.distance).toBeLessThan(30)
  })
})

describe('maneuverLine / announceText / announceRadius', () => {
  it('안경 가운데 줄', () => {
    const route = buildRoute()
    expect(maneuverLine(route.steps[1], 126)).toBe('130m 후 우회전')
    expect(maneuverLine(route.steps[1], 0)).toBe('우회전')
    expect(maneuverLine(route.steps[3], 50)).toBe('목적지 도착')
  })

  it('이어폰 문장', () => {
    const route = buildRoute()
    expect(announceText(route.steps[1], 126)).toBe('130미터 후 우회전. Nguyen Hue.')
    expect(announceText(route.steps[3], 10)).toBe('목적지에 도착했습니다.')
  })

  it('미리 읽는 거리는 걷기 120m, 차 400m', () => {
    expect(announceRadius('foot')).toBe(120)
    expect(announceRadius('driving')).toBe(400)
  })
})

describe('mapLinks', () => {
  const dest = { name: 'Chợ Hàn', lat: 16.0684, lon: 108.2243 }
  const from = { lat: 16.05, lon: 108.22 }

  it('구글은 좌표+이동수단', () => {
    const links = mapLinks(dest, from, 'foot')
    expect(links.google).toContain('https://www.google.com/maps/dir/?api=1')
    expect(links.google).toContain('destination=16.068400,108.224300')
    expect(links.google).toContain('origin=16.050000,108.220000')
    expect(links.google).toContain('travelmode=walking')
  })

  it('카카오는 이름,위도,경도 순서', () => {
    const links = mapLinks(dest, from, 'driving')
    expect(links.kakao).toContain('https://map.kakao.com/link/by/car/')
    expect(links.kakao).toContain(`16.068400,108.224300`)
    expect(links.kakao).toContain(encodeURIComponent('Chợ Hàn'))
  })

  it('네이버는 경도,위도 순서와 이동수단', () => {
    const links = mapLinks(dest, from, 'foot')
    expect(links.naver).toContain('https://map.naver.com/p/directions/')
    expect(links.naver).toContain('108.224300,16.068400')
    expect(links.naver.endsWith('/walk')).toBe(true)
  })

  it('출발지를 모르면 카카오는 도착지만', () => {
    const links = mapLinks(dest, null, 'foot')
    expect(links.kakao.startsWith('https://map.kakao.com/link/to/')).toBe(true)
    expect(links.google).not.toContain('origin=')
  })
})

describe('nextStep', () => {
  it('마지막 구간에서는 null', () => {
    const route = buildRoute()
    expect(nextStep(route, 0)?.instruction).toBe('우회전')
    expect(nextStep(route, 3)).toBeNull()
  })
})

describe('티맵 보행자 경로 (1.1.3)', () => {
  /** 중계가 돌려주는 모양 그대로(티파라치 → 서부경찰서 쪽 짧은 길). */
  const WALK = {
    ok: true,
    provider: 'tmap',
    totalDistance: 1180,
    totalTime: 880,
    steps: [
      { turnType: 200, description: '출발지', name: '마륵로', distance: 420, time: 310, lat: 35.1461521, lon: 126.8441097 },
      { turnType: 12, description: '좌회전', name: '상무대로', distance: 510, time: 370, lat: 35.1474, lon: 126.8452 },
      { turnType: 211, description: '횡단보도', name: '', distance: 250, time: 200, lat: 35.1511, lon: 126.8481 },
      { turnType: 201, description: '도착지', name: '', distance: 0, time: 0, lat: 35.1526, lon: 126.8491 },
    ],
    geometry: [
      [126.8441097, 35.1461521],
      [126.8452, 35.1474],
      [126.8481, 35.1511],
      [126.8491, 35.1526],
    ],
  }
  const source = { mode: 'foot' as const, to: { lat: 35.1526, lon: 126.8491 }, destinationName: '서부경찰서' }

  it('무료 도보는 routed-foot 으로 걷는 길만 묻는다(차도 우회로를 피한다)', () => {
    const url = footRouteUrl({ mode: 'foot', from: { lat: 35.1461521, lon: 126.8441097 }, to: { lat: 35.1526, lon: 126.8491 } })
    expect(url).toContain('https://routing.openstreetmap.de/routed-foot/route/v1/foot/')
    expect(url).toContain('126.844110,35.146152;126.849100,35.152600')
    expect(url).toContain('geometries=geojson')
    expect(url).toContain('steps=true')
    expect(url).not.toContain('router.project-osrm.org')
  })

  it('티맵은 중계 ?action=walk 으로 부르고, 주소에 키를 넣지 않는다', () => {
    const url = tmapWalkUrl(
      { mode: 'foot', from: { lat: 35.1461521, lon: 126.8441097 }, to: { lat: 35.1526, lon: 126.8491 }, destinationName: '서부경찰서' },
      'https://txdenton.vercel.app/api/relay?action=location&token=abc',
    )
    const parsed = new URL(url)
    expect(parsed.origin).toBe('https://txdenton.vercel.app')
    expect(parsed.pathname).toBe('/api/relay')
    expect(parsed.searchParams.get('action')).toBe('walk')
    expect(parsed.searchParams.get('startLat')).toBe('35.146152')
    expect(parsed.searchParams.get('startLng')).toBe('126.844110')
    expect(parsed.searchParams.get('endLat')).toBe('35.152600')
    expect(parsed.searchParams.get('endLng')).toBe('126.849100')
    expect(parsed.searchParams.get('endName')).toBe('서부경찰서')
    expect(parsed.searchParams.get('token')).toBeNull()
    expect(url).not.toMatch(/appKey|APP_KEY/)
  })

  it('turnType 을 우리 화살표로 옮긴다(11~19·125~129·200·201·211~217)', () => {
    expect(tmapKind(11)).toBe('straight')
    expect(tmapKind(12)).toBe('left')
    expect(tmapKind(13)).toBe('right')
    expect(tmapKind(14)).toBe('uturn')
    expect(tmapKind(16)).toBe('sharpLeft')
    expect(tmapKind(17)).toBe('slightLeft')
    expect(tmapKind(18)).toBe('slightRight')
    expect(tmapKind(19)).toBe('sharpRight')
    expect(tmapKind(200)).toBe('depart')
    expect(tmapKind(201)).toBe('arrive')
    for (const code of [125, 126, 127, 128, 129, 211, 212, 213, 214, 215, 216, 217]) {
      expect(tmapKind(code)).toBe('straight')
    }
    // 모르는 코드는 길을 막지 않고 직진으로 걷는다.
    expect(tmapKind(999)).toBe('straight')
  })

  it('육교·계단·횡단보도는 직진 화살표지만 문구에 시설을 남긴다', () => {
    expect(tmapInstruction(12)).toBe('좌회전')
    expect(tmapInstruction(127)).toBe('계단')
    expect(tmapInstruction(125)).toBe('육교')
    expect(tmapInstruction(213)).toBe('횡단보도')
    expect(tmapInstruction(777, '보행자도로를 따라 이동')).toBe('보행자도로를 따라 이동')
  })

  it('중계의 답을 거리·시간·회전·선으로 읽는다', () => {
    const route = parseTmapRoute(WALK, source)!
    expect(route.mode).toBe('foot')
    expect(route.distance).toBe(1180)
    expect(route.duration).toBe(880) // 티맵이 준 걷는 시간을 그대로 쓴다
    expect(route.steps.length).toBe(4)
    expect(route.steps[0].kind).toBe('depart')
    expect(route.steps[1].instruction).toBe('좌회전')
    expect(route.steps[1].road).toBe('상무대로')
    expect(route.steps[1].distance).toBe(510)
    expect(route.steps[2].instruction).toBe('횡단보도')
    expect(route.steps[3].kind).toBe('arrive')
    expect(route.points.length).toBe(4)
    expect(route.destination.name).toBe('서부경찰서')
  })

  it('도착 구간이 빠져 있으면 목적지 좌표로 채운다', () => {
    const noArrive = { ...WALK, steps: WALK.steps.slice(0, 3) }
    const route = parseTmapRoute(noArrive, source)!
    const last = route.steps[route.steps.length - 1]
    expect(last.kind).toBe('arrive')
    expect(last.location.lat).toBeCloseTo(35.1526, 6)
  })

  it('실패(ok:false)·빈 답이면 null — 앱이 무료 도보로 넘어간다', () => {
    expect(parseTmapRoute({ ok: false, error: 'tmap_quota' }, source)).toBeNull()
    expect(parseTmapRoute({ ok: true, steps: [] }, source)).toBeNull()
    expect(parseTmapRoute(null, source)).toBeNull()
    expect(parseTmapStep({ turnType: 12 })).toBeNull()
  })
})

describe('inKorea — 해외에서는 티맵을 부르지 않는다', () => {
  it('한국 안의 좌표만 참', () => {
    expect(inKorea({ lat: 35.1462, lon: 126.8441 })).toBe(true) // 광주
    expect(inKorea({ lat: 37.5665, lon: 126.978 })).toBe(true) // 서울
    expect(inKorea({ lat: 33.4996, lon: 126.5312 })).toBe(true) // 제주
    expect(inKorea({ lat: 37.2421, lon: 131.8686 })).toBe(true) // 독도
  })

  it('해외는 거짓', () => {
    expect(inKorea({ lat: 16.0544, lon: 108.2472 })).toBe(false) // 다낭
    expect(inKorea({ lat: 35.6762, lon: 139.6503 })).toBe(false) // 도쿄
    expect(inKorea({ lat: 10.7769, lon: 106.7009 })).toBe(false) // 호치민
  })
})
