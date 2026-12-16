// 📍 Where the wearer is, so "가까운 쌀국수 맛집" has a place to mean.
//
// Two sources, whichever is fresher:
//   · the phone's own GPS (`navigator.geolocation`) — works in Chrome/Samsung
//     Internet, and in the Even app when its WebView allows it; a refusal is
//     silent and costs nothing,
//   · the relay's stored fix (`?action=location`), which MacroDroid fills with
//     the phone's last known location every so often — that is the route that
//     works inside the Even app, where geolocation is often blocked.
//
// A coordinate is not a place name, so the first fix in a ~1 km square is turned
// into a short neighbourhood label by Nominatim (OpenStreetMap, no key). It is
// cached per square, so asking five questions from one café is one lookup, and a
// label is a nicety — if that lookup fails the coordinates alone still answer.
//
// Nothing here ever invents a location: no fix means an empty result, and the
// prompt then tells the model to ask the wearer for the neighbourhood.

export interface GeoFix {
  lat: number
  lon: number
  /** Metres, when the source reported it. */
  accuracy?: number
  /** A short neighbourhood name ("광주 치평동"), when one could be found. */
  label?: string
  source: 'gps' | 'relay'
  /** When the fix was taken, ms since epoch. */
  updatedAt: number
}

/** The phone's GPS is given this long before the answer goes ahead without it. */
export const GPS_TIMEOUT_MS = 4000
/** A position the phone already holds may be this old and still be reused. */
export const GPS_MAX_AGE_MS = 180_000
/** The relay round trip is short; past this it is not worth waiting for. */
export const RELAY_TIMEOUT_MS = 5000
/**
 * How old a fix may be and still describe "here". A relay fix is a snapshot from
 * the phone; six hours of walking makes it another neighbourhood, so past this
 * the lens says the location is old instead of answering as if it were current.
 */
export const LOCATION_FRESH_MS = 6 * 60 * 60 * 1000
/** The relay keeps a fix for a day (24 h), so older than that is nothing at all. */
export const LOCATION_MAX_MS = 24 * 60 * 60 * 1000

export const REVERSE_URL = 'https://nominatim.openstreetmap.org/reverse'
export const REVERSE_TIMEOUT_MS = 3500
/** ~1.1 km: one label covers a square this wide, so we do not hammer Nominatim. */
export const LABEL_GRID = 0.01

/** A real coordinate, not NaN and not off the planet. */
export function isCoordinate(lat: unknown, lon: unknown): boolean {
  return (
    typeof lat === 'number' &&
    typeof lon === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    lat >= -90 &&
    lat <= 90 &&
    lon >= -180 &&
    lon <= 180
  )
}

/** The label a fix should carry: trimmed, one line, short enough for a lens. */
export function tidyLabel(value: unknown): string {
  if (typeof value !== 'string') return ''
  const text = value.replace(/\s+/g, ' ').trim()
  return text.length > 40 ? text.slice(0, 40).trimEnd() : text
}

export function makeFix(
  raw: { lat: unknown; lon: unknown; accuracy?: unknown; label?: unknown },
  source: 'gps' | 'relay',
  updatedAt: number,
): GeoFix | null {
  if (!isCoordinate(raw.lat, raw.lon)) return null
  const accuracy =
    typeof raw.accuracy === 'number' && Number.isFinite(raw.accuracy) && raw.accuracy >= 0
      ? Math.round(raw.accuracy)
      : undefined
  const label = tidyLabel(raw.label)
  return {
    lat: raw.lat as number,
    lon: raw.lon as number,
    ...(accuracy === undefined ? {} : { accuracy }),
    ...(label ? { label } : {}),
    source,
    updatedAt,
  }
}

// ── The phone's GPS ─────────────────────────────────────────────────────────

type PositionLike = { coords: { latitude: number; longitude: number; accuracy?: number } }

/** A browser position as a fix, with the time it was read. */
export function fixFromPosition(position: PositionLike, now: number = Date.now()): GeoFix | null {
  return makeFix(
    {
      lat: position?.coords?.latitude,
      lon: position?.coords?.longitude,
      accuracy: position?.coords?.accuracy,
    },
    'gps',
    now,
  )
}

function geolocation(): Geolocation | null {
  try {
    const geo = (globalThis as { navigator?: { geolocation?: Geolocation } }).navigator?.geolocation
    return geo && typeof geo.getCurrentPosition === 'function' ? geo : null
  } catch {
    return null
  }
}

/**
 * One position from the phone, or `null` — a blocked permission, a WebView with
 * no geolocation and a timeout all mean the same thing here: answer without it.
 * `enableHighAccuracy` is off on purpose: a coarse fix in a second is worth more
 * to "nearby" than a precise one after ten.
 */
export async function browserFix(
  timeoutMs: number = GPS_TIMEOUT_MS,
  now: () => number = Date.now,
): Promise<GeoFix | null> {
  const geo = geolocation()
  if (!geo) return null
  return new Promise<GeoFix | null>((resolve) => {
    let settled = false
    const finish = (fix: GeoFix | null) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(fix)
    }
    const timer = setTimeout(() => finish(null), Math.max(500, timeoutMs))
    try {
      geo.getCurrentPosition(
        (position) => finish(fixFromPosition(position as PositionLike, now())),
        () => finish(null),
        { enableHighAccuracy: false, timeout: Math.max(500, timeoutMs), maximumAge: GPS_MAX_AGE_MS },
      )
    } catch {
      finish(null)
    }
  })
}

// ── The relay's stored fix ──────────────────────────────────────────────────

/** The URL the app reads (`lat`/`lon` absent = read back what is stored). */
export function relayLocationUrl(relayUrl: string, token: string): string {
  const base = String(relayUrl || '').trim()
  if (!base || !token) return ''
  try {
    const url = new URL(base)
    url.searchParams.set('action', 'location')
    url.searchParams.set('token', token)
    return url.toString()
  } catch {
    return ''
  }
}

/**
 * The GET line to paste into MacroDroid that pushes the phone's own location.
 * `[last_loc_lat]`/`[last_loc_long]` are MacroDroid's own variables, filled with
 * the last known location when the macro runs.
 */
export function macroLocationUrl(relayUrl: string, token: string): string {
  const base = relayLocationUrl(relayUrl, token)
  if (!base) return ''
  return `${base}&lat=[last_loc_lat]&lon=[last_loc_long]`
}

function parseTime(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string') {
    const at = Date.parse(value)
    if (Number.isFinite(at)) return at
  }
  return NaN
}

/**
 * The relay's answer as a fix. `now` is used to date an answer that carried only
 * an age, and a fix older than the relay's own day is nothing.
 */
export function parseRelayFix(json: unknown, now: number = Date.now()): GeoFix | null {
  if (!json || typeof json !== 'object' || Array.isArray(json)) return null
  const body = json as Record<string, unknown>
  if (body.ok !== true || body.hasLocation !== true) return null
  let at = parseTime(body.updatedAt)
  if (!Number.isFinite(at)) {
    const age = Number(body.ageMs)
    at = Number.isFinite(age) && age >= 0 ? now - age : now
  }
  if (now - at > LOCATION_MAX_MS) return null
  return makeFix({ lat: body.lat, lon: body.lon, accuracy: body.accuracy, label: body.label }, 'relay', at)
}

/** One gentle read of the relay; anything wrong is simply "no relay fix". */
export async function relayFix(
  relayUrl: string,
  token: string,
  fetchImpl: typeof fetch = fetch,
  now: number = Date.now(),
): Promise<GeoFix | null> {
  const url = relayLocationUrl(relayUrl, token)
  if (!url) return null
  const controller = typeof AbortController === 'function' ? new AbortController() : undefined
  const timer = controller ? setTimeout(() => controller.abort(), RELAY_TIMEOUT_MS) : undefined
  try {
    const res = await fetchImpl(url, {
      headers: { Accept: 'application/json' },
      ...(controller ? { signal: controller.signal } : {}),
    })
    if (!res.ok) return null
    return parseRelayFix(await res.json(), now)
  } catch {
    return null
  } finally {
    if (timer) clearTimeout(timer)
  }
}

// ── Choosing between them ───────────────────────────────────────────────────

/** The newer of two fixes, keeping the other one's label when it has none. */
export function fresher(a: GeoFix | null, b: GeoFix | null): GeoFix | null {
  if (!a) return b
  if (!b) return a
  const [newer, older] = a.updatedAt >= b.updatedAt ? [a, b] : [b, a]
  if (!newer.label && older.label) return { ...newer, label: older.label }
  return newer
}

/** True when the fix still describes where the wearer is (six hours). */
export function isFresh(fix: GeoFix | null, now: number = Date.now()): boolean {
  if (!fix) return false
  const age = now - fix.updatedAt
  return age >= -60_000 && age <= LOCATION_FRESH_MS
}

/** "방금", "3분 전", "2시간 전" — how old a fix is, in the wearer's words. */
export function ageText(ms: number): string {
  const minutes = Math.floor(Math.max(0, ms) / 60_000)
  if (minutes < 1) return '방금'
  if (minutes < 60) return `${minutes}분 전`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}시간 전`
  return `${Math.floor(hours / 24)}일 전`
}

// ── A neighbourhood name for a coordinate ───────────────────────────────────

/** One label per ~1 km square, kept for the session (a walk is one lookup each). */
const labels = new Map<string, { label: string; at: number }>()
export const LABEL_CACHE_MS = 12 * 60 * 60 * 1000

export function labelKey(lat: number, lon: number): string {
  const step = (n: number) => (Math.round(n / LABEL_GRID) * LABEL_GRID).toFixed(2)
  return `${step(lat)},${step(lon)}`
}

/** Tests start from an empty label cache. */
export function clearLabelCache(): void {
  labels.clear()
}

/** The narrowest useful part of a Nominatim address, with its city. */
export function labelFromAddress(address: unknown): string {
  if (!address || typeof address !== 'object' || Array.isArray(address)) return ''
  const a = address as Record<string, unknown>
  const pick = (keys: string[]): string => {
    for (const key of keys) {
      const value = stripAdminPrefix(tidyLabel(a[key]))
      if (value) return value
    }
    return ''
  }
  const near = pick(['neighbourhood', 'suburb', 'quarter', 'city_district', 'hamlet', 'village', 'road'])
  const city = pick(['city', 'town', 'municipality', 'county', 'state'])
  if (near && city && near.toLowerCase() !== city.toLowerCase()) return `${city} ${near}`
  return near || city || ''
}

/**
 * Vietnamese addresses arrive as "Phường Ngũ Hành Sơn" / "Đường Võ Nguyên Giáp".
 * The administrative word adds nothing on a lens line, so it goes.
 */
export function stripAdminPrefix(value: string): string {
  return value
    .replace(/^(?:phường|phuong|đường|duong|quận|quan|huyện|huyen|xã|xa|thị trấn|thi tran|thành phố|thanh pho)\s+/i, '')
    .trim()
}

/**
 * The neighbourhood a coordinate sits in, or '' — Nominatim is a nicety, so a
 * slow or failing lookup never delays or breaks the answer.
 */
export async function reverseLabel(
  lat: number,
  lon: number,
  fetchImpl: typeof fetch = fetch,
  now: number = Date.now(),
): Promise<string> {
  if (!isCoordinate(lat, lon)) return ''
  const key = labelKey(lat, lon)
  const hit = labels.get(key)
  if (hit && now - hit.at < LABEL_CACHE_MS) return hit.label
  const url =
    `${REVERSE_URL}?format=jsonv2&lat=${lat.toFixed(4)}&lon=${lon.toFixed(4)}` +
    '&zoom=16&accept-language=ko&addressdetails=1'
  const controller = typeof AbortController === 'function' ? new AbortController() : undefined
  const timer = controller ? setTimeout(() => controller.abort(), REVERSE_TIMEOUT_MS) : undefined
  try {
    const res = await fetchImpl(url, {
      headers: { Accept: 'application/json' },
      ...(controller ? { signal: controller.signal } : {}),
    })
    if (!res.ok) return ''
    const json = (await res.json()) as { address?: unknown; display_name?: unknown }
    const label =
      labelFromAddress(json?.address) || tidyLabel(String(json?.display_name || '').split(',')[0] || '')
    if (label) labels.set(key, { label, at: now })
    return label
  } catch {
    return ''
  } finally {
    if (timer) clearTimeout(timer)
  }
}

// ── One call for a question ─────────────────────────────────────────────────

export interface LocationOptions {
  /** The relay base URL from settings (…/api/relay). */
  relayUrl?: string
  /** The device's secret, the same one notifications use. */
  token?: string
  fetchImpl?: typeof fetch
  now?: number
  /** Budget for the phone's GPS; the relay is asked in parallel. */
  timeoutMs?: number
  /** Skip the phone's GPS (a WebView known to block it). */
  gps?: boolean
  /** Ask Nominatim for a neighbourhood name (default: yes). */
  label?: boolean
}

/**
 * The wearer's location right now: the fresher of the phone's GPS and the
 * relay's stored fix, labelled with its neighbourhood. `null` when neither
 * source answered — never a guessed place.
 */
export async function currentLocation(opts: LocationOptions = {}): Promise<GeoFix | null> {
  const now = opts.now ?? Date.now()
  const [gps, relay] = await Promise.all([
    opts.gps === false ? Promise.resolve(null) : browserFix(opts.timeoutMs ?? GPS_TIMEOUT_MS, () => now),
    opts.token && opts.relayUrl
      ? relayFix(opts.relayUrl, opts.token, opts.fetchImpl ?? fetch, now)
      : Promise.resolve(null),
  ])
  let fix = fresher(gps, relay)
  if (!fix) return null
  if (!fix.label && opts.label !== false) {
    const label = await reverseLabel(fix.lat, fix.lon, opts.fetchImpl ?? fetch, now)
    if (label) fix = { ...fix, label }
  }
  return fix
}

// ── What the assistant is told ──────────────────────────────────────────────

/** The coordinate as written in the prompt: 6 decimals is ~10 cm. */
export function formatCoordinate(fix: GeoFix): string {
  return `${fix.lat.toFixed(4)}, ${fix.lon.toFixed(4)}`
}

/**
 * The system-prompt paragraph for a fix, or '' when there is none. It is written
 * as a statement of fact the model may rely on, because the numbers came from
 * the phone a moment ago — and with a label, it also says which neighbourhood
 * the wearer is already standing in.
 */
export function locationPrompt(fix: GeoFix | null, now: number = Date.now()): string {
  if (!fix) return ''
  const where = fix.label ? `${fix.label} (${formatCoordinate(fix)})` : formatCoordinate(fix)
  const source = fix.source === 'gps' ? "the phone's GPS" : 'the phone location shared through MacroDroid'
  const age = ageText(now - fix.updatedAt)
  return (
    `Wearer's current location: ${where} — from ${source}, ${age}. ` +
    'When the wearer says "here", "nearby", "가까운", or asks for food, cafés, shops, pharmacies, ' +
    'sights, directions, distance or the weather where they are, this is exactly where they are standing: ' +
    'name places they could walk to from this point (the neighbourhood above, not a generic city centre), ' +
    'and use the coordinates for the weather or a distance. Never say you cannot see their location, ' +
    'and never ask them where they are while this line is present.'
  )
}

/**
 * The honest rule when the wearer asked something local and there is no fix.
 * 1.4.3: no fixed trip. Nothing is known about the country, so the model answers
 * what does not depend on place and asks for the neighbourhood.
 */
export const NO_LOCATION_RULE =
  '- You cannot see the wearer\'s location in this request. Do not guess a neighbourhood, a street or a distance, and do not assume a city or a country. Answer what does not depend on where they are, and add one short sentence asking them to say the neighbourhood ("시청 근처") or to turn phone location on so you can point at the closest place.'

/** The phone card's line: `📍 광주 치평동 · 3분 전` or what is missing. */
export function locationLine(fix: GeoFix | null, now: number = Date.now()): string {
  if (!fix) return '위치 미연결 — 지역명을 말하거나 MacroDroid 위치를 켜 주세요'
  const where = fix.label || formatCoordinate(fix)
  const age = ageText(now - fix.updatedAt)
  return isFresh(fix, now) ? `📍 ${where} · ${age}` : `📍 ${where} · ${age} (오래된 위치예요)`
}
