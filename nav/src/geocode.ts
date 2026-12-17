// 목적지 찾기: 국내 상호(중계의 카카오맵) + Photon(komoot) + Nominatim(OpenStreetMap), 모두 무료·키 없음.
//
// 국내 가게 이름은 중계(`?action=place`)가 카카오맵 검색으로 먼저 찾는다. Photon 은
// 가게·주소를 잘 찾지만 한국어 이름 색인이 없고("한시장"·"김롱 호텔"은 못 찾는다),
// Nominatim 의 한국 색인에도 동네 카페·식당 이름("티파라치")은 거의 없다. 카카오는
// 한국 안의 장소만 알므로 해외 목적지에서는 빈 목록이 오고, 그때는 아래 두 곳이 답한다.
//
// 둘을 같이 쓰는 이유:
//   · Photon 은 가게·주소를 잘 찾고 빠르며 CORS 를 열어 준다. 다만 한국어 이름
//     색인이 없어 "한시장"·"김롱 호텔" 같은 한국어 질의는 아무것도 못 준다.
//   · Nominatim 은 accept-language=ko 로 한국어 이름을 돌려주고 한국어 질의도
//     받지만(이름:ko 태그가 있는 곳만), 느리고 브라우저 CORS 를 열지 않는다.
//     Even 앱의 WebView 에서는 열리는 경우가 있어 먼저 시도하고, 실패하면
//     Photon 결과만으로 답한다(조용히).
//
// 그래서 한국어 질의는 현지 말로 한 번 더 물어본다: "카페" → "cafe",
// "다낭 한시장" → "Cho Han". 이 표가 없으면 베트남에서 한국어 검색은 늘 빈손이다.
//
// 결과는 지금 있는 곳에서 가까운 순으로 정렬한다(먼 도시의 동명 가게가 먼저
// 나오면 안 된다).

import { haversine, isCoordinate, type LatLon } from './geo'
import { DEFAULT_RELAY_URL } from './location'

export type PlaceSource = 'photon' | 'nominatim' | 'kakao'

export interface Place {
  name: string
  address: string
  lat: number
  lon: number
  /** OSM 태그 종류("hotel", "restaurant" …). */
  kind: string
  source: PlaceSource
  /** 지금 위치에서의 거리(m) — 위치를 모르면 없음. */
  distance?: number
}

export const PHOTON_BASE = 'https://photon.komoot.io/api/'
export const NOMINATIM_SEARCH = 'https://nominatim.openstreetmap.org/search'
export const SEARCH_TIMEOUT_MS = 9000
/** 중계의 국내 상호 검색(`?action=place`)이 한 번에 돌려주는 곳 수. */
export const PLACE_LIMIT = 10
/** 같은 지역(도시) 밖의 결과는 버린다. 다낭에서 호치민 동명 가게는 쓸모없다. */
export const LOCAL_RADIUS_KM = 120
export const MAX_RESULTS = 12

/** 한국어 낱말 → 현지(베트남어) 낱말. 검색어에 있으면 한 번 더 물어본다. */
const KO_WORDS: Record<string, string> = {
  카페: 'cafe',
  커피: 'coffee',
  식당: 'quan an',
  맛집: 'quan an ngon',
  쌀국수: 'pho',
  국수: 'mi',
  밥: 'com',
  시장: 'cho',
  마트: 'sieu thi',
  편의점: 'cua hang tien loi',
  약국: 'nha thuoc',
  병원: 'benh vien',
  치과: 'nha khoa',
  호텔: 'khach san',
  숙소: 'khach san',
  리조트: 'resort',
  해변: 'bai bien',
  바다: 'bien',
  공항: 'san bay',
  은행: 'ngan hang',
  환전: 'doi tien',
  주유소: 'cay xang',
  대학교: 'dai hoc',
  공원: 'cong vien',
  사원: 'chua',
  절: 'chua',
  박물관: 'bao tang',
  관광: 'du lich',
  아파트: 'chung cu',
  빌딩: 'toa nha',
  마사지: 'massage',
  네일: 'nail',
  미용실: 'tiem cat toc',
  세탁소: 'tieu giat',
  빵: 'banh mi',
  고기: 'thit nuong',
  해산물: 'hai san',
  술집: 'quan nhau',
  노래방: 'karaoke',
  영화관: 'rap chieu phim',
  수영장: 'ho boi',
  체육관: 'phong gym',
}

/** 다낭에서 한국어로 부르는 이름 → 현지 이름. */
const ALIASES: [RegExp, string][] = [
  [/한시장|한 마켓|한마켓/gi, 'Cho Han'],
  [/미케\s?비치|미케해변|마이케/gi, 'My Khe Beach'],
  [/용다리|드래곤\s?브리지|용\s?브리지/gi, 'Cau Rong'],
  [/한강대교|한강/gi, 'Song Han'],
  [/다낭\s?공항|다낭공항/gi, 'San bay Da Nang'],
  [/바나힐|바나\s?힐/gi, 'Ba Na Hills'],
  [/안트엉|안\s?트엉/gi, 'An Thuong'],
  [/미케/gi, 'My Khe'],
  [/다낭|다낙/gi, 'Da Nang'],
  [/호이안|호이\s?안/gi, 'Hoi An'],
  [/후에/gi, 'Hue'],
  [/호치민|사이공/gi, 'Ho Chi Minh'],
  [/하노이/gi, 'Ha Noi'],
  [/빅씨|빅C/gi, 'Big C'],
  [/롯데마트|롯데\s?마트/gi, 'Lotte Mart'],
  [/빈컴|빈\s?컴/gi, 'Vincom'],
  [/코코리코|코코\s?리코/gi, 'Cocorico'],
]

/** 한 질의에 낱말이 들어 있으면 현지 말을 덧붙인 질의를 만든다. */
function wordVariants(q: string): string[] {
  const out: string[] = []
  const lower = q.toLowerCase()
  const words = q.split(/\s+/).filter(Boolean)
  const mapped = words.filter((w) => KO_WORDS[w])
  if (mapped.length) {
    const rest = words.filter((w) => !KO_WORDS[w]).join(' ')
    for (const w of mapped) {
      const local = KO_WORDS[w]
      out.push(rest ? `${local} ${rest}` : local)
    }
  }
  if (!mapped.length) {
    // 낱말 단위가 아니어도 문장 안에 섞여 있으면("근처약국") 찾아 바꾼다.
    for (const [ko, local] of Object.entries(KO_WORDS)) {
      if (lower.includes(ko)) out.push(q.replace(new RegExp(ko, 'g'), local))
    }
  }
  return out
}

/**
 * 검색어를 현지 말 후보까지 늘린다. 첫 값은 언제나 사용자가 친 그대로다.
 * 한국어가 없으면 그대로 한 개.
 */
export function expandQuery(query: string): string[] {
  const q = String(query ?? '').trim()
  if (!q) return []
  const out = [q]
  const push = (v: string) => {
    const text = v.replace(/\s+/g, ' ').trim()
    if (text && !out.some((x) => x.toLowerCase() === text.toLowerCase())) out.push(text)
  }
  let aliasHit = false
  // 별칭의 현지 이름만 따로 먼저 넣는다: "한시장" → "Cho Han" 이 가장 잘 맞는다.
  for (const [pattern, local] of ALIASES) {
    if (pattern.test(q)) {
      aliasHit = true
      push(local)
    }
    pattern.lastIndex = 0
  }
  for (const [pattern, local] of ALIASES) {
    if (pattern.test(q)) push(q.replace(pattern, local))
    pattern.lastIndex = 0
  }
  for (const variant of wordVariants(q)) push(variant)
  if (aliasHit) {
    // "다낭 한시장" 에서 현지 이름만 남긴 질의도 한 번 더.
    for (const [pattern] of ALIASES) {
      if (pattern.test(q)) push(q.replace(pattern, ' '))
      pattern.lastIndex = 0
    }
  }
  return out.slice(0, 4)
}

/** Photon 검색 URL. 지금 위치를 주면 그 근처를 먼저 보여 준다. */
export function photonUrl(query: string, center?: LatLon | null, limit = 8): string {
  const params = new URLSearchParams({ q: query, limit: String(limit) })
  if (center && isCoordinate(center.lat, center.lon)) {
    params.set('lat', center.lat.toFixed(5))
    params.set('lon', center.lon.toFixed(5))
  }
  return `${PHOTON_BASE}?${params.toString()}`
}

/**
 * 중계의 국내 상호 검색 URL(`?action=place&q=…&lat=…&lon=…`). 지금 위치를 주면
 * 그 근처 가게가 앞에 오도록 거리를 함께 받는다. 중계 주소가 없으면 빈 문자열.
 */
export function placeUrl(
  relayUrl: string,
  query: string,
  center?: LatLon | null,
  limit = PLACE_LIMIT,
): string {
  const base = String(relayUrl ?? '').trim()
  const q = String(query ?? '').trim()
  if (!base || !q) return ''
  try {
    const url = new URL(base)
    url.searchParams.set('action', 'place')
    url.searchParams.set('q', q)
    url.searchParams.set('limit', String(limit))
    if (center && isCoordinate(center.lat, center.lon)) {
      url.searchParams.set('lat', center.lat.toFixed(5))
      url.searchParams.set('lon', center.lon.toFixed(5))
    }
    return url.toString()
  } catch {
    return ''
  }
}

/** Nominatim 검색 URL. viewbox 로 지금 지역을 우선하되 제한하지는 않는다. */
export function nominatimUrl(query: string, center?: LatLon | null, limit = 8): string {
  const params = new URLSearchParams({
    q: query,
    format: 'jsonv2',
    limit: String(limit),
    addressdetails: '1',
    'accept-language': 'ko,vi,en',
  })
  if (center && isCoordinate(center.lat, center.lon)) {
    const d = 0.35
    params.set(
      'viewbox',
      `${(center.lon - d).toFixed(4)},${(center.lat + d).toFixed(4)},${(center.lon + d).toFixed(4)},${(center.lat - d).toFixed(4)}`,
    )
  }
  return `${NOMINATIM_SEARCH}?${params.toString()}`
}

function tidyText(value: unknown, max = 60): string {
  if (typeof value !== 'string') return ''
  const text = value.replace(/\s+/g, ' ').trim()
  return text.length > max ? text.slice(0, max).trimEnd() : text
}

/** Photon FeatureCollection → Place[]. */
export function parsePhoton(json: unknown): Place[] {
  const features = (json as { features?: unknown })?.features
  if (!Array.isArray(features)) return []
  const out: Place[] = []
  for (const feature of features) {
    const f = feature as { geometry?: { coordinates?: unknown }; properties?: Record<string, unknown> }
    const coords = f?.geometry?.coordinates
    if (!Array.isArray(coords) || coords.length < 2) continue
    const lon = Number(coords[0])
    const lat = Number(coords[1])
    if (!isCoordinate(lat, lon)) continue
    const p = f.properties ?? {}
    const street = tidyText(p.street, 40)
    const name =
      tidyText(p.name, 60) ||
      street ||
      tidyText(p.city, 40) ||
      tidyText(p.district, 40)
    if (!name) continue
    const address = [street, tidyText(p.district, 30), tidyText(p.city, 30), tidyText(p.country, 30)]
      .filter((part, i, arr) => part && arr.indexOf(part) === i && part !== name)
      .join(', ')
    out.push({
      name,
      address,
      lat,
      lon,
      kind: tidyText(p.osm_value, 24) || tidyText(p.type, 24),
      source: 'photon',
    })
  }
  return out
}

/** 중계 `?action=place` 의 답 → Place[]. (카카오맵: 도로명 주소·업종·전화까지 온다) */
export function parseRelayPlaces(json: unknown): Place[] {
  const rows = (json as { places?: unknown })?.places
  if (!Array.isArray(rows)) return []
  const out: Place[] = []
  for (const row of rows) {
    const o = row as Record<string, unknown>
    const lat = Number(o.lat)
    const lon = Number(o.lon)
    if (!isCoordinate(lat, lon)) continue
    const name = tidyText(o.name, 80)
    if (!name) continue
    const road = tidyText(o.roadAddress, 80)
    out.push({
      name,
      address: tidyText(o.address, 80) || road,
      lat,
      lon,
      kind: tidyText(o.kind, 24) || '가게',
      source: 'kakao',
    })
  }
  return out
}

/** Nominatim jsonv2 배열 → Place[]. */
export function parseNominatim(json: unknown): Place[] {
  if (!Array.isArray(json)) return []
  const out: Place[] = []
  for (const row of json) {
    const o = row as Record<string, unknown>
    const lat = Number(o.lat)
    const lon = Number(o.lon)
    if (!isCoordinate(lat, lon)) continue
    const address = (o.address ?? {}) as Record<string, unknown>
    const head =
      tidyText(o.name, 60) ||
      tidyText(address.amenity, 60) ||
      tidyText(address.shop, 60) ||
      tidyText(address.tourism, 60) ||
      tidyText(address.road, 60)
    const display = tidyText(o.display_name, 100)
    const name = head || display.split(',')[0] || ''
    if (!name) continue
    const tail = display
      .split(',')
      .map((part) => part.trim())
      .filter((part) => part && part !== name)
      .slice(0, 2)
      .join(', ')
    out.push({
      name,
      address: tail,
      lat,
      lon,
      kind: tidyText(o.category, 24) || tidyText(o.type, 24),
      source: 'nominatim',
    })
  }
  return out
}

function keyOf(place: Place): string {
  return `${place.name.toLowerCase().replace(/\s+/g, '')}@${place.lat.toFixed(3)},${place.lon.toFixed(3)}`
}

/**
 * 이름으로 찾는 질의인가. "카페"·"약국"처럼 분류만 말한 한 낱말이면 가까운
 * 순서가 쓸모 있고, "Chợ Hàn"처럼 이름을 말했으면 비슷한 이름이 먼저 와야 한다.
 */
export function isCategoryQuery(query: string): boolean {
  const q = String(query ?? '')
    .trim()
    .toLowerCase()
  if (!q || /\s/.test(q)) return false
  return Object.prototype.hasOwnProperty.call(KO_WORDS, q)
}

function normName(value: string): string {
  return deaccent(value.toLowerCase()).replace(/[^a-z0-9가-힣]/g, '')
}

/**
 * 질의와 이름이 얼마나 맞는가 0~100. 같은 이름 100, 이름이 서로를 품으면 60,
 * 낟말 하나만 걸리면 35 — 거리만으로 줄 세우면 "Chợ Hàn"을 찾았는데 1.5km
 * 옆의 "Chợ Bắc Mỹ An"이 먼저 오는 일이 생긴다.
 */
export function relevance(place: Pick<Place, 'name'>, queries: readonly string[]): number {
  const name = normName(place.name)
  if (!name) return 0
  const nameTokens = splitTokens(place.name)
  let best = 0
  for (const query of queries) {
    const q = normName(query)
    if (!q) continue
    if (name === q) best = Math.max(best, 100)
    else if (name.startsWith(q) || q.startsWith(name)) best = Math.max(best, 80)
    else if (name.includes(q) || q.includes(name)) best = Math.max(best, 60)
    else {
      const tokens = splitTokens(query)
      if (!tokens.length) continue
      const hit = tokens.filter((t) => nameTokens.some((n) => n.includes(t))).length
      if (hit) best = Math.max(best, 25 + Math.round((hit / tokens.length) * 20))
    }
  }
  return best
}

function splitTokens(value: string): string[] {
  return String(value ?? '')
    .toLowerCase()
    .split(/\s+/)
    .map(normName)
    .filter((t) => t.length > 1)
}

function deaccent(value: string): string {
  return (
    value
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      // NFD 는 한글도 자모로 쪼개 놓는다(티 → 티). 그대로 두면 아래 정규식이
      // 자모를 모두 지워 한글 이름이 빈 문자열이 되고, 이름 맞춤 점수가 늘 0 이 된다.
      .normalize('NFC')
  )
}

/** 두 곳의 결과를 합친다: 같은 곳은 하나로, 질의에 맞는 이름과 가까운 순으로. */
export interface MergeOptions {
  /** 이 질의들에 이름이 맞는 곳을 앞에 둔다. */
  queries?: readonly string[]
  /** 이름 맞춤을 무시하고 거리만으로(분류 검색). */
  byDistance?: boolean
}

export function mergePlaces(
  lists: readonly Place[][],
  center?: LatLon | null,
  max = MAX_RESULTS,
  opts: MergeOptions = {},
): Place[] {
  const seen = new Set<string>()
  const merged: Place[] = []
  for (const list of lists) {
    for (const place of list) {
      const key = keyOf(place)
      if (seen.has(key)) {
        // 먼저 들어온 쪽을 남기되, 주소가 비어 있으면 채운다.
        const at = merged.findIndex((p) => keyOf(p) === key)
        if (at >= 0 && !merged[at].address && place.address) merged[at] = { ...merged[at], address: place.address }
        continue
      }
      seen.add(key)
      merged.push({ ...place })
    }
  }
  const hasCenter = !!(center && isCoordinate(center.lat, center.lon))
  const queries = opts.queries ?? []
  const byName = !opts.byDistance && queries.length > 0
  if (hasCenter) {
    for (const place of merged) place.distance = haversine(center as LatLon, place)
    const near = merged.filter((p) => (p.distance ?? 0) <= LOCAL_RADIUS_KM * 1000)
    // 이름이 거의 같은 곳은 120km 밖이어도 남긴다 — 집에서 다른 동네 가게 이름을
    // 넣었을 때, 근처의 엉뚱한 카페 하나 때문에 그 가게가 사라지면 안 된다.
    const farByName = byName
      ? merged.filter((p) => (p.distance ?? 0) > LOCAL_RADIUS_KM * 1000 && relevance(p, queries) >= 80)
      : []
    if (near.length) {
      merged.length = 0
      merged.push(...near, ...farByName)
    }
  }
  const scored = merged.map((place) => ({ place, rel: byName ? relevance(place, queries) : 0 }))
  scored.sort((a, b) => {
    if (byName && a.rel !== b.rel) return b.rel - a.rel
    const da = a.place.distance ?? Number.POSITIVE_INFINITY
    const db = b.place.distance ?? Number.POSITIVE_INFINITY
    return da - db
  })
  return scored.map((s) => s.place).slice(0, max)
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

function defaultFetch(input: string, init?: RequestInit): Promise<Response> {
  const f = (globalThis as { fetch?: typeof fetch }).fetch
  if (!f) return Promise.reject(new Error('fetch is not available here'))
  return f(input, init)
}

async function getJson(url: string, f: FetchLike, timeoutMs = SEARCH_TIMEOUT_MS): Promise<unknown> {
  const controller = typeof AbortController === 'function' ? new AbortController() : undefined
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : undefined
  try {
    const res = await f(url, {
      headers: { Accept: 'application/json' },
      ...(controller ? { signal: controller.signal } : {}),
    })
    if (!res.ok) return null
    return await res.json()
  } catch {
    return null
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/** Nominatim 은 1초에 한 번까지만(정책). 이 앱은 한 번 검색에 한 번만 부른다. */
export const NOMINATIM_MIN_GAP_MS = 1100
let lastNominatimAt = 0

export function noteNominatimCall(now: number): void {
  lastNominatimAt = now
}

export function nominatimWait(now: number): number {
  return Math.max(0, NOMINATIM_MIN_GAP_MS - (now - lastNominatimAt))
}

export function resetNominatimClock(): void {
  lastNominatimAt = 0
}

export interface SearchOptions {
  center?: LatLon | null
  fetchImpl?: FetchLike
  now?: () => number
  timeoutMs?: number
  /** Nominatim 을 부를지(기본: 부른다). */
  nominatim?: boolean
  /** 국내 상호 검색을 부를 중계 주소(기본: 공개 중계). 빈 문자열이면 부르지 않는다. */
  relayUrl?: string
  /** Nominatim 정책상의 1초 간격을 기다리는 함수(테스트에서 바꿔 끼운다). */
  sleep?: (ms: number) => Promise<void>
}

export interface SearchResult {
  places: Place[]
  /** 어떤 질의로 찾았는지(폰 화면 안내용). */
  queries: string[]
  /** Nominatim 이 응답했는가 — false 면 Photon 만으로 찾은 것. */
  nominatim: boolean
  /** 국내 상호 검색(중계·카카오맵)이 응답했는가. */
  relay: boolean
  /** 모두 실패했을 때 보여 줄 한 마디. */
  message?: string
}

/**
 * 목적지 검색. 사용자가 친 그대로를 먼저 찾고, 한국어면 현지 말 질의도 함께
 * 물어본다. 실패해도 예외를 던지지 않는다 — 폰 화면이 이유를 보여 준다.
 */
export async function searchPlaces(query: string, opts: SearchOptions = {}): Promise<SearchResult> {
  const queries = expandQuery(query)
  if (!queries.length) return { places: [], queries: [], nominatim: false, relay: false, message: '목적지를 입력해 주세요.' }
  const f = opts.fetchImpl ?? defaultFetch
  const now = opts.now ?? Date.now
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  const center = opts.center ?? null
  const timeout = opts.timeoutMs ?? SEARCH_TIMEOUT_MS
  const relayUrl = opts.relayUrl === undefined ? DEFAULT_RELAY_URL : String(opts.relayUrl ?? '').trim()

  // 국내 상호(카카오)를 가장 먼저 띄우고, 그동안 Photon 을 부른다 — 기다리는 시간은 늘지 않는다.
  const relayQ = placeUrl(relayUrl, queries[0], center)
  const relayPromise: Promise<unknown> = relayQ ? getJson(relayQ, f, timeout) : Promise.resolve(null)

  const photonLists: Place[][] = []
  let photonOk = false
  for (const q of queries.slice(0, 3)) {
    const json = await getJson(photonUrl(q, center), f, timeout)
    if (json) {
      photonOk = true
      photonLists.push(parsePhoton(json))
    }
  }

  const relayJson = await relayPromise
  // 옛 중계(place 액션이 없음)는 { ok:false, error:'unknown_action' } 을 준다 — 그때도 조용히 계속.
  const relayBody = relayJson as { ok?: unknown; places?: unknown } | null
  const relayOk = !!relayBody && relayBody.ok === true && Array.isArray(relayBody.places)
  const relayList = relayOk ? parseRelayPlaces(relayJson) : []

  let nominatimOk = false
  const nominatimLists: Place[][] = []
  if (opts.nominatim !== false) {
    const wait = nominatimWait(now())
    if (wait > 0) await sleep(wait)
    noteNominatimCall(now())
    const json = await getJson(nominatimUrl(queries[0], center), f, timeout)
    if (json) {
      nominatimOk = true
      nominatimLists.push(parseNominatim(json))
    }
    // 한국어 질의가 현지 말로 바뀌었으면 그 질의도 Nominatim 에 물어본다(한 번 더).
    const alternate = queries.find((q) => q !== queries[0] && !/[가-힣]/.test(q))
    if (alternate) {
      const wait2 = nominatimWait(now())
      if (wait2 > 0) await sleep(wait2)
      noteNominatimCall(now())
      const json2 = await getJson(nominatimUrl(alternate, center), f, timeout)
      if (json2) {
        nominatimOk = true
        nominatimLists.push(parseNominatim(json2))
      }
    }
  }

  const places = mergePlaces([relayList, ...photonLists, ...nominatimLists], center, MAX_RESULTS, {
    queries,
    byDistance: isCategoryQuery(query),
  })
  const message =
    !photonOk && !nominatimOk && !relayOk
      ? '검색 서버에 닿지 못했습니다. 인터넷을 확인하고 한 번 더 눌러 주세요.'
      : places.length
        ? undefined
        : /[가-힣]/.test(query)
          ? '찾지 못했습니다. 도로명 주소나 건물명, 영문 이름으로도 넣어 보세요.'
          : '찾지 못했습니다. 다른 이름이나 가까운 큰 곳의 이름을 함께 넣어 보세요.'
  return { places, queries, nominatim: nominatimOk, relay: relayOk, ...(message ? { message } : {}) }
}
