// FastTrack Radar 입국 혼잡도 모델 — fasttrack-radar/assets/core.js 의 계산을 그대로 옮겼다.
//
//   · 항공기 한 대 = 코드셰어 여러 편명이 아니라 하나의 물리 항공기 (편명·출발지+시각으로 묶는다)
//   · 점수 = 100 * (1 - e^(-load * 1.6)), load = 60분 창의 승객 수 / 공항 시간당 수용력
//   · 판정 = 0~29 여유 · 30~54 보통 · 55~74 붐빔 · 75+ 매우 붐빔
//   · 예상 대기(분) = 5 + load * 52 (5~90분)
//
// 사이트(app.js)는 기본으로 '가장 붐비는 시간대'(peakIdx)를 보여 주고,
// 항공편을 고르면 그 편의 60분 창을 계산한다. 안경 앱도 같은 숫자를 쓴다.

import type { AirportInfo } from './airports'

export type Verdict = 'smooth' | 'moderate' | 'busy' | 'veryBusy'

export const WINDOW_MINUTES = 60
export const SCORE_K = 1.6
export const THRESHOLDS = { moderate: 30, busy: 55, veryBusy: 75 } as const

export interface RawFlight {
  flight: string
  airline?: string
  origin?: string
  /** 출발편일 때 도착지 IATA */
  destination?: string
  minutes: number
  time?: string
  aircraft?: string
  seats?: number
  cs?: string
}

export interface EnrichedFlight extends RawFlight {
  airline: string
  origin: string
  time: string
  aircraft: string
  seats: number
  group: number
  codeshare: boolean
  cs: string
  operator: string
  windowCount: number
  windowOthers: number
  windowSeats: number
  score: number
  verdict: Verdict
  waitMin: number
}

export interface HourlyPoint {
  hour: number
  count: number
  seats: number
  score: number
  verdict: Verdict
}

export interface ArrivalAnalysis {
  flights: EnrichedFlight[]
  hourly: HourlyPoint[]
  /** 가장 붐비는 60분 창을 가진 항공편의 위치 (항공편이 없으면 -1) */
  peakIdx: number
  totalFlights: number
  totalSeats: number
}

// ── 항공기 좌석 추정 (core.js seatsForAircraft) ─────────────────────────────

const AIRCRAFT_TYPE_SEATS: Record<string, number> = {
  '388': 520, A388: 520, A380: 520,
  '748': 400, B748: 400, B744: 400, B74: 400, '744': 400,
  '788': 240, B788: 240, '789': 300, B789: 300, '78X': 300, B78X: 300, '781': 300,
  '359': 325, A359: 325, '35K': 369, A35K: 369, '351': 369,
  '77W': 368, B77W: 368, '773': 368, B773: 368, '77L': 310, B77L: 310,
  '772': 310, B772: 310, '333': 290, A333: 290, '339': 290, A339: 290, '332': 290, A332: 290,
  '763': 250, B763: 250, '764': 250, B764: 250,
  '32Q': 220, A21N: 220, '21N': 220, '321': 220, A321: 220,
  '32N': 180, A20N: 180, '320': 180, A320: 180, '319': 180, A319: 180,
  '738': 185, B738: 185, '73H': 185, '73W': 185, '7M8': 178, B38M: 178, '737': 185,
  '220': 145, BCS1: 145, BCS3: 145, '221': 145, '223': 145, A220: 145,
  'E190': 110, 'E195': 110, 'E290': 110, 'E295': 110, '190': 110, '195': 110, EMB: 110,
  CR9: 90, CR7: 90, CRJ: 90,
  AT7: 72, ATR: 72, DH8: 72, DASH: 72, Q400: 72, Q300: 72,
}

export function seatsForAircraft(name: string | undefined): number {
  const s = String(name || '').toUpperCase().replace(/\s+/g, ' ').trim()
  if (!s) return 180
  if (AIRCRAFT_TYPE_SEATS[s]) return AIRCRAFT_TYPE_SEATS[s]
  const toks = s.split(/[\s/\-,()]+/)
  for (const tok of toks) {
    if (AIRCRAFT_TYPE_SEATS[tok]) return AIRCRAFT_TYPE_SEATS[tok]
  }
  if (/A38|A380/.test(s)) return 520
  if (/B74|747/.test(s)) return 400
  if (/B77W|777-300|777-31|77W/.test(s)) return 368
  if (/B772|B77L|777-200|777-2/.test(s)) return 310
  if (/B789|787-9|B78X|787-10/.test(s)) return 300
  if (/B788|787-8/.test(s)) return 240
  if (/A35K|350-1000/.test(s)) return 369
  if (/A359|350-900|350/.test(s)) return 325
  if (/A333|A339|A332|A330|330/.test(s)) return 290
  if (/B763|B764|B767|767/.test(s)) return 250
  if (/A321|A21N|321/.test(s)) return 220
  if (/A20N|A319|A320|320|319/.test(s)) return 180
  if (/B738|B38M|B737|737|73H|73W|7M8/.test(s)) return 185
  if (/A220|BCS|221|223/.test(s)) return 145
  if (/E190|E195|E290|E295|EMB|190|195/.test(s)) return 110
  if (/CRJ|CR9|CR7/.test(s)) return 90
  if (/AT7|ATR|DH8|DASH|Q400|Q300/.test(s)) return 72
  return 180
}

// ── 점수 ──────────────────────────────────────────────────────────────────

export function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n))
}

export function verdictOf(score: number): Verdict {
  if (score >= THRESHOLDS.veryBusy) return 'veryBusy'
  if (score >= THRESHOLDS.busy) return 'busy'
  if (score >= THRESHOLDS.moderate) return 'moderate'
  return 'smooth'
}

export function scoreFromSeats(seats: number, capacity: number): number {
  const load = seats / capacity
  return clamp(Math.round(100 * (1 - Math.exp(-load * SCORE_K))), 0, 100)
}

export function waitFromLoad(seats: number, capacity: number): number {
  const load = seats / capacity
  return clamp(Math.round(5 + load * 52), 5, 90)
}

export function pad2(n: number): string {
  return (n < 10 ? '0' : '') + n
}

export function fmtTime(min: number): string {
  const m = ((Math.round(min) % 1440) + 1440) % 1440
  return `${pad2(Math.floor(m / 60))}:${pad2(m % 60)}`
}

export function parseTimeToMinutes(hhmm: string | undefined): number | null {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(hhmm || ''))
  if (!m) return null
  return (parseInt(m[1], 10) % 24) * 60 + parseInt(m[2], 10)
}

// ── 코드셰어 묶기 (core.js groupPhysicalFlights) ─────────────────────────────

export function normFlightKey(s: unknown): string {
  return String(s || '').toUpperCase().replace(/[\s-]/g, '')
}

export function isCodeshareRow(f: { flight?: string; cs?: string } | null | undefined): boolean {
  const csKey = normFlightKey(f && f.cs)
  const ownKey = normFlightKey(f && f.flight)
  return !!(csKey && ownKey && csKey !== ownKey)
}

interface PhysicalGroups {
  find: (i: number) => number
  seatOf: Record<number, number>
  aircraftOf: Record<number, string>
  operatorOf: Record<number, string>
}

export function groupPhysicalFlights(flights: RawFlight[], placeOf: (f: RawFlight) => string): PhysicalGroups {
  const n = flights.length
  const parent: number[] = []
  const rank: number[] = []
  for (let i = 0; i < n; i++) {
    parent.push(i)
    rank.push(0)
  }
  function find(x: number): number {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]]
      x = parent[x]
    }
    return x
  }
  function union(a: number, b: number): void {
    a = find(a)
    b = find(b)
    if (a === b) return
    if (rank[a] < rank[b]) {
      const tmp = a
      a = b
      b = tmp
    }
    parent[b] = a
    if (rank[a] === rank[b]) rank[a]++
  }

  const byFlight: Record<string, number> = {}
  const byPlaceMin: Record<string, number> = {}
  for (let i = 0; i < n; i++) {
    const f = flights[i]
    const csKey = normFlightKey(f.cs)
    const ownKey = normFlightKey(f.flight)
    const fk = csKey || ownKey
    if (fk) {
      if (byFlight[fk] != null) union(byFlight[fk], i)
      else byFlight[fk] = i
    }
    const place = String(placeOf(f) || '').toUpperCase().trim()
    if (place) {
      const pk = `${place}|${f.minutes}`
      if (byPlaceMin[pk] != null) union(byPlaceMin[pk], i)
      else byPlaceMin[pk] = i
    }
  }

  const members: Record<number, number[]> = {}
  for (let i = 0; i < n; i++) {
    const r = find(i)
    ;(members[r] = members[r] || []).push(i)
  }
  const seatOf: Record<number, number> = {}
  const aircraftOf: Record<number, string> = {}
  const operatorOf: Record<number, string> = {}
  for (const rootKey of Object.keys(members)) {
    const root = Number(rootKey)
    let maxSeats = 0
    let ac = ''
    let csName = ''
    for (const idx of members[root]) {
      const g = flights[idx]
      const st = typeof g.seats === 'number' && g.seats > 0 ? g.seats : seatsForAircraft(g.aircraft)
      if (st > maxSeats) maxSeats = st
      const gac = String(g.aircraft || '').trim()
      if (!ac && gac && gac.toLowerCase() !== 'aircraft') ac = gac
      const own = String(g.flight || '').trim()
      if (own && !isCodeshareRow(g) && !csName) csName = own
    }
    seatOf[root] = maxSeats || 180
    aircraftOf[root] = ac
    operatorOf[root] = csName
  }
  return { find, seatOf, aircraftOf, operatorOf }
}

// ── 분석 ──────────────────────────────────────────────────────────────────

export function analyzeArrivals(flights: RawFlight[], capacity: number): ArrivalAnalysis {
  const cap = capacity > 0 ? capacity : 1500
  const sorted = flights
    .slice()
    .sort((a, b) => a.minutes - b.minutes || String(a.flight).localeCompare(String(b.flight)))
  const grp = groupPhysicalFlights(sorted, (f) => f.origin || '')

  const enriched: EnrichedFlight[] = sorted.map((f, idx) => {
    const from = f.minutes - WINDOW_MINUTES
    let count = 0
    let seats = 0
    const seen: Record<number, boolean> = {}
    for (let j = 0; j < sorted.length; j++) {
      const g = sorted[j]
      if (g.minutes >= from && g.minutes <= f.minutes) {
        const root = grp.find(j)
        if (seen[root]) continue
        seen[root] = true
        count++
        seats += grp.seatOf[root]
      }
    }
    const others = Math.max(0, count - 1)
    const score = scoreFromSeats(seats, cap)
    const rootF = grp.find(idx)
    const share = isCodeshareRow(f)
    return {
      ...f,
      airline: f.airline || String(f.flight).split(' ')[0],
      origin: f.origin || '',
      time: f.time || fmtTime(f.minutes),
      aircraft: f.aircraft || grp.aircraftOf[rootF] || '',
      seats: grp.seatOf[rootF],
      group: rootF,
      codeshare: share,
      cs: share ? String(f.cs) : '',
      operator: share ? grp.operatorOf[rootF] || String(f.cs || '') : '',
      windowCount: count,
      windowOthers: others,
      windowSeats: seats,
      score,
      verdict: verdictOf(score),
      waitMin: waitFromLoad(seats, cap),
    }
  })

  const hourly: HourlyPoint[] = []
  for (let h = 0; h < 24; h++) {
    let c = 0
    let s = 0
    const seenH: Record<number, boolean> = {}
    for (let i = 0; i < enriched.length; i++) {
      const e = enriched[i]
      if (e.minutes >= h * 60 && e.minutes < h * 60 + 60) {
        const rh = grp.find(i)
        if (seenH[rh]) continue
        seenH[rh] = true
        c++
        s += grp.seatOf[rh]
      }
    }
    const hs = scoreFromSeats(s, cap)
    hourly.push({ hour: h, count: c, seats: s, score: hs, verdict: verdictOf(hs) })
  }

  let peakIdx = 0
  for (let k = 1; k < enriched.length; k++) {
    if (enriched[k].windowSeats > enriched[peakIdx].windowSeats) peakIdx = k
  }

  let totalSeats = 0
  let physicalCount = 0
  const seenAll: Record<number, boolean> = {}
  for (let t = 0; t < enriched.length; t++) {
    const rt = grp.find(t)
    if (seenAll[rt]) continue
    seenAll[rt] = true
    physicalCount++
    totalSeats += grp.seatOf[rt]
  }

  return {
    flights: enriched,
    hourly,
    peakIdx: enriched.length ? peakIdx : -1,
    totalFlights: physicalCount,
    totalSeats,
  }
}

/** 지금 시각(공항 현지 분) 기준으로 가장 가까운 '앞으로 올/막 도착한' 항공편 위치. */
export function pickNowIndex(analysis: ArrivalAnalysis, nowMinutes: number): number {
  const list = analysis.flights
  if (!list.length) return -1
  for (let i = 0; i < list.length; i++) {
    if (list[i].minutes >= nowMinutes) return i
  }
  return list.length - 1
}

export type DisplayMode = 'peak' | 'now'

export interface FocusWindow {
  flight: EnrichedFlight
  index: number
  mode: DisplayMode
}

/** 렌즈에 보여 줄 60분 창 — 오늘 피크 또는 지금 기준. */
export function focusWindow(analysis: ArrivalAnalysis, mode: DisplayMode, nowMinutes: number): FocusWindow | null {
  if (!analysis.flights.length) return null
  const idx = mode === 'now' ? pickNowIndex(analysis, nowMinutes) : analysis.peakIdx
  const safe = idx >= 0 && idx < analysis.flights.length ? idx : 0
  return { flight: analysis.flights[safe], index: safe, mode }
}

// ── 표시 문구 ──────────────────────────────────────────────────────────────

export function verdictLabel(v: Verdict | string): string {
  switch (v) {
    case 'veryBusy':
      return '매우 붐빔'
    case 'busy':
      return '붐빔'
    case 'moderate':
      return '보통'
    default:
      return '여유'
  }
}

/** 사이트의 badge 와 같은 뜻 — 패스트트랙 제공 공항이 아니면 '미제공'. */
export function adviceLabel(v: Verdict | string, isFastTrackAirport: boolean): string {
  if (!isFastTrackAirport) return '패스트트랙 미제공'
  switch (v) {
    case 'veryBusy':
      return '패스트트랙 권장'
    case 'busy':
      return '패스트트랙 고려'
    default:
      return '패스트트랙 불필요'
  }
}

/** 0~100 점을 ●●○○○ 다섯 칸으로. (이모지 대신 유니코드 도형만 쓴다) */
export function meterText(score: number): string {
  const filled = clamp(Math.round(score / 20), 0, 5)
  return '●'.repeat(filled) + '○'.repeat(5 - filled)
}

export interface FlightsPayload {
  airport: string
  date: string
  source: string
  flights: RawFlight[]
}

/** /api/arrivals 응답을 검증해 안전한 항공편 배열로 바꾼다. 잘못된 줄은 버린다. */
export function parseArrivalsPayload(json: unknown): FlightsPayload | null {
  if (!json || typeof json !== 'object') return null
  const o = json as Record<string, unknown>
  if (!Array.isArray(o.flights)) return null
  const out: RawFlight[] = []
  for (const item of o.flights) {
    if (!item || typeof item !== 'object') continue
    const f = item as Record<string, unknown>
    const flight = typeof f.flight === 'string' ? f.flight.trim() : ''
    if (!flight) continue
    let minutes = typeof f.minutes === 'number' ? f.minutes : NaN
    if (!Number.isFinite(minutes)) {
      const t = parseTimeToMinutes(typeof f.time === 'string' ? f.time : '')
      if (t === null) continue
      minutes = t
    }
    minutes = ((Math.round(minutes) % 1440) + 1440) % 1440
    const seats = typeof f.seats === 'number' && f.seats > 0 ? f.seats : seatsForAircraft(typeof f.aircraft === 'string' ? f.aircraft : '')
    out.push({
      flight,
      airline: typeof f.airline === 'string' ? f.airline : undefined,
      origin: typeof f.origin === 'string' ? f.origin : undefined,
      destination: typeof f.destination === 'string' ? f.destination : undefined,
      minutes,
      time: typeof f.time === 'string' ? f.time : fmtTime(minutes),
      aircraft: typeof f.aircraft === 'string' ? f.aircraft : undefined,
      seats,
      cs: typeof f.cs === 'string' ? f.cs : undefined,
    })
  }
  return {
    airport: String(o.airport || ''),
    date: String(o.date || ''),
    source: String(o.source || ''),
    flights: out,
  }
}

export function analyzePayload(payload: FlightsPayload, airport: AirportInfo): ArrivalAnalysis {
  return analyzeArrivals(payload.flights, airport.cap)
}

// ── 출국(보안검색) 혼잡도 — core.js analyzeDepartures 이식 ──────────────────
//
//   · 보안 수용력 = max(600, round(입국 수용력 * 2))
//   · 창 = 그 항공편부터 앞으로 60분 (출발편은 뒤가 아니라 앞 시간)
//   · 점수는 입국과 같은 식, 보안 대기 = clamp(round(6 + load * 42), 6, 75)

export const SECURITY_CAPACITY_FACTOR = 2
export const SECURITY_WAIT_MIN = 6
export const SECURITY_WAIT_MAX = 75

export function securityCapacityOf(capacity: number): number {
  const cap = capacity > 0 ? capacity : 1500
  return Math.max(600, Math.round(cap * SECURITY_CAPACITY_FACTOR))
}

export function securityWaitFromLoad(seats: number, capacity: number): number {
  const load = seats / capacity
  return clamp(Math.round(6 + load * 42), SECURITY_WAIT_MIN, SECURITY_WAIT_MAX)
}

export function analyzeDepartures(flights: RawFlight[], capacity: number): ArrivalAnalysis {
  const cap = securityCapacityOf(capacity)
  const sorted = flights
    .slice()
    .sort((a, b) => a.minutes - b.minutes || String(a.flight).localeCompare(String(b.flight)))
  const grp = groupPhysicalFlights(sorted, (f) => f.destination || f.origin || '')

  const enriched: EnrichedFlight[] = sorted.map((f, idx) => {
    const to = f.minutes + WINDOW_MINUTES
    let count = 0
    let seats = 0
    const seen: Record<number, boolean> = {}
    for (let j = 0; j < sorted.length; j++) {
      const g = sorted[j]
      if (g.minutes >= f.minutes && g.minutes <= to) {
        const root = grp.find(j)
        if (seen[root]) continue
        seen[root] = true
        count++
        seats += grp.seatOf[root]
      }
    }
    const others = Math.max(0, count - 1)
    const score = scoreFromSeats(seats, cap)
    const rootF = grp.find(idx)
    const share = isCodeshareRow(f)
    return {
      ...f,
      airline: f.airline || String(f.flight).split(' ')[0],
      origin: f.origin || f.destination || '',
      time: f.time || fmtTime(f.minutes),
      aircraft: f.aircraft || grp.aircraftOf[rootF] || '',
      seats: grp.seatOf[rootF],
      group: rootF,
      codeshare: share,
      cs: share ? String(f.cs) : '',
      operator: share ? grp.operatorOf[rootF] || String(f.cs || '') : '',
      windowCount: count,
      windowOthers: others,
      windowSeats: seats,
      score,
      verdict: verdictOf(score),
      waitMin: securityWaitFromLoad(seats, cap),
    }
  })

  const hourly: HourlyPoint[] = []
  for (let h = 0; h < 24; h++) {
    let c = 0
    let s = 0
    const seenH: Record<number, boolean> = {}
    for (let i = 0; i < enriched.length; i++) {
      const e = enriched[i]
      if (e.minutes >= h * 60 && e.minutes < h * 60 + 60) {
        const rh = grp.find(i)
        if (seenH[rh]) continue
        seenH[rh] = true
        c++
        s += grp.seatOf[rh]
      }
    }
    const hs = scoreFromSeats(s, cap)
    hourly.push({ hour: h, count: c, seats: s, score: hs, verdict: verdictOf(hs) })
  }

  let peakIdx = 0
  for (let k = 1; k < enriched.length; k++) {
    if (enriched[k].windowSeats > enriched[peakIdx].windowSeats) peakIdx = k
  }

  let totalSeats = 0
  let physicalCount = 0
  const seenAll: Record<number, boolean> = {}
  for (let t = 0; t < enriched.length; t++) {
    const rt = grp.find(t)
    if (seenAll[rt]) continue
    seenAll[rt] = true
    physicalCount++
    totalSeats += grp.seatOf[rt]
  }

  return {
    flights: enriched,
    hourly,
    peakIdx: enriched.length ? peakIdx : -1,
    totalFlights: physicalCount,
    totalSeats,
  }
}
