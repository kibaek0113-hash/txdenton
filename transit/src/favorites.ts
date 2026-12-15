// 즐겨찾기 정류장·역 — 이 폰에만 남는다(최대 10개).
//
// 정류장 하나를 저장할 때 중계가 알려 준 ARS 번호·도시 코드까지 같이 남긴다.
// 다음부터는 그 번호로 바로 물어보므로 한 번 더 찾는 일이 없다.

import type { StopKind } from './hud'
import type { StopRefLike } from './types'

export interface StopRef extends StopRefLike {
  kind: StopKind
  /** 사용자가 붙인 이름(집 앞 정류장 등). */
  label?: string
}

export const FAVORITES_KEY = 'even-transit.favorites.v1'
export const SETTINGS_KEY = 'even-transit.settings.v1'
export const MAX_FAVORITES = 10

function clean(value: unknown, max: number): string {
  if (typeof value !== 'string') return ''
  const text = value.replace(/\s+/g, ' ').trim()
  return text.length > max ? text.slice(0, max).trimEnd() : text
}

function coord(value: unknown, limit: number): number | null {
  const n = Number(value)
  if (!Number.isFinite(n) || Math.abs(n) > limit) return null
  return n
}

/** 저장된 값 하나 → StopRef. ID 가 없으면 버린다. */
export function toStopRef(raw: unknown): StopRef | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const o = raw as Record<string, unknown>
  const id = clean(o.id, 60)
  const name = clean(o.name, 40)
  if (!id || !name) return null
  const lat = coord(o.lat, 90)
  const lon = coord(o.lon, 180)
  const cityCode = Number(o.cityCode)
  const stId = clean(o.stId, 12)
  return {
    id,
    kind: o.kind === 'subway' ? 'subway' : 'bus',
    name,
    ...(clean(o.arsId, 8) ? { arsId: clean(o.arsId, 8) } : {}),
    ...(stId ? { stId } : {}),
    ...(Number.isFinite(cityCode) && cityCode > 0 ? { cityCode } : {}),
    ...(clean(o.nodeId, 24) ? { nodeId: clean(o.nodeId, 24) } : {}),
    ...(lat !== null && lon !== null ? { lat, lon } : {}),
    ...(clean(o.label, 20) ? { label: clean(o.label, 20) } : {}),
  }
}

export function sameStop(a: StopRef | null, b: StopRef | null): boolean {
  if (!a || !b) return false
  return a.id === b.id && a.kind === b.kind
}

export function parseFavorites(raw: string | null | undefined): StopRef[] {
  if (!raw) return []
  try {
    const list = JSON.parse(raw)
    if (!Array.isArray(list)) return []
    const out: StopRef[] = []
    for (const item of list) {
      const stop = toStopRef(item)
      if (!stop) continue
      if (out.some((other) => sameStop(other, stop))) continue
      out.push(stop)
      if (out.length >= MAX_FAVORITES) break
    }
    return out
  } catch {
    return []
  }
}

/** 이미 있으면 빼고, 없으면 맨 앞에 넣는다(10개를 넘기면 마지막을 버린다). */
export function toggleFavorite(list: readonly StopRef[], stop: StopRef): StopRef[] {
  if (list.some((item) => sameStop(item, stop))) {
    return list.filter((item) => !sameStop(item, stop))
  }
  return [stop, ...list].slice(0, MAX_FAVORITES)
}

/** 같은 정류장의 정보만 새 값으로 바꾼다(ARS 번호를 알게 됐을 때). */
export function mergeFavorite(list: readonly StopRef[], stop: StopRef): StopRef[] {
  return list.map((item) => (sameStop(item, stop) ? { ...item, ...stop, label: item.label ?? stop.label } : item))
}

/** 이름표만 바꾼다. */
export function renameFavorite(list: readonly StopRef[], id: string, label: string): StopRef[] {
  const name = clean(label, 20)
  return list.map((item) => {
    if (item.id !== id) return item
    const next = { ...item }
    if (name) next.label = name
    else delete next.label
    return next
  })
}

/** 안경에 쓰는 이름 — 이름표가 있으면 그것, 없으면 정류장 이름. */
export function displayName(stop: StopRef | null): string {
  if (!stop) return ''
  return stop.label || stop.name
}

export interface StorageLike {
  getItem(key: string): Promise<string>
  setItem(key: string, value: string): Promise<void>
}

function browserGet(key: string): string {
  try {
    return localStorage.getItem(key) ?? ''
  } catch {
    return ''
  }
}

function browserSet(key: string, value: string): void {
  try {
    localStorage.setItem(key, value)
  } catch {
    /* private mode */
  }
}

export class FavoriteStore {
  private list: StopRef[] = []
  private ready = false

  constructor(private storage: StorageLike) {}

  async load(): Promise<void> {
    if (this.ready) return
    this.ready = true
    const raw = await this.storage.getItem(FAVORITES_KEY).catch(() => '')
    this.list = parseFavorites(raw || browserGet(FAVORITES_KEY))
  }

  get favorites(): StopRef[] {
    return this.list.slice()
  }

  async save(next: StopRef[]): Promise<StopRef[]> {
    this.list = next.slice(0, MAX_FAVORITES)
    const raw = JSON.stringify(this.list)
    browserSet(FAVORITES_KEY, raw)
    try {
      await this.storage.setItem(FAVORITES_KEY, raw)
    } catch {
      /* 브리지가 없으면 브라우저에만 남는다 */
    }
    return this.favorites
  }

  async toggle(stop: StopRef): Promise<StopRef[]> {
    return this.save(toggleFavorite(this.list, stop))
  }

  async merge(stop: StopRef): Promise<StopRef[]> {
    return this.save(mergeFavorite(this.list, stop))
  }

  async rename(id: string, label: string): Promise<StopRef[]> {
    return this.save(renameFavorite(this.list, id, label))
  }

  async remove(id: string): Promise<StopRef[]> {
    return this.save(this.list.filter((item) => item.id !== id))
  }
}
