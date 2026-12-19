// 🗺️ From the phone's answer card to Google Maps, in one touch (1.1.3).
//
// The G2 lens is monochrome text, so it cannot show a map. The phone can: an
// answer that names places ("근처 쌀국수 맛집") carries a short list, and each one
// becomes a `🗺️ {name} 길찾기` link under the answer that opens Google Maps in
// walking mode. The destination is a *search*, not a coordinate: no model knows
// a shop's latitude, but Google Maps does, so the name plus the neighbourhood is
// the honest thing to hand it.
//
// Where the places come from, in order of trust:
//   1. the model's own `[장소]` block (`가게 이름 | 검색어`), which is asked for
//      on a local question,
//   2. a `"places": [{"name", "query"}]` array, when a model answers in JSON,
//   3. the answer's lens lines themselves — only when the question was local or
//      the lines look like a place list (distances, ratings), never for a
//      weather, stock or general-knowledge answer.
//
// Nothing here guesses a place: no name means no button.

import { isCoordinate } from './location'

/** One place a wearer can walk to: what it is called, and what to search for. */
export interface NavPlace {
  /** The name as it is said aloud: "Bánh mì Phượng". */
  name: string
  /** What Google should search for, when that is more than the name. */
  query?: string
}

/** Where the wearer is standing, when the phone or the relay said so. */
export interface NavHere {
  lat: number
  lon: number
  /** A short neighbourhood name ("다낭 미케비치"). */
  label?: string
}

/** Three buttons is what fits one answer without turning it into a directory. */
export const MAX_NAV_PLACES = 3
export const MAX_NAME_CHARS = 40
export const MAX_QUERY_CHARS = 80
/** Google Maps' walking directions, the link a phone opens in its own Maps app. */
export const MAPS_DIRECTIONS_URL = 'https://www.google.com/maps/dir/'

/** A line a lens line ends with when it is a sentence, not a shop name. */
const SENTENCE_END = /(?:요|다|까|죠|네|니까|세요|어요|아요|함|음)[.!?…\s"'’”)]*$/
/** Korean particles that make a fragment a phrase ("가격은", "여기는"). */
const PARTICLE_END = /^[가-힣]{1,6}(?:은|는|이|가|을|를|의|에|로|서|도|만|와|과|보다|부터|까지)$/
/** A distance, a rating or a price: the decoration around a name. */
const PLACE_HINT = /(\d+(?:[.,]\d+)?\s?(?:m|km|미터|킬로)(?![A-Za-z가-힣])|★|⭐|\d(?:[.,]\d)?\s?(?:점|개)(?![가-힣])|평점)/

/** One clean line: no markdown, no bullet, no stray punctuation. */
export function tidyPlace(value: unknown, max: number = MAX_NAME_CHARS): string {
  if (typeof value !== 'string') return ''
  let text = value
    .replace(/[*_`]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  text = text.replace(/^[·•\-–—:：,]+/, '').trim()
  text = text.replace(/[·•.,;:：\-–—]+$/, '').trim()
  return text.length > max ? text.slice(0, max).trimEnd() : text
}

function key(name: string): string {
  return name.toLowerCase().replace(/\s+/g, '')
}

/** Trims, dedupes and caps a list of places (three buttons, no repeats). */
export function navPlaces(list: readonly NavPlace[]): NavPlace[] {
  const out: NavPlace[] = []
  const seen = new Set<string>()
  for (const item of list) {
    const name = tidyPlace(item?.name)
    if (!name) continue
    const query = tidyPlace(item?.query, MAX_QUERY_CHARS)
    const k = key(name)
    if (seen.has(k)) continue
    seen.add(k)
    out.push(query && key(query) !== k ? { name, query } : { name })
    if (out.length >= MAX_NAV_PLACES) break
  }
  return out
}

/** Rows from whatever a model gave: strings, or objects with name/query. */
function rowsFrom(items: unknown): NavPlace[] {
  if (!Array.isArray(items)) return []
  const rows: NavPlace[] = []
  for (const item of items) {
    if (typeof item === 'string') {
      rows.push({ name: item })
      continue
    }
    if (!item || typeof item !== 'object') continue
    const o = item as Record<string, unknown>
    const name =
      typeof o.name === 'string' ? o.name : typeof o.place === 'string' ? o.place : ''
    const query =
      typeof o.query === 'string' ? o.query : typeof o.search === 'string' ? o.search : ''
    if (name.trim()) rows.push({ name, ...(query.trim() ? { query } : {}) })
  }
  return navPlaces(rows)
}

/** Places read back from a saved answer's `places` value, or none. */
export function parseNavPlaces(raw: unknown): NavPlace[] {
  return rowsFrom(raw)
}

/**
 * A `places` array a model wrote as JSON, read out of its text. A model that
 * ignores the block format sometimes still answers `{"places": [...]}`; that is
 * worth reading rather than dropping.
 */
export function placeRowsFromJson(text: string): NavPlace[] | null {
  const raw = typeof text === 'string' ? text : ''
  const at = /["']?places["']?\s*[:=]\s*\[/i.exec(raw)
  if (!at) return null
  const start = raw.indexOf('[', at.index)
  const slice = balancedArray(raw, start)
  if (!slice) return null
  try {
    // A model's JSON is sometimes one trailing comma away from valid.
    return rowsFrom(JSON.parse(slice.replace(/,\s*([\]}])/g, '$1')))
  } catch {
    return null
  }
}

/** The `[...]` that starts at `start`, with its strings respected. */
function balancedArray(text: string, start: number): string | null {
  if (start < 0) return null
  let depth = 0
  let inString = false
  let escaped = false
  for (let i = start; i < text.length; i++) {
    const ch = text[i]
    if (inString) {
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') inString = true
    else if (ch === '[') depth += 1
    else if (ch === ']') {
      depth -= 1
      if (depth <= 0) return text.slice(start, i + 1)
    }
  }
  return null
}

/** The `[장소]` / `장소:` marker that starts the places block. */
const PLACE_MARK = /^[*_`\s]*(?:[\[【]\s*장소\s*[\]】]|장소\s*[:：])\s*[:：]?\s*/

/** True when `line` opens the places block. */
export function isPlaceMark(line: string): boolean {
  return PLACE_MARK.test((line ?? '').trim().replace(/^[*_`]+/, ''))
}

/**
 * True when a fragment could be a shop's name: not a sentence ("가격은 조금
 * 비싸요"), not a bare reading ("27도"), short enough for a button.
 */
function isNameLike(name: string): boolean {
  if (!name || name.length < 2) return false
  if (!/[A-Za-z가-힣]/.test(name)) return false
  if (SENTENCE_END.test(name)) return false
  if (PARTICLE_END.test(name)) return false
  if (/^\d[\d,.]*\s?(?:도|동|원|시|분|m|km|미터)?$/i.test(name)) return false
  return name.split(/\s+/).length <= 6
}

/** One `가게 이름 | 검색어` line as a place, or [] when the line is empty. */
function placeFromBlockLine(line: string): NavPlace[] {
  const text = (line ?? '')
    .trim()
    .replace(/^[*_`]+/, '')
    .replace(/^[·•*\-–—]\s*/, '')
    .replace(/^\d{1,2}[.)]\s+/, '')
    .trim()
  if (!text) return []
  const [head, ...tail] = text.split(/\s*[|｜]\s*/)
  const name = tidyPlace(head)
  if (!isNameLike(name)) return []
  const query = tidyPlace(tail.join(' '), MAX_QUERY_CHARS)
  return [{ name, ...(query ? { query } : {}) }]
}

/**
 * The places the model listed after `[장소]`, at most three. The block ends at a
 * blank line or the next `[...]` block, so a stray line after it is not read as
 * a shop.
 */
export function parsePlaceBlock(raw: string, max: number = MAX_NAV_PLACES): NavPlace[] {
  const text = (raw ?? '').replace(/\r\n?/g, '\n')
  const rows: NavPlace[] = []
  let inside = false
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim().replace(/^[*_`]+/, '').trim()
    if (isPlaceMark(line)) {
      inside = true
      rows.push(...placeFromBlockLine(line.replace(PLACE_MARK, '')))
      continue
    }
    if (!inside) continue
    if (!line || /^[\[【]/.test(line)) {
      inside = false
      continue
    }
    rows.push(...placeFromBlockLine(line))
    if (rows.length >= max) break
  }
  return navPlaces(rows.slice(0, max))
}

/** The same answer without its `[장소]` block, so the body never shows it. */
export function stripPlaceBlock(raw: string): string {
  const text = (raw ?? '').replace(/\r\n?/g, '\n')
  const kept: string[] = []
  let inside = false
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim().replace(/^[*_`]+/, '').trim()
    if (isPlaceMark(line)) {
      inside = true
      continue
    }
    if (inside) {
      if (!line || /^[\[【]/.test(line)) inside = false
      else continue
    }
    kept.push(rawLine)
  }
  return kept.join('\n')
}

/** Places a model wrote as JSON in its answer, if any. */
export function placesInText(raw: string): NavPlace[] {
  return placeRowsFromJson(raw) ?? []
}

/**
 * The shop name at the head of a lens line, with the distance, rating, price and
 * description taken off: "Bánh mì Phượng · 300m · 4.5점" → "Bánh mì Phượng".
 * '' when the line is a sentence ("급하면 약국에서 바로 사도 괜찮아요").
 */
export function placeNameFromLine(line: string): string {
  if (typeof line !== 'string') return ''
  const raw = line.trim()
  if (!raw || SENTENCE_END.test(raw)) return ''
  let text = raw
    .replace(/^[*_`]+/, '')
    .replace(/^[·•*\-–—]\s*/, '')
    .replace(/^\d{1,2}[.)]\s+/, '')
    .replace(/^[\[【(]?\d{1,2}[\]】)]\s*/, '')
  // Everything after a separator is decoration: a distance, a rating, a note.
  text = text.split(/\s*[·•|]\s*|\s+[–—]\s+|\s+-\s+|\s*:\s*|\s*：\s*/)[0]
  text = text.replace(/\s*[(:]\s*.*$/, ' ')
  text = text.replace(/\s+\d+(?:[.,]\d+)?\s?(?:m|km|미터|킬로|분)(?![A-Za-z가-힣]).*$/i, ' ')
  text = text.replace(/\s+(?:★|⭐)?\s*\d(?:[.,]\d)?\s?(?:점|개|곳|위)(?![가-힣]).*$/, ' ')
  text = text.replace(/\s+\d[\d,.]*\s*(?:동|원|달러|엔|\$).*$/, ' ')
  text = text.replace(/\s+\d[\d,.]*\s*$/, ' ')
  const name = tidyPlace(text)
  return isNameLike(name) ? name : ''
}

/**
 * Places read from the answer's own lines — the fallback for a model that named
 * shops without writing the block. A local question may be a place answer; any
 * other question is only read as one when its lines carry distances or ratings,
 * so a stock or weather answer never grows a 길찾기 button.
 */
export function extractPlacesFromLines(
  lines: readonly string[],
  opts: { local?: boolean } = {},
): NavPlace[] {
  const list = (lines ?? []).filter((line): line is string => typeof line === 'string')
  if (!list.length) return []
  if (!opts.local && list.filter((line) => PLACE_HINT.test(line)).length < 2) return []
  const found: NavPlace[] = []
  for (const line of list) {
    const name = placeNameFromLine(line)
    if (name) found.push({ name })
    if (found.length >= MAX_NAV_PLACES) break
  }
  return navPlaces(found)
}

/** The neighbourhood as a search suffix, when the destination lacks it. */
export function withRegion(dest: string, label?: string): string {
  const text = tidyPlace(dest, MAX_QUERY_CHARS)
  const region = tidyPlace(label, MAX_NAME_CHARS)
  if (!text || !region) return text
  const lower = text.toLowerCase()
  const tokens = region.split(/\s+/).filter((t) => t.length > 1)
  if (tokens.some((t) => lower.includes(t.toLowerCase()))) return text
  const merged = `${text} ${region}`
  return merged.length > MAX_QUERY_CHARS ? text : merged
}

/**
 * The Google Maps walking directions link for one place:
 * `https://www.google.com/maps/dir/?api=1&destination=…&travelmode=walking`,
 * with the wearer's coordinate as the start when there is one, and the
 * neighbourhood added to a destination that does not name it.
 */
export function directionsUrl(place: NavPlace, here?: NavHere | null): string {
  const dest = withRegion(place?.query?.trim() || place?.name || '', here?.label)
  if (!dest) return ''
  const params = [
    'api=1',
    `destination=${encodeURIComponent(dest)}`,
    'travelmode=walking',
  ]
  if (here && isCoordinate(here.lat, here.lon)) {
    params.push(`origin=${here.lat.toFixed(6)},${here.lon.toFixed(6)}`)
  }
  return `${MAPS_DIRECTIONS_URL}?${params.join('&')}`
}

/** The button's words: the shop and what the tap does. */
export function navButtonLabel(place: NavPlace): string {
  const name = tidyPlace(place?.name) || tidyPlace(place?.query, MAX_NAME_CHARS)
  return `🗺️ ${name} 길찾기`
}
