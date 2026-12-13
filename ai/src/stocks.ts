// 📈 The idle dashboard, in words the wearer reads on the lens: a clock and the
// weather, then their stocks and the two exchange rates they live on.
//
// Everything here is pure: no network, no storage. The average purchase price a
// wearer types stays on this device — it is parsed here, used to work out their
// own return, and never leaves (only the symbols go to the relay, see
// dashboard.ts).

import { weatherCodeLabel } from './weather'

/** One line of the wearer's own stock list. */
export interface StockEntry {
  /** Yahoo symbol, e.g. `005930.KS`, `NVDA`, `^KS11`. */
  symbol: string
  /** The name shown on the lens: the wearer's own, else the well-known one. */
  label: string
  /** Average purchase price, in the stock's own currency; 0 = not set. */
  avgPrice: number
  /** True when the label was typed by the wearer rather than looked up. */
  customLabel?: boolean
}

/** Names the lens shows for the symbols people actually ask for. */
export const KNOWN_LABELS: Record<string, string> = {
  '005930.KS': '삼성전자',
  '000660.KS': 'SK하이닉스',
  '028300.KQ': 'HLB',
  NVDA: '엔비디아',
  AAPL: '애플',
  TSLA: '테슬라',
  MSFT: '마이크로소프트',
  GOOGL: '구글',
  '^KS11': '코스피',
  '^KQ11': '코스닥',
}

/** The list a fresh install shows, in the brief's order. */
export const DEFAULT_STOCK_SYMBOLS = ['005930.KS', '028300.KQ', 'NVDA', '^KS11']

/** The editable text those symbols become (labels are filled in by the parser). */
export const DEFAULT_STOCK_LINES = [
  '삼성전자(005930.KS)',
  'HLB(028300.KQ)',
  '엔비디아(NVDA)',
  '코스피(^KS11)',
].join('\n')

/** More than this and the dashboard would scroll past the stocks. */
export const MAX_STOCKS = 6

/** Where the free relay lives; the wearer may point the app at their own. */
export const DEFAULT_RELAY_URL = 'https://txdenton.vercel.app/api/relay'

/** The city the dashboard's first line shows until the wearer picks another. */
export const DEFAULT_DASH_CITY = '다낭'

/** An index is quoted in points: no 원, no 달러, no purchase price. */
export function isIndex(symbol: string): boolean {
  return symbol.startsWith('^')
}

export function normalizeSymbol(raw: string): string {
  const s = String(raw || '')
    .trim()
    .replace(/\s+/g, '')
    .toUpperCase()
  return /^[A-Z0-9.^=-]{1,15}$/.test(s) ? s : ''
}

/**
 * One line of the list:
 *   `삼성전자(005930.KS)@56000` · `005930.KS=56000` · `엔비디아(NVDA)@135.5` ·
 *   `코스피(^KS11)`
 * The average price is optional and is the wearer's own — it is compared with
 * the quote in that stock's currency (원 for Korean stocks, dollars for US ones).
 */
export function parseStockLine(line: string): StockEntry | null {
  let text = String(line || '')
    .replace(/^[\s·•*\-–—]+/, '')
    .replace(/[\s·•*]+$/, '')
    .trim()
  if (!text) return null

  let avgPrice = 0
  const cut = Math.max(text.lastIndexOf('@'), text.lastIndexOf('='))
  if (cut > 0) {
    const priceText = text
      .slice(cut + 1)
      .replace(/[,\s원]/g, '')
    const n = Number(priceText)
    if (Number.isFinite(n) && n > 0) avgPrice = n
    text = text.slice(0, cut).trim()
  }

  let label = ''
  let symbolText = text
  const paren = /^(.+?)\s*[(（]([^)）]+)[)）]$/.exec(text)
  if (paren) {
    label = paren[1].trim()
    symbolText = paren[2]
  }
  const symbol = normalizeSymbol(symbolText)
  if (!symbol) return null
  const shown = label || KNOWN_LABELS[symbol] || symbol
  return { symbol, label: shown, avgPrice, ...(label ? { customLabel: true } : {}) }
}

/**
 * The whole editable list: one entry per line (a semicolon also separates).
 * Commas never split a line — `55,000` is a price, not two stocks.
 */
export function parseStocks(text: string | null | undefined): StockEntry[] {
  const raw = typeof text === 'string' ? text : ''
  const source = raw.trim() ? raw : DEFAULT_STOCK_LINES
  const out: StockEntry[] = []
  const seen = new Set<string>()
  for (const chunk of source.split(/[\n;]+/)) {
    const entry = parseStockLine(chunk)
    if (!entry || seen.has(entry.symbol)) continue
    seen.add(entry.symbol)
    out.push(entry)
    if (out.length >= MAX_STOCKS) break
  }
  return out
}

/** Just the symbols, which is all the relay is allowed to see. */
export function stockSymbols(entries: readonly StockEntry[]): string[] {
  return entries.map((e) => e.symbol)
}

/** 1,234,567.8 → "1,234,567.8" (no locale surprises on an Android WebView). */
export function groupNumber(value: number, digits: number): string {
  if (!Number.isFinite(value)) return '—'
  const fixed = Math.abs(value).toFixed(digits)
  const [whole, frac] = fixed.split('.')
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  const sign = value < 0 ? '-' : ''
  return frac ? `${sign}${grouped}.${frac}` : `${sign}${grouped}`
}

/**
 * A quote in the currency it is actually traded in: `55,200원`, `$135.20`, or
 * `2,480.54` points for an index.
 */
export function formatPrice(
  price: number | null | undefined,
  currency: string | null | undefined,
  symbol = '',
): string {
  if (typeof price !== 'number' || !Number.isFinite(price)) return '—'
  if (isIndex(symbol)) return groupNumber(price, 2)
  const code = String(currency || '').toUpperCase()
  if (code === 'USD') return `$${groupNumber(price, 2)}`
  if (code === 'KRW') return `${groupNumber(price, 0)}원`
  // A currency the lens has no symbol for: the number alone, without lying.
  return groupNumber(price, price >= 1000 ? 0 : 2)
}

/** The day's move, as the lens says it: `+3.4%` / `-1.2%`. */
export function formatPercent(percent: number | null | undefined): string {
  if (typeof percent !== 'number' || !Number.isFinite(percent)) return ''
  const rounded = Math.round(percent * 10) / 10
  if (rounded === 0) return '0.0%'
  return `${rounded > 0 ? '+' : ''}${rounded.toFixed(1)}%`
}

/** The wearer's own return against the average price they typed, in percent. */
export function profitPercent(
  price: number | null | undefined,
  avgPrice: number | null | undefined,
): number | null {
  if (typeof price !== 'number' || !Number.isFinite(price)) return null
  if (typeof avgPrice !== 'number' || !Number.isFinite(avgPrice) || avgPrice <= 0) return null
  return ((price - avgPrice) / avgPrice) * 100
}

export interface DashboardGeometry {
  maxWidth: number
  measure: (text: string) => number
}

/** The quote fields the dashboard reads (a subset of what the relay returns). */
export interface QuoteLike {
  symbol: string
  label?: string
  currency?: string | null
  price?: number | null
  changePercent?: number | null
  ok?: boolean
}

export interface FxLike {
  usdKrw?: number | null
  vnd100Krw?: number | null
}

/**
 * One stock as the lens line, with the closest form that fits the lens width:
 * `삼성전자 55,200원 (-1.2%) | 내 +3.4%`, then without 내 수익, then price only.
 */
export function stockLine(
  quote: QuoteLike | undefined,
  entry: StockEntry,
  geo: DashboardGeometry,
): string {
  if (!quote || quote.ok === false || typeof quote.price !== 'number' || !Number.isFinite(quote.price)) {
    return `${entry.label} —`
  }
  const price = formatPrice(quote.price, quote.currency, entry.symbol)
  const day = formatPercent(quote.changePercent)
  const head = `${entry.label} ${price}`
  const withDay = day ? `${head} (${day})` : head
  const profit = isIndex(entry.symbol) ? null : profitPercent(quote.price, entry.avgPrice)
  const profitText = profit === null ? '' : ` | 내 ${formatPercent(profit)}`
  const candidates = profitText ? [`${withDay}${profitText}`, withDay, head] : [withDay, head]
  for (const candidate of candidates) {
    if (geo.measure(candidate) <= geo.maxWidth) return candidate
  }
  // A very long label: keep the number, shorten the name to fit.
  const short = [...entry.label].slice(0, 5).join('')
  return `${short} ${price}`
}

/** `달러 1,324.5원 · 100동 5.09원`, or the half that arrived. */
export function fxLine(fx: FxLike | null | undefined): string {
  const parts: string[] = []
  const usd = fx && typeof fx.usdKrw === 'number' && Number.isFinite(fx.usdKrw) ? fx.usdKrw : null
  const vnd = fx && typeof fx.vnd100Krw === 'number' && Number.isFinite(fx.vnd100Krw) ? fx.vnd100Krw : null
  if (usd) parts.push(`달러 ${groupNumber(usd, 1)}원`)
  if (vnd) parts.push(`100동 ${groupNumber(vnd, 2)}원`)
  return parts.join(' · ')
}

export interface DashWeather {
  place?: { name?: string } | null
  tempC?: number | null
  code?: number | null
}

/** `11:20 · 다낭 맑음 28도` — one short line, the first thing on the lens. */
export function buildDashHeader(
  now: Date,
  weather: DashWeather | null | undefined,
  fallbackCity = '다낭',
): string {
  const clock = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
  const place = (weather?.place?.name || fallbackCity || '').trim()
  const temp = typeof weather?.tempC === 'number' && Number.isFinite(weather.tempC) ? Math.round(weather.tempC) : null
  const code = typeof weather?.code === 'number' && Number.isFinite(weather.code) ? weather.code : null
  if (!place) return clock
  if (temp === null) return `${clock} · ${place}`
  const sky = code === null ? '' : `${weatherCodeLabel(code).short} `
  return `${clock} · ${place} ${sky}${temp}도`
}

/**
 * The whole idle lens body: the header line, one line per stock, the exchange
 * rate, and (for a wearer with an answer put away) the gesture that brings it
 * back. Six lines for the default list — well inside the nine the lens shows.
 */
export function buildDashboardText(
  entries: readonly StockEntry[],
  quotes: readonly QuoteLike[],
  fx: FxLike | null | undefined,
  geo: DashboardGeometry,
  opts: { hasLastAnswer?: boolean; now?: Date; weather?: DashWeather | null; city?: string } = {},
): string {
  const now = opts.now ?? new Date()
  const bySymbol = new Map(quotes.map((q) => [q.symbol, q]))
  const lines: string[] = [buildDashHeader(now, opts.weather, opts.city ?? '다낭')]
  if (!entries.length) lines.push('종목을 설정에서 넣어 주세요')
  for (const entry of entries) lines.push(stockLine(bySymbol.get(entry.symbol), entry, geo))
  const rates = fxLine(fx)
  if (rates) lines.push(rates)
  if (opts.hasLastAnswer) lines.push('두 번 톡: 방금 답 보기')
  return lines.join('\n')
}

/** The status bar above the dashboard: what this screen is, and what a tap does. */
export function buildDashboardStatus(opts: { hasLastAnswer?: boolean } = {}): string {
  return opts.hasLastAnswer ? '시세 · 두 번 톡: 지난 답' : '시세 · 한 번 톡: 질문'
}

/** The city the header shows, and what goes to the geocoder. */
export function dashboardCity(text: string | null | undefined): { label: string; query: string } {
  const name = String(text || '').trim()
  if (!name) return { label: '다낭', query: 'Da Nang' }
  return { label: name, query: name }
}
