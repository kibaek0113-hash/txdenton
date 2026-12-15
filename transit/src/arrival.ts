// 중계(?action=transit)가 돌려준 JSON → 앱이 쓰는 도착 목록.
//
// 중계는 이미 정리된 값을 주지만, 원천이 바뀌어도 앱이 죽지 않도록 여기서 한 번 더
// 걸러 낸다(모르는 필드는 버리고, 초는 숫자만, 노선명은 글자만).

import type { HudArrival, StopKind } from './hud'

export interface Arrival {
  kind: StopKind
  route: string
  dir: string
  /** 도착까지 남은 초. 모르면 null. */
  etaSec: number | null
  /** '3분 후' · '곧 도착' · '도착'. */
  etaText: string
  /** 남은 정거장(버스). 모르면 null. */
  stops: number | null
  /** 막차인가. */
  last: boolean
  /** 지하철: 지금 어느 역을 지나는지. */
  where: string
}

export interface StopInfo {
  id: string
  kind: StopKind
  name: string
  arsId?: string
  stId?: string
  cityCode?: number
  nodeId?: string
}

export interface ArrivalPayload {
  kind: StopKind
  stop: StopInfo
  arrivals: Arrival[]
  source: string
  note: string
  warning: string
  updatedAt: number
}

function text(value: unknown, max = 40): string {
  if (typeof value !== 'string' && typeof value !== 'number') return ''
  return String(value).replace(/\s+/g, ' ').trim().slice(0, max)
}

function num(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

/** 초 → 안경에 쓸 짧은 말(중계가 문구를 안 줬을 때). */
export function etaLabel(etaSec: number | null): string {
  if (etaSec === null || !Number.isFinite(etaSec)) return ''
  if (etaSec <= 30) return '곧 도착'
  const min = Math.round(etaSec / 60)
  if (min <= 0) return '곧 도착'
  if (min >= 60) {
    const h = Math.floor(min / 60)
    const m = min % 60
    return m ? `${h}시간 ${m}분 후` : `${h}시간 후`
  }
  return `${min}분 후`
}

/** 도착 한 줄. */
export function parseArrival(raw: unknown, fallbackKind: StopKind = 'bus'): Arrival | null {
  const row = record(raw)
  const route = text(row.route, 16)
  if (!route) return null
  const kind: StopKind = row.kind === 'subway' ? 'subway' : row.kind === 'bus' ? 'bus' : fallbackKind
  const etaSec = num(row.etaSec)
  const etaText = text(row.etaText, 20) || etaLabel(etaSec)
  if (!etaText) return null
  return {
    kind,
    route,
    dir: text(row.dir, 24),
    etaSec,
    etaText,
    stops: num(row.stops),
    last: row.last === true,
    where: text(row.where, 20),
  }
}

/** 중계 응답 → 도착 목록(가까운 순). */
export function parseArrivals(json: unknown, kind: StopKind = 'bus'): Arrival[] {
  const body = record(json)
  const rows = Array.isArray(body.arrivals) ? body.arrivals : []
  const parsed = rows.map((row) => parseArrival(row, kind)).filter((row): row is Arrival => row !== null)
  return sortArrivals(parsed)
}

/** 가까운 순 — 시간을 모르는 줄은 뒤로. */
export function sortArrivals(list: readonly Arrival[]): Arrival[] {
  return list
    .slice()
    .sort((a, b) => (a.etaSec ?? Number.MAX_SAFE_INTEGER) - (b.etaSec ?? Number.MAX_SAFE_INTEGER))
}

/** 안경용으로 줄인 모양(앱 화면과 안경이 같은 말을 쓰게). */
export function toHudArrival(item: Arrival): HudArrival {
  return {
    kind: item.kind,
    route: item.route,
    dir: item.dir,
    etaText: item.etaText,
    stops: item.stops,
    last: item.last,
  }
}

/** 중계 응답 하나를 통째로 — 실패하면 null. */
export function parseArrivalPayload(json: unknown): ArrivalPayload | null {
  const body = record(json)
  if (body.ok !== true) return null
  const stop = record(body.stop)
  const kind: StopKind = body.kind === 'subway' ? 'subway' : 'bus'
  const name = text(stop.name, 40)
  const id = text(stop.id, 60)
  const arrivedAt = typeof body.updatedAt === 'string' ? Date.parse(body.updatedAt) : NaN
  return {
    kind,
    stop: {
      id,
      kind,
      name,
      ...(text(stop.arsId, 8) ? { arsId: text(stop.arsId, 8) } : {}),
      ...(text(stop.stId, 12) ? { stId: text(stop.stId, 12) } : {}),
      ...(num(stop.cityCode) !== null ? { cityCode: num(stop.cityCode) as number } : {}),
      ...(text(stop.nodeId, 24) ? { nodeId: text(stop.nodeId, 24) } : {}),
    },
    arrivals: parseArrivals(json, kind),
    source: text(body.source, 40),
    note: text(body.note, 80),
    warning: text(body.warning, 80),
    updatedAt: Number.isFinite(arrivedAt) ? arrivedAt : Date.now(),
  }
}

/** 검색 결과 한 줄. */
export interface StopCandidate {
  kind: StopKind
  id: string
  name: string
  region: string
  arsId?: string
  stId?: string
  cityCode?: number
  nodeId?: string
  lat?: number
  lon?: number
  distance?: number
  walkSec?: number
  noArs?: boolean
  /** 지하철 후보의 호선 이름들('2호선' · '신분당선'). */
  lines?: string[]
}

export function parseCandidates(json: unknown): StopCandidate[] {
  const body = record(json)
  const rows = Array.isArray(body.items) ? body.items : []
  const out: StopCandidate[] = []
  for (const raw of rows) {
    const row = record(raw)
    const id = text(row.id, 60)
    const name = text(row.name, 40)
    if (!id || !name) continue
    const lat = num(row.lat)
    const lon = num(row.lon)
    const cityCode = num(row.cityCode)
    out.push({
      kind: row.kind === 'subway' ? 'subway' : 'bus',
      id,
      name,
      region: text(row.region, 10),
      ...(text(row.arsId, 8) ? { arsId: text(row.arsId, 8) } : {}),
      ...(text(row.stId, 12) ? { stId: text(row.stId, 12) } : {}),
      ...(cityCode !== null ? { cityCode } : {}),
      ...(text(row.nodeId, 24) ? { nodeId: text(row.nodeId, 24) } : {}),
      ...(lat !== null && lon !== null ? { lat, lon } : {}),
      ...(num(row.distance) !== null ? { distance: num(row.distance) as number } : {}),
      ...(num(row.walkSec) !== null ? { walkSec: num(row.walkSec) as number } : {}),
      ...(row.noArs === true ? { noArs: true } : {}),
      ...(Array.isArray(row.lines) ? { lines: row.lines.map((line) => text(line, 8)).filter(Boolean) } : {}),
    })
  }
  return out
}

/** 가까운 순 — 거리를 아는 것 먼저, 그다음 도보 초. */
export function sortCandidates(list: readonly StopCandidate[]): StopCandidate[] {
  const rank = (item: StopCandidate) =>
    item.distance !== undefined ? item.distance : item.walkSec !== undefined ? item.walkSec * 1.2 : Number.MAX_SAFE_INTEGER
  return list.slice().sort((a, b) => rank(a) - rank(b))
}
