// 즐겨찾기(집·회사)와 최근 목적지 — 이 폰에만 남는다.
//
// 저장은 안경 브리지(localStorage)와 브라우저 localStorage 두 곳에 같이 한다.
// Even 앱 안에서는 브리지만 살아 있고, 크롬 미리보기에서는 브라우저만 산다.

export interface SavedPlace {
  name: string
  address: string
  lat: number
  lon: number
}

export const FAVORITES_KEY = 'even-navi.favorites.v1'
export const RECENT_KEY = 'even-navi.recent.v1'
export const LAST_FIX_KEY = 'even-navi.lastfix.v1'
export const MAX_RECENT = 8
export const MAX_FAVORITES = 12
/** 즐겨찾기 기본 자리. 비어 있으면 폰 화면에서 "정하기"로 보인다. */
export const FAVORITE_SLOTS = ['집', '회사'] as const

function clean(value: unknown, max: number): string {
  if (typeof value !== 'string') return ''
  const text = value.replace(/\s+/g, ' ').trim()
  return text.length > max ? text.slice(0, max).trimEnd() : text
}

/** 저장된 값 하나를 SavedPlace 로. 좌표가 이상하면 null. */
export function toPlace(raw: unknown): SavedPlace | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const o = raw as Record<string, unknown>
  const lat = Number(o.lat)
  const lon = Number(o.lon)
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null
  const name = clean(o.name, 60)
  if (!name) return null
  return { name, address: clean(o.address, 120), lat, lon }
}

function keyOf(place: SavedPlace): string {
  return `${place.name.toLowerCase().replace(/\s+/g, '')}@${place.lat.toFixed(3)},${place.lon.toFixed(3)}`
}

export function parseFavorites(raw: string | null | undefined): SavedPlace[] {
  if (!raw) return []
  try {
    const list = JSON.parse(raw)
    if (!Array.isArray(list)) return []
    const out: SavedPlace[] = []
    const seen = new Set<string>()
    for (const item of list) {
      const place = toPlace(item)
      if (!place) continue
      const key = keyOf(place)
      if (seen.has(key)) continue
      seen.add(key)
      out.push(place)
      if (out.length >= MAX_FAVORITES) break
    }
    return out
  } catch {
    return []
  }
}

/** 최근 목적지: 같은 곳은 맨 앞으로 올리고, 오래된 것부터 버린다. */
export function parseRecent(raw: string | null | undefined): SavedPlace[] {
  return parseFavorites(raw).slice(0, MAX_RECENT)
}

export function pushRecent(list: readonly SavedPlace[], place: SavedPlace, max = MAX_RECENT): SavedPlace[] {
  const key = keyOf(place)
  const rest = list.filter((item) => keyOf(item) !== key)
  return [place, ...rest].slice(0, max)
}

export function toggleFavorite(list: readonly SavedPlace[], place: SavedPlace): SavedPlace[] {
  const key = keyOf(place)
  const exists = list.some((item) => keyOf(item) === key)
  if (exists) return list.filter((item) => keyOf(item) !== key)
  return [place, ...list].slice(0, MAX_FAVORITES)
}

export function isFavorite(list: readonly SavedPlace[], place: SavedPlace | null): boolean {
  if (!place) return false
  const key = keyOf(place)
  return list.some((item) => keyOf(item) === key)
}

/** 이름으로 즐겨찾기 자리(집·회사)를 찾는다. */
export function findSlot(list: readonly SavedPlace[], slot: string): SavedPlace | null {
  const want = slot.trim()
  return list.find((item) => item.name.trim() === want) ?? null
}

/** 저장/읽기를 한 겹으로. 브리지와 localStorage 를 같이 본다. */
export interface StorageLike {
  getItem(key: string): Promise<string>
  setItem(key: string, value: string): Promise<void>
}

export class PlaceStore {
  private favorites: SavedPlace[] = []
  private recent: SavedPlace[] = []
  private ready = false

  constructor(private storage: StorageLike) {}

  async load(): Promise<void> {
    if (this.ready) return
    this.ready = true
    const [fav, rec] = await Promise.all([
      this.storage.getItem(FAVORITES_KEY).catch(() => ''),
      this.storage.getItem(RECENT_KEY).catch(() => ''),
    ])
    this.favorites = parseFavorites(fav || browserGet(FAVORITES_KEY))
    this.recent = parseRecent(rec || browserGet(RECENT_KEY))
  }

  get favoriteList(): SavedPlace[] {
    return this.favorites.slice()
  }

  get recentList(): SavedPlace[] {
    return this.recent.slice()
  }

  async addRecent(place: SavedPlace): Promise<SavedPlace[]> {
    this.recent = pushRecent(this.recent, place)
    await this.save(RECENT_KEY, this.recent)
    return this.recentList
  }

  async toggleFavorite(place: SavedPlace): Promise<SavedPlace[]> {
    this.favorites = toggleFavorite(this.favorites, place)
    await this.save(FAVORITES_KEY, this.favorites)
    return this.favoriteList
  }

  async removeFavorite(place: SavedPlace): Promise<SavedPlace[]> {
    this.favorites = toggleFavorite(this.favorites, place)
    await this.save(FAVORITES_KEY, this.favorites)
    return this.favoriteList
  }

  private async save(key: string, list: SavedPlace[]): Promise<void> {
    const raw = JSON.stringify(list)
    browserSet(key, raw)
    try {
      await this.storage.setItem(key, raw)
    } catch {
      /* 브리지가 없으면 브라우저에만 남는다 */
    }
  }
}

/** 마지막으로 받은 좌표 — GPS 가 막혀도 "주변"을 찾을 때 쓸 수 있게 기억한다. */
export interface LastFix {
  lat: number
  lon: number
  updatedAt: number
}

/** 일주일이 지난 기억은 다른 동네일 수 있어 쓰지 않는다. */
export const LAST_FIX_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000

export function parseLastFix(raw: string | null | undefined, now: number = Date.now()): LastFix | null {
  if (!raw) return null
  try {
    const o = JSON.parse(raw) as Record<string, unknown>
    const lat = Number(o.lat)
    const lon = Number(o.lon)
    const at = Number(o.updatedAt)
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || !Number.isFinite(at)) return null
    if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null
    if (now - at > LAST_FIX_MAX_AGE_MS || now - at < -300_000) return null
    return { lat, lon, updatedAt: at }
  } catch {
    return null
  }
}

export async function saveLastFix(storage: StorageLike, fix: LastFix): Promise<void> {
  const raw = JSON.stringify(fix)
  browserSet(LAST_FIX_KEY, raw)
  try {
    await storage.setItem(LAST_FIX_KEY, raw)
  } catch {
    /* 브리지가 없으면 브라우저에만 */
  }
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
