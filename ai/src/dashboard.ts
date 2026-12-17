// 📈 Talking to the relay about prices, and to Open-Meteo about the sky.
//
// The relay does the Yahoo and exchangerate-api work once for everyone and keeps
// the answer for a minute (see api/relay.js `?action=quote`). Here the app keeps
// the last good answer and asks again when it is a minute old, so a wearer
// looking at the lens never waits on a request.

import { DEFAULT_RELAY_URL, stockSymbols, type StockEntry } from './stocks'
import { DEFAULT_CITY, knownCity, lookupWeather, shortPlaceName, type WeatherNow, type WeatherQuery } from './weather'

export { DEFAULT_RELAY_URL }

/** One quote, exactly as the relay returns it (and labels it in Korean). */
export interface Quote {
  symbol: string
  label: string
  name?: string | null
  currency: string | null
  price: number | null
  change?: number | null
  changePercent: number | null
  marketTime?: string | null
  ok: boolean
  error?: string
}

export interface Fx {
  usdKrw: number | null
  vnd100Krw: number | null
  vndKrw?: number | null
  /** 1.4.6: 100 yen in 원. Absent on a relay older than 1.4.6, and on a day the
   * FX source has no yen — the left box then simply has no yen line. */
  jpy100Krw?: number | null
}

export interface QuoteSnapshot {
  quotes: Quote[]
  fx: Fx | null
  /** When the relay fetched these numbers (not when this app asked). */
  updatedAt: string
  partial?: boolean
}

/** The relay caches for 60 s, so a fresh answer is never older than that. */
export const QUOTE_TTL_MS = 60_000
/** Two and a half minutes: often enough to matter, rarely enough to be quiet. */
export const DASHBOARD_REFRESH_MS = 150_000
export const QUOTE_TIMEOUT_MS = 12_000

/** The request the relay answers with `{ ok, quotes, fx, updatedAt }`. */
export function quoteUrl(relayUrl: string, symbols: readonly string[]): string {
  const base = String(relayUrl || '').trim()
  if (!base || !symbols.length) return ''
  try {
    const url = new URL(base)
    url.searchParams.set('action', 'quote')
    url.searchParams.set('symbols', symbols.join(','))
    return url.toString()
  } catch {
    return ''
  }
}

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

/**
 * The relay's answer, made safe to draw: an older relay, an error body or one
 * broken quote must not put "undefined" on the lens.
 */
export function parseQuoteResponse(json: unknown): QuoteSnapshot | null {
  if (!json || typeof json !== 'object' || Array.isArray(json)) return null
  const body = json as Record<string, unknown>
  if (body.ok !== true || !Array.isArray(body.quotes)) return null
  const quotes: Quote[] = []
  for (const raw of body.quotes) {
    if (!raw || typeof raw !== 'object') continue
    const q = raw as Record<string, unknown>
    const symbol = text(q.symbol)
    if (!symbol) continue
    const ok = q.ok !== false
    quotes.push({
      symbol,
      label: text(q.label) || symbol,
      name: text(q.name) || null,
      currency: text(q.currency) || null,
      price: ok ? num(q.price) : null,
      change: num(q.change),
      changePercent: num(q.changePercent),
      marketTime: text(q.marketTime) || null,
      ok,
      ...(text(q.error) ? { error: text(q.error) } : {}),
    })
  }
  if (!quotes.length) return null
  const fxRaw = body.fx && typeof body.fx === 'object' ? (body.fx as Record<string, unknown>) : null
  const usdKrw = fxRaw ? num(fxRaw.usdKrw) : null
  const vnd100Krw = fxRaw ? num(fxRaw.vnd100Krw) : null
  const jpy100Krw = fxRaw ? num(fxRaw.jpy100Krw) : null
  const fx: Fx | null =
    usdKrw !== null || vnd100Krw !== null || jpy100Krw !== null
      ? { usdKrw, vnd100Krw, jpy100Krw, vndKrw: fxRaw ? num(fxRaw.vndKrw) : null }
      : null
  return {
    quotes,
    fx,
    updatedAt: text(body.updatedAt) || new Date().toISOString(),
    ...(body.partial === true ? { partial: true } : {}),
  }
}

function timeoutSignal(ms: number): AbortSignal | undefined {
  try {
    if (typeof AbortController !== 'function') return undefined
    const controller = new AbortController()
    setTimeout(() => controller.abort(), ms)
    return controller.signal
  } catch {
    return undefined
  }
}

/** One request to the relay. Throws only on a network or HTTP failure. */
export async function fetchQuotes(
  relayUrl: string,
  symbols: readonly string[],
  fetchImpl: typeof fetch = fetch,
): Promise<QuoteSnapshot> {
  const url = quoteUrl(relayUrl, symbols)
  if (!url) throw new Error('중계 서버 주소가 없어요.')
  const res = await fetchImpl(url, {
    headers: { Accept: 'application/json' },
    signal: timeoutSignal(QUOTE_TIMEOUT_MS),
  })
  if (!res.ok) throw new Error(`시세 서버 ${res.status}`)
  const snapshot = parseQuoteResponse(await res.json())
  if (!snapshot) throw new Error('시세 응답을 읽지 못했어요.')
  return snapshot
}

export interface QuoteBoardOptions {
  /** The relay address, or a getter so a change in settings is picked up. */
  relayUrl: string | (() => string)
  /** The wearer's list, read at each refresh (it can change in settings). */
  entries: () => readonly StockEntry[]
  ttlMs?: number
  fetchImpl?: typeof fetch
  now?: () => number
  /** Called with every fresh answer, for the phone's stock card. */
  onSnapshot?: (snapshot: QuoteSnapshot) => void
}

/**
 * Keeps one snapshot of the wearer's list, refreshed when it is stale. Two
 * callers asking at once share one request (a foreground return can coincide
 * with the timer).
 */
export class QuoteBoard {
  private snapshot: QuoteSnapshot | null = null
  private fetchedAt = 0
  private loading: Promise<QuoteSnapshot | null> | null = null
  private lastError = ''
  private readonly now: () => number

  constructor(private readonly opts: QuoteBoardOptions) {
    this.now = opts.now ?? Date.now
  }

  get current(): QuoteSnapshot | null {
    return this.snapshot
  }

  get error(): string {
    return this.lastError
  }

  get ageMs(): number {
    return this.snapshot ? this.now() - this.fetchedAt : Number.POSITIVE_INFINITY
  }

  isStale(now: number = this.now()): boolean {
    return !this.snapshot || now - this.fetchedAt >= (this.opts.ttlMs ?? QUOTE_TTL_MS)
  }

  private relayUrl(): string {
    const relay = this.opts.relayUrl
    return (typeof relay === 'function' ? relay() : relay) || ''
  }

  /** The relay address or the list changed: the old prices are not this list's. */
  reset(): void {
    this.snapshot = null
    this.fetchedAt = 0
    this.lastError = ''
  }

  async refresh(force = false): Promise<QuoteSnapshot | null> {
    if (this.loading) return this.loading
    if (!force && !this.isStale()) return this.snapshot
    const symbols = stockSymbols(this.opts.entries())
    if (!symbols.length) return null
    this.loading = (async () => {
      try {
        const snapshot = await fetchQuotes(this.relayUrl(), symbols, this.opts.fetchImpl ?? fetch)
        this.snapshot = snapshot
        this.fetchedAt = this.now()
        this.lastError = ''
        this.opts.onSnapshot?.(snapshot)
        return snapshot
      } catch (err) {
        this.lastError = err instanceof Error ? err.message : '시세를 받지 못했어요.'
        return null
      } finally {
        this.loading = null
      }
    })()
    return this.loading
  }
}

/**
 * The weather for the dashboard's first line, through the free Open-Meteo
 * lookup the answers already use (cached there for ten minutes, so a wearer's
 * ten-minute-old sky is reused instead of asked again).
 *
 * 1.4.3: a city the wearer pinned wins; with none pinned ("자동"), the sky is the
 * weather at the coordinates the phone or MacroDroid reported, labelled with the
 * neighbourhood the map gave. Only with no fix at all does it come from
 * `DEFAULT_CITY`.
 */
export async function loadDashboardWeather(
  city: string,
  fetchImpl: typeof fetch = fetch,
  here?: { lat: number; lon: number; label?: string } | null,
): Promise<WeatherNow | null> {
  const text = String(city || '').trim()
  const pinned = text ? knownCity(text) ?? { label: text, query: text } : null
  const coords =
    here && Number.isFinite(here.lat) && Number.isFinite(here.lon) ? { lat: here.lat, lon: here.lon } : null
  const query: WeatherQuery = pinned
    ? { ...pinned, day: 'today' }
    : coords
      ? {
          label: shortPlaceName(here?.label) || '현재 위치',
          query: '',
          day: 'today',
          coords,
        }
      : { ...DEFAULT_CITY, day: 'today' }
  try {
    return await lookupWeather(query, fetchImpl)
  } catch {
    return null
  }
}

// ── 🌫️ 미세먼지 (1.4.6) ─────────────────────────────────────────────────────

/** Open-Meteo's air-quality endpoint: free, no key, CORS open, like the forecast. */
export const AIR_QUALITY_URL = 'https://air-quality-api.open-meteo.com/v1/air-quality'
export const DUST_TIMEOUT_MS = 8000

export interface DustNow {
  pm10: number | null
  pm25: number | null
}

/** The two numbers the left box turns into 미세좋음/보통/나쁨, made safe to draw. */
export function parseAirQuality(json: unknown): DustNow | null {
  if (!json || typeof json !== 'object') return null
  const current = (json as Record<string, unknown>).current
  if (!current || typeof current !== 'object') return null
  const row = current as Record<string, unknown>
  const pm10 = num(row.pm10)
  const pm25 = num(row.pm2_5)
  return pm10 === null && pm25 === null ? null : { pm10, pm25 }
}

/**
 * The dust at the same coordinates the sky came from. A failure is a missing
 * line on the lens, never an error the wearer has to read: the temperature still
 * says what to wear.
 */
export async function loadDust(
  lat: number,
  lon: number,
  fetchImpl: typeof fetch = fetch,
): Promise<DustNow | null> {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null
  try {
    const url = new URL(AIR_QUALITY_URL)
    url.searchParams.set('latitude', String(lat))
    url.searchParams.set('longitude', String(lon))
    url.searchParams.set('current', 'pm10,pm2_5')
    url.searchParams.set('timezone', 'auto')
    const res = await fetchImpl(url.toString(), {
      headers: { Accept: 'application/json' },
      signal: timeoutSignal(DUST_TIMEOUT_MS),
    })
    if (!res.ok) return null
    return parseAirQuality(await res.json())
  } catch {
    return null
  }
}
