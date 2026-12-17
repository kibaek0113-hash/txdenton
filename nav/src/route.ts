// 경로: OSRM(무료, 키 없음)의 답을 한국어 턴바이턴으로 바꾸고, GPS 가 움직일
// 때 지금 몇 번째 구간인지 스스로 넘긴다.
//
// OSRM 의 steps[] 는 "이 구간을 따라 이만큼 가라"이고, 각 step 의 maneuver 는 그
// 구간이 시작하는 지점의 회전이다. 그래서 지금 구간(index)을 걷고 있으면 다음에
// 할 일은 steps[index+1] 의 회전이고, 그 지점까지의 거리는 좌표끼리 잰다.
//
// 공개 데모 서버(router.project-osrm.org)는 foot/driving 모두 같은 도로망을
// 쓰므로, 도보 시간은 4.8km/h 로 다시 계산한다.

import { formatDistance, haversine, spokenDistance, WALK_MPS, type LatLon } from './geo'
import { sanitizeLensText } from './lens'

export type TravelMode = 'foot' | 'driving'

/**
 * 도보 경로를 누가 계산하는가(1.1.3).
 *
 *   `tmap` : 티맵 보행자 경로(SK open API). 중계(`?action=walk`)를 거친다 — 키는
 *            서버에만 있다. 한국 길·골목·육교·계단을 안다.
 *   `osm`  : 무료 도보(OSM routed-foot). 키가 필요 없고 해외에서도 된다.
 *
 * 예전에는 공개 데모 서버(`router.project-osrm.org`)의 foot 이었는데, 그 서버는
 * 차도망을 그대로 쓰는 탓에 1.4km 짜리 유턴 우회로를 내놓았다. routed-foot 은
 * 걸을 수 있는 길만 보고 계산한다.
 */
export type RouteEngine = 'tmap' | 'osm'

/** 회전의 종류 — 아이콘과 문구가 여기서 갈린다. */
export type ManeuverKind =
  | 'depart'
  | 'straight'
  | 'left'
  | 'slightLeft'
  | 'sharpLeft'
  | 'right'
  | 'slightRight'
  | 'sharpRight'
  | 'uturn'
  | 'roundabout'
  | 'merge'
  | 'rampOn'
  | 'rampOff'
  | 'arrive'
  | 'other'

export interface RouteStep {
  kind: ManeuverKind
  /** "우회전", "로터리 2번째 출구" */
  instruction: string
  /** 도로명(없으면 ''). */
  road: string
  /**
   * 이 구간의 시작점(location)에서 다음 step.location 까지의 거리(m).
   * OSRM·티맵(중계) 모두 `steps[i].distance = steps[i] → steps[i+1]` 이며,
   * 마지막 도착 step 의 distance 는 0 이다.
   */
  distance: number
  /** 이 구간을 따라가는 시간(s). */
  duration: number
  /** 이 구간이 시작하는 지점(회전 지점). */
  location: LatLon
  type: string
  modifier: string
  exit?: number
}

export interface Route {
  mode: TravelMode
  destination: { name: string; lat: number; lon: number }
  /** 전체 거리(m)와 시간(s) — 도보는 4.8km/h 로 다시 계산한 값. */
  distance: number
  duration: number
  steps: RouteStep[]
  /**
   * 경로의 실제 선(OSRM geometry, 순서대로). 안경 그림 칸에 길을 그리는 데 쓴다.
   * 응답에 선이 없으면 step 의 회전 지점들로 대신한다.
   */
  points: LatLon[]
}

/** 안경에 그리는 아이콘(ASCII — 렌즈 폰트에 화살표 글자가 없다). */
export const ICON_ART: Record<ManeuverKind, string> = {
  depart: 'o',
  straight: '^^^',
  left: '<<<',
  slightLeft: '<<',
  sharpLeft: '<<<<',
  right: '>>>',
  slightRight: '>>',
  sharpRight: '>>>>',
  uturn: '(U)',
  roundabout: '(O)',
  merge: '+++',
  rampOn: '///',
  rampOff: '\\\\\\',
  arrive: '***',
  other: '...',
}

/** 폰 화면(HTML)에서는 진짜 화살표를 쓴다. */
export const ICON_PHONE: Record<ManeuverKind, string> = {
  depart: '🚶',
  straight: '⬆️',
  left: '⬅️',
  slightLeft: '↖️',
  sharpLeft: '↙️',
  right: '➡️',
  slightRight: '↗️',
  sharpRight: '↘️',
  uturn: '↩️',
  roundabout: '🔄',
  merge: '🔀',
  rampOn: '↗️',
  rampOff: '↘️',
  arrive: '🏁',
  other: '•',
}

const MODIFIERS: Record<string, ManeuverKind> = {
  left: 'left',
  right: 'right',
  'slight left': 'slightLeft',
  'slight right': 'slightRight',
  'sharp left': 'sharpLeft',
  'sharp right': 'sharpRight',
  straight: 'straight',
  uturn: 'uturn',
}

/** OSRM 의 type·modifier → 우리 회전 종류. */
export function maneuverKind(type: string, modifier: string): ManeuverKind {
  const t = (type || '').toLowerCase().trim()
  const m = (modifier || '').toLowerCase().trim()
  if (t === 'depart') return 'depart'
  if (t === 'arrive') return 'arrive'
  if (t === 'merge') return 'merge'
  if (t === 'on ramp') return 'rampOn'
  if (t === 'off ramp') return 'rampOff'
  if (t === 'roundabout' || t === 'rotary' || t === 'roundabout turn' || t === 'exit roundabout' || t === 'exit rotary') {
    return 'roundabout'
  }
  if (t === 'continue' || t === 'new name' || t === 'notification') return m ? MODIFIERS[m] ?? 'straight' : 'straight'
  if (t === 'turn' || t === 'end of road' || t === 'fork' || t === 'use lane' || t === 'off ramp') {
    return MODIFIERS[m] ?? 'straight'
  }
  return MODIFIERS[m] ?? 'other'
}

/** 회전 종류 → 한국어 문구. */export function kindInstruction(kind: ManeuverKind, type = '', exit?: number): string {
  const t = (type || '').toLowerCase()
  switch (kind) {
    case 'depart':
      return '출발'
    case 'arrive':
      return '목적지 도착'
    case 'straight':
      return '직진'
    case 'left':
      return t === 'end of road' ? '도로 끝에서 좌회전' : t === 'fork' ? '갈림길에서 좌회전' : '좌회전'
    case 'right':
      return t === 'end of road' ? '도로 끝에서 우회전' : t === 'fork' ? '갈림길에서 우회전' : '우회전'
    case 'slightLeft':
      return '왼쪽으로 살짝'
    case 'slightRight':
      return '오른쪽으로 살짝'
    case 'sharpLeft':
      return '급좌회전'
    case 'sharpRight':
      return '급우회전'
    case 'uturn':
      return '유턴'
    case 'roundabout':
      return exit && exit > 0 ? `로터리 ${exit}번째 출구` : '로터리에서 진입'
    case 'merge':
      return '합류'
    case 'rampOn':
      return '진입로'
    case 'rampOff':
      return '진출로'
    default:
      return '직진'
  }
}

/** OSRM 응답의 한 step → 우리 step. */
export function parseStep(raw: unknown): RouteStep | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const o = raw as Record<string, unknown>
  const maneuver = (o.maneuver ?? {}) as Record<string, unknown>
  const location = maneuver.location
  if (!Array.isArray(location) || location.length < 2) return null
  const lon = Number(location[0])
  const lat = Number(location[1])
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null
  const type = typeof maneuver.type === 'string' ? maneuver.type : ''
  const modifier = typeof maneuver.modifier === 'string' ? maneuver.modifier : ''
  const exitRaw = Number(maneuver.exit)
  const exit = Number.isFinite(exitRaw) && exitRaw > 0 ? Math.round(exitRaw) : undefined
  const kind = maneuverKind(type, modifier)
  const name = typeof o.name === 'string' ? o.name : ''
  const ref = typeof o.ref === 'string' ? o.ref : ''
  const road = sanitizeLensText(name || ref)
  return {
    kind,
    instruction: kindInstruction(kind, type, exit),
    road,
    distance: Math.max(0, Number(o.distance) || 0),
    duration: Math.max(0, Number(o.duration) || 0),
    location: { lat, lon },
    type: type.toLowerCase(),
    modifier: modifier.toLowerCase(),
    ...(exit === undefined ? {} : { exit }),
  }
}

export interface RouteRequest {
  mode: TravelMode
  from: LatLon
  to: LatLon
  /** 지도 앱 링크·안내 문구에 쓰는 이름(경로 계산에는 쓰지 않는다). */
  destinationName?: string
}

/** 경로를 읽을 때 필요한 것. */
export interface RouteSource {
  mode: TravelMode
  to: LatLon
  destinationName: string
}

/** OSRM 경로 URL. base 를 비우면 공개 데모 서버. */
export const OSRM_BASE = 'https://router.project-osrm.org'

/** 무료 도보(OSM) — 걸을 수 있는 길만 아는 라우터. 키가 없다. */
export const OSM_FOOT_BASE = 'https://routing.openstreetmap.de/routed-foot'

/** 도보 경로 URL — engine 에 따라 부르는 곳이 다르다. */
export function footRouteUrl(req: RouteRequest, base = OSM_FOOT_BASE): string {
  const from = `${req.from.lon.toFixed(6)},${req.from.lat.toFixed(6)}`
  const to = `${req.to.lon.toFixed(6)},${req.to.lat.toFixed(6)}`
  return (
    `${base.replace(/\/+$/, '')}/route/v1/foot/${from};${to}` +
    '?overview=full&steps=true&alternatives=false&annotations=false&geometries=geojson'
  )
}

/**
 * 이 좌표가 한국 안인가(대략의 경계 상자). 티맵은 한국 길만 아니까, 해외에서는
 * 부를 필요가 없다 — 하루 1,000건을 아끼고 해외에서 한 번 더 기다리지 않는다.
 * (제주 33.1 · 울릉·독도 37.5/131.9 · 서해 격렬비열도까지 넉넉히 잡았다.)
 */
export function inKorea(p: LatLon): boolean {
  return p.lat >= 32.9 && p.lat <= 38.7 && p.lon >= 124.4 && p.lon <= 132.1
}

/**
 * 티맵 보행자 경로를 중계에 부탁하는 주소. 키는 여기 들어가지 않는다(서버 환경변수).
 * relayUrl 은 `https://txdenton.vercel.app/api/relay` 처럼 이미 action 이 붙은 주소다.
 */
export function tmapWalkUrl(req: RouteRequest, relayUrl: string): string {
  let url: URL
  try {
    url = new URL(relayUrl)
  } catch {
    return ''
  }
  url.search = ''
  url.searchParams.set('action', 'walk')
  url.searchParams.set('startLat', req.from.lat.toFixed(6))
  url.searchParams.set('startLng', req.from.lon.toFixed(6))
  url.searchParams.set('endLat', req.to.lat.toFixed(6))
  url.searchParams.set('endLng', req.to.lon.toFixed(6))
  if (req.destinationName) url.searchParams.set('endName', req.destinationName)
  return url.toString()
}

export function routeUrl(req: RouteRequest, base = OSRM_BASE): string {
  const profile = req.mode === 'foot' ? 'foot' : 'driving'
  const from = `${req.from.lon.toFixed(6)},${req.from.lat.toFixed(6)}`
  const to = `${req.to.lon.toFixed(6)},${req.to.lat.toFixed(6)}`
  // overview=full + geojson: 안경 그림에 길을 그리려면 선이 필요하다(1.1.0).
  return (
    `${base.replace(/\/+$/, '')}/route/v1/${profile}/${from};${to}` +
    '?overview=full&steps=true&alternatives=false&annotations=false&geometries=geojson'
  )
}

/** OSRM GeoJSON geometry 의 coordinates([경도,위도] 배열) → LatLon 배열. */
export function parseGeometry(raw: unknown): LatLon[] {
  if (!raw || typeof raw !== 'object') return []
  const coordinates = (raw as { coordinates?: unknown }).coordinates
  if (!Array.isArray(coordinates)) return []
  const points: LatLon[] = []
  for (const pair of coordinates) {
    if (!Array.isArray(pair) || pair.length < 2) continue
    const lon = Number(pair[0])
    const lat = Number(pair[1])
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue
    points.push({ lat, lon })
  }
  return points
}

/** 도보 시간은 4.8km/h 로 다시 계산한다(데모 서버가 차량 시간을 주기 때문). */
export function travelDuration(distance: number, mode: TravelMode, osrmDuration = 0): number {
  if (mode === 'foot') return distance / WALK_MPS
  if (Number.isFinite(osrmDuration) && osrmDuration > 0) return osrmDuration
  return distance / (15 / 3.6)
}

/**
 * OSRM 응답 → Route. `code` 가 Ok 가 아니거나 step 이 없으면 null.
 * 도보·차량 어느 쪽이든 같은 함수로 읽고 시간만 다시 계산한다.
 */
export function parseRoute(json: unknown, req: RouteSource): Route | null {
  if (!json || typeof json !== 'object') return null
  const body = json as { code?: unknown; routes?: unknown }
  if (body.code !== undefined && body.code !== 'Ok') return null
  if (!Array.isArray(body.routes) || !body.routes.length) return null
  const first = body.routes[0] as Record<string, unknown>
  const legs = Array.isArray(first.legs) ? first.legs : []
  const steps: RouteStep[] = []
  for (const leg of legs) {
    const raw = (leg as { steps?: unknown })?.steps
    if (!Array.isArray(raw)) continue
    for (const item of raw) {
      const step = parseStep(item)
      if (step) steps.push(step)
    }
  }
  if (steps.length < 2) return null
  const distance = Math.max(
    0,
    Number(first.distance) || steps.reduce((sum, s) => sum + s.distance, 0),
  )
  const osrmDuration = Math.max(0, Number(first.duration) || 0)
  const line = parseGeometry(first.geometry)
  return {
    mode: req.mode,
    destination: { name: req.destinationName, lat: req.to.lat, lon: req.to.lon },
    distance,
    duration: travelDuration(distance, req.mode, osrmDuration),
    steps,
    // 선이 없으면(옛 응답·데모 서버 설정) 회전 지점들로라도 길을 그린다.
    points: line.length >= 2 ? line : steps.map((s) => s.location),
  }
}

/* ────────────────────────────── 티맵 보행자 경로 (1.1.3) ──────────────────────────────
 *
 * 중계가 돌려주는 모양(GeoJSON 을 우리 모양으로 줄인 것):
 *   { ok, totalDistance, totalTime, geometry:[[lng,lat],...],
 *     steps:[{ turnType, description, name, distance, time, lat, lon }] }
 *
 * turnType 은 티맵의 회전 코드다. 우리 큰 화살표는 일곱 가지(직진·좌·우·약좌·약우·
 * 유턴·도착)뿐이므로, 육교·지하보도·계단·경사로·에스컬레이터·횡단보도는 모두
 * "직진"으로 걷되 안내 문구에 그 시설 이름을 남긴다(계단을 만나기 전에 알 수 있게).
 */
export const TMAP_TURNS: Record<number, { kind: ManeuverKind; label: string }> = {
  11: { kind: 'straight', label: '직진' },
  12: { kind: 'left', label: '좌회전' },
  13: { kind: 'right', label: '우회전' },
  14: { kind: 'uturn', label: '유턴' },
  16: { kind: 'sharpLeft', label: '8시 방향 좌회전' },
  17: { kind: 'slightLeft', label: '10시 방향 좌회전' },
  18: { kind: 'slightRight', label: '2시 방향 우회전' },
  19: { kind: 'sharpRight', label: '4시 방향 우회전' },
  125: { kind: 'straight', label: '육교' },
  126: { kind: 'straight', label: '지하보도' },
  127: { kind: 'straight', label: '계단' },
  128: { kind: 'straight', label: '경사로' },
  129: { kind: 'straight', label: '에스컬레이터' },
  200: { kind: 'depart', label: '출발' },
  201: { kind: 'arrive', label: '목적지 도착' },
}

/** 211~217 은 모두 횡단보도다(건너는 방향만 다르다). */
function tmapCrosswalk(turnType: number): boolean {
  return turnType >= 211 && turnType <= 217
}

/** 티맵 turnType → 우리 회전 종류. 모르는 코드는 직진으로 걷는다. */
export function tmapKind(turnType: number): ManeuverKind {
  const known = TMAP_TURNS[turnType]
  if (known) return known.kind
  return 'straight'
}

/** 티맵 turnType → 한국어 안내. 모르는 코드는 티맵 설명을 그대로 쓴다. */
export function tmapInstruction(turnType: number, description = ''): string {
  const known = TMAP_TURNS[turnType]
  if (known) return known.label
  if (tmapCrosswalk(turnType)) return '횡단보도'
  const text = sanitizeLensText(String(description || '')).trim()
  return text ? text.slice(0, 20) : '직진'
}

/** 중계가 준 티맵 한 구간 → 우리 step. */
export function parseTmapStep(raw: unknown): RouteStep | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const o = raw as Record<string, unknown>
  const lat = Number(o.lat)
  const lon = Number(o.lon)
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null
  const turnRaw = Number(o.turnType)
  const turnType = Number.isFinite(turnRaw) ? Math.round(turnRaw) : 0
  const kind = tmapKind(turnType)
  const description = typeof o.description === 'string' ? o.description : ''
  const name = typeof o.name === 'string' ? o.name : ''
  return {
    kind,
    instruction: tmapInstruction(turnType, description),
    road: sanitizeLensText(name),
    distance: Math.max(0, Number(o.distance) || 0),
    duration: Math.max(0, Number(o.time) || 0),
    location: { lat, lon },
    type: String(turnType),
    modifier: '',
  }
}

/**
 * 중계(`?action=walk`)의 답 → Route. 실패(ok:false)·빈 경로면 null 이고,
 * 그러면 앱이 무료 도보로 넘어간다.
 */
export function parseTmapRoute(json: unknown, req: RouteSource): Route | null {
  if (!json || typeof json !== 'object') return null
  const body = json as {
    ok?: unknown
    totalDistance?: unknown
    totalTime?: unknown
    steps?: unknown
    geometry?: unknown
  }
  if (body.ok === false) return null
  if (!Array.isArray(body.steps)) return null
  const steps: RouteStep[] = []
  for (const item of body.steps) {
    const step = parseTmapStep(item)
    if (step) steps.push(step)
  }
  if (steps.length < 2) return null
  const distance = Math.max(
    0,
    Number(body.totalDistance) || steps.reduce((sum, s) => sum + s.distance, 0),
  )
  const tmapTime = Math.max(0, Number(body.totalTime) || 0)
  // 티맵 마지막 구간이 "도착"이 아니면 목적지 좌표로 도착 구간을 채운다(안내가 끝나게).
  const last = steps[steps.length - 1]
  if (last.kind !== 'arrive') {
    steps.push({
      kind: 'arrive',
      instruction: '목적지 도착',
      road: '',
      distance: 0,
      duration: 0,
      location: { lat: req.to.lat, lon: req.to.lon },
      type: '201',
      modifier: '',
    })
  }
  const line = parseGeometry(body.geometry)
  return {
    mode: req.mode,
    destination: { name: req.destinationName, lat: req.to.lat, lon: req.to.lon },
    distance,
    duration: tmapTime > 0 ? tmapTime : travelDuration(distance, 'foot'),
    steps,
    points: line.length >= 2 ? line : steps.map((s) => s.location),
  }
}

/** 걷는 중에 회전 지점에 "닿았다"고 보는 반경(m). */
export function arriveRadius(mode: TravelMode): number {
  return mode === 'foot' ? 20 : 45
}

/** 목적지 도착으로 보는 반경(m). */
export function destinationRadius(mode: TravelMode): number {
  return mode === 'foot' ? 25 : 50
}

export interface RouteProgress {
  /** 지금 걷고 있는 step 번호. */
  index: number
  /** 지난번에 쟀던 다음 회전까지의 거리(지나쳤는지 판단에 쓴다). */
  lastDistance: number
  /** 목적지 반경 안에 들어왔는가. */
  arrived: boolean
  /** 이번 갱신에서 구간이 넘어갔는가(음성 안내를 걸 때 쓴다). */
  changed: boolean
}

export function initialProgress(): RouteProgress {
  return { index: 0, lastDistance: 0, arrived: false, changed: false }
}

/** 다음 회전 지점 — 마지막 step 이면 목적지. */
export function nextStep(route: Route, index: number): RouteStep | null {
  return route.steps[index + 1] ?? null
}

/**
 * GPS 한 점으로 지금 구간을 갱신한다.
 *
 * 두 가지로 넘긴다: 회전 지점 반경 안에 들어왔을 때, 그리고 반경을 스치듯
 * 지나쳐 거리가 다시 늘어났을 때(GPS 가 튀어 회전 지점을 건너뛴 경우).
 * 한 번에 세 구간까지만 넘어간다 — 신호가 끊겼다 돌아온 값이 경로를 통째로
 * 건너뛰지 않게.
 */
export function advance(route: Route, progress: RouteProgress, fix: LatLon, mode: TravelMode): RouteProgress {
  const lastIndex = route.steps.length - 1
  const radius = arriveRadius(mode)
  let index = Math.max(0, Math.min(progress.index, lastIndex))
  let moved = 0
  // "지나쳤다"는 지금 향하는 회전 하나에만 적용한다. 넘어간 뒤에 같은 판단을 다시
  // 하면 멀리 있는 다음 회전까지 줄줄이 넘어간다.
  const firstD = index < lastIndex ? haversine(fix, route.steps[index + 1].location) : 0
  const passFirst =
    progress.lastDistance > 0 && firstD > progress.lastDistance + 40 && progress.lastDistance <= radius + 25
  let passedUsed = false
  while (index < lastIndex && moved < 3) {
    const target = route.steps[index + 1]
    const d = index === progress.index ? firstD : haversine(fix, target.location)
    const passed = passFirst && !passedUsed && index === progress.index
    if (d > radius && !passed) break
    if (passed) passedUsed = true
    index += 1
    moved += 1
  }
  const target = route.steps[index + 1]
  const lastDistance = target ? haversine(fix, target.location) : 0
  const end = route.steps[lastIndex]
  const arrived = haversine(fix, end.location) <= destinationRadius(mode)
  return { index, lastDistance, arrived, changed: index !== progress.index }
}

export interface Remaining {
  /** 남은 거리(m) — 다음 회전까지 + 그 뒤 구간 전부. */
  distance: number
  /** 남은 시간(s). */
  duration: number
  /** 다음 회전까지(m). */
  toTurn: number
}

/** 남은 거리·시간: 지금 위치에서 다음 회전까지 + 남은 step 들. */
export function remaining(route: Route, progress: RouteProgress, fix: LatLon, mode: TravelMode): Remaining {
  const lastIndex = route.steps.length - 1
  const index = Math.max(0, Math.min(progress.index, lastIndex))
  const target = route.steps[index + 1]
  const toTurn = target ? haversine(fix, target.location) : 0
  let distance = toTurn
  if (progress.arrived) {
    distance = haversine(fix, route.steps[lastIndex].location)
  } else {
    // 지금 걷는 구간(index)의 목표는 steps[index+1] 이고, 그 지점에 닿은 뒤 남은
    // 길이는 steps[index+1].distance 부터다. steps[i].distance 는 steps[i] →
    // steps[i+1] 구간이므로 index+1 을 빼면 안 된다 — 예전엔 그 구간 길이를
    // 빼먹어, 구간이 넘어가는 순간 그 길이가 한꺼번에 더해지며 남은 거리가
    // 오히려 늘어났다(340m → 730m). 마지막 도착 step 은 다음 구간이 없으므로 뺀다.
    for (let i = index + 1; i < lastIndex; i++) distance += Math.max(0, route.steps[i].distance)
  }
  return { distance, duration: travelDuration(distance, mode), toTurn }
}

/** 안경 가운데 줄: "120m 후 우회전". 도착이면 "목적지 도착". */
export function maneuverLine(step: RouteStep, distance: number): string {
  if (step.kind === 'arrive') return '목적지 도착'
  if (step.kind === 'depart') return '출발'
  const d = formatDistance(distance)
  return d === '지금' ? step.instruction : `${d} 후 ${step.instruction}`
}

/** 이어폰으로 읽는 한 줄: "120미터 후 우회전. Nguyen Van Linh". */
export function announceText(step: RouteStep, distance: number): string {
  if (step.kind === 'arrive') return '목적지에 도착했습니다.'
  const head = step.kind === 'depart' ? '출발합니다.' : `${spokenDistance(distance)} 후 ${step.instruction}.`
  return step.road ? `${head} ${step.road}.` : head
}

/** 어느 거리에서 미리 읽어 줄까(걷기 120m, 차 400m). */
export function announceRadius(mode: TravelMode): number {
  return mode === 'foot' ? 120 : 400
}

/** 지도 앱으로 넘기는 링크. 좌표 순서는 앱마다 다르다. */
export interface MapLinks {
  google: string
  kakao: string
  naver: string
}

export function mapLinks(
  dest: { name: string; lat: number; lon: number },
  from: LatLon | null,
  mode: TravelMode,
): MapLinks {
  const name = dest.name || '도착지'
  const travel = mode === 'foot' ? 'walking' : 'driving'
  const googleParams = [
    'api=1',
    `destination=${dest.lat.toFixed(6)},${dest.lon.toFixed(6)}`,
    `travelmode=${travel}`,
  ]
  if (from) googleParams.push(`origin=${from.lat.toFixed(6)},${from.lon.toFixed(6)}`)

  // 카카오맵: 지점은 "이름,위도,경도".
  const kPoint = `${encodeURIComponent(name)},${dest.lat.toFixed(6)},${dest.lon.toFixed(6)}`
  const kakao = from
    ? `https://map.kakao.com/link/by/${mode === 'foot' ? 'walk' : 'car'}/` +
      `${encodeURIComponent('출발')},${from.lat.toFixed(6)},${from.lon.toFixed(6)}/${kPoint}`
    : `https://map.kakao.com/link/to/${kPoint}`

  // 네이버지도 웹: 지점 칸은 "경도,위도,이름,장소ID,종류", 없으면 "-".
  const nDest = `${dest.lon.toFixed(6)},${dest.lat.toFixed(6)},${encodeURIComponent(name)},,`
  const nFrom = from ? `${from.lon.toFixed(6)},${from.lat.toFixed(6)},${encodeURIComponent('출발')},,` : '-'
  const naver = `https://map.naver.com/p/directions/${nFrom}/${nDest}/-/${mode === 'foot' ? 'walk' : 'car'}`

  return {
    google: `https://www.google.com/maps/dir/?${googleParams.join('&')}`,
    kakao,
    naver,
  }
}
