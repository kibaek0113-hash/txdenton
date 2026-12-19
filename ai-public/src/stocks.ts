// 📈 The idle dashboard, in words the wearer reads on the lens: a clock and the
// weather, then their stocks and the two exchange rates they live on.
//
// Everything here is pure: no network, no storage. The average purchase price a
// wearer types stays on this device — it is parsed here, used to work out their
// own return, and never leaves (only the symbols go to the relay, see
// dashboard.ts).

import { DEFAULT_CITY, weatherCodeLabel } from './weather'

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
  '005380.KS': '현대차',
  '028300.KQ': 'HLB',
  NVDA: '엔비디아',
  AAPL: '애플',
  TSLA: '테슬라',
  MSFT: '마이크로소프트',
  GOOGL: '구글',
  '^KS11': '코스피',
  '^KQ11': '코스닥',
  '^IXIC': '나스닥',
  '^GSPC': 'S&P500',
  '^DJI': '다우',
}

/** The list a fresh install shows, in the brief's order. */
export const DEFAULT_STOCK_SYMBOLS = ['005930.KS', '^GSPC', 'NVDA', '^KS11']

/**
 * The shapes the idle lens can take (1.1.1, `대쉬보드 모양` in settings):
 * two columns beside each other, a three-line strip at the top or the bottom,
 * or nothing at all.
 */
export type DashboardMode = 'cols2' | 'slimTop' | 'slimBottom' | 'off'

export const DASHBOARD_MODES: readonly DashboardMode[] = ['cols2', 'slimTop', 'slimBottom', 'off']

/** Public build: the ▶ cursor menu is the home screen; the stock dashboard is opt-in. */
export const DEFAULT_DASH_MODE: DashboardMode = 'off'

export const DASHBOARD_MODE_LABELS: Record<DashboardMode, string> = {
  cols2: '좌우 2칸 (시계·환율 | 종목)',
  slimTop: '슬림 3줄 (위)',
  slimBottom: '슬림 3줄 (아래)',
  off: '꺼짐 (빈 화면)',
}

export function isDashboardMode(value: unknown): value is DashboardMode {
  return typeof value === 'string' && (DASHBOARD_MODES as readonly string[]).includes(value)
}

/** The editable text those symbols become (labels are filled in by the parser). */
export const DEFAULT_STOCK_LINES = [
  '삼성전자(005930.KS)',
  'S&P500(^GSPC)',
  '엔비디아(NVDA)',
  '코스피(^KS11)',
].join('\n')

/** More than this and the dashboard would scroll past the stocks. */
export const MAX_STOCKS = 6

/** Where the free relay lives; the wearer may point the app at their own. */
export const DEFAULT_RELAY_URL = 'https://txdenton.vercel.app/api/relay'

/**
 * The city the dashboard's first line shows when the wearer pinned none (1.4.3).
 * Empty means "where I am now": the phone's GPS or the coordinate MacroDroid
 * pushed is the place, and only with no fix at all does it fall back to
 * `DEFAULT_CITY` (광주). See `loadDashboardWeather` in dashboard.ts.
 */
export const DEFAULT_DASH_CITY = ''

// ── 이름·코드 → 종목 심볼 (1.1.1) ───────────────────────────────────────────
// The wearer types `삼성전자`, `005930` or `NVDA` in the phone's row editor; the
// symbol is worked out here so nobody has to know `.KS` or parentheses. A bare
// six-digit code becomes KOSPI (`…KS`) and the relay retries KOSDAQ (`…KQ`) when
// Yahoo has no such KOSPI stock.
const ALIAS_ROWS: [string, string][] = [
  // 한국
  ['삼성전자', '005930.KS'],
  ['삼성', '005930.KS'],
  ['SK하이닉스', '000660.KS'],
  ['하이닉스', '000660.KS'],
  ['현대차', '005380.KS'],
  ['현대자동차', '005380.KS'],
  ['기아', '000270.KS'],
  ['기아차', '000270.KS'],
  ['카카오', '035720.KS'],
  ['네이버', '035420.KS'],
  ['NAVER', '035420.KS'],
  ['LG에너지솔루션', '373220.KS'],
  ['삼성바이오로직스', '207940.KS'],
  ['삼성바이오', '207940.KS'],
  ['셀트리온', '068270.KS'],
  ['POSCO홀딩스', '005490.KS'],
  ['포스코', '005490.KS'],
  ['삼성SDI', '006400.KS'],
  ['LG화학', '051910.KS'],
  ['현대모비스', '012330.KS'],
  ['HLB', '028300.KQ'],
  ['에이치엘비', '028300.KQ'],
  ['에코프로', '086520.KQ'],
  ['에코프로비엠', '247540.KQ'],
  ['알테오젠', '196170.KQ'],
  // 지수
  ['코스피', '^KS11'],
  ['KOSPI', '^KS11'],
  ['코스닥', '^KQ11'],
  ['KOSDAQ', '^KQ11'],
  ['나스닥', '^IXIC'],
  ['NASDAQ', '^IXIC'],
  ['S&P500', '^GSPC'],
  ['S&P', '^GSPC'],
  ['다우', '^DJI'],
  ['다우존스', '^DJI'],
  // 미국
  ['엔비디아', 'NVDA'],
  ['NVIDIA', 'NVDA'],
  ['테슬라', 'TSLA'],
  ['TESLA', 'TSLA'],
  ['애플', 'AAPL'],
  ['APPLE', 'AAPL'],
  ['마이크로소프트', 'MSFT'],
  ['MICROSOFT', 'MSFT'],
  ['구글', 'GOOGL'],
  ['알파벳', 'GOOGL'],
  ['GOOGLE', 'GOOGL'],
  ['아마존', 'AMZN'],
  ['AMAZON', 'AMZN'],
  ['메타', 'META'],
  ['페이스북', 'META'],
  ['META', 'META'],
  ['인텔', 'INTC'],
  ['INTEL', 'INTC'],
  ['브로드컴', 'AVGO'],
  ['팔란티어', 'PLTR'],
  ['TSMC', 'TSM'],
  ['넷플릭스', 'NFLX'],
]

/** `삼성전자` · `nvidia` · `S&P500` → symbol, keyed the way lookups arrive. */
export const SYMBOL_ALIASES: Record<string, string> = Object.fromEntries(
  ALIAS_ROWS.map(([name, symbol]) => [name.replace(/\s+/g, '').toUpperCase(), symbol]),
)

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
 * What the wearer typed, as a symbol the relay can ask Yahoo for:
 * `삼성전자` → `005930.KS`, `005930` → `005930.KS`, `nvda` → `NVDA`,
 * `^KS11` → `^KS11`. `''` when nothing sensible can be made of it.
 */
export function resolveSymbol(raw: string): string {
  const text = String(raw || '')
    .trim()
    .replace(/\s+/g, '')
  if (!text) return ''
  const upper = text.toUpperCase()
  const alias = SYMBOL_ALIASES[upper]
  if (alias) return alias
  // A bare six-digit KRX code: KOSPI first (the relay retries KOSDAQ).
  if (/^\d{6}$/.test(upper)) return `${upper}.KS`
  // Already a Yahoo symbol: 005930.KS, ^KS11, BRK-B, BTC-USD.
  if (/^[\^A-Z0-9][A-Z0-9.^=-]{0,14}$/.test(upper) && /[A-Z^]/.test(upper)) return upper
  return ''
}

/**
 * One line of the list:
 *   `삼성전자(005930.KS)@56000` · `005930.KS=56000` · `엔비디아(NVDA)@135.5` ·
 *   `코스피(^KS11)` — and, from 1.1.1, just `삼성전자@56000` · `NVDA` · `005930`.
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
      .replace(/[,\s원$]/g, '')
    const n = Number(priceText)
    if (Number.isFinite(n) && n > 0) avgPrice = n
    text = text.slice(0, cut).trim()
  }

  let label = ''
  let nameText = text
  const paren = /^(.+?)\s*[(（]([^)）]+)[)）]$/.exec(text)
  if (paren) {
    label = paren[1].trim()
    nameText = paren[2]
  }
  const symbol = resolveSymbol(nameText) || normalizeSymbol(nameText)
  if (!symbol) return null
  // The well-known Korean name, else exactly what the wearer wrote (`028300`,
  // `PLTR`) — never a symbol they did not type.
  const shown = label || KNOWN_LABELS[symbol] || nameText.toUpperCase()
  return { symbol, label: shown, avgPrice, ...(label ? { customLabel: true } : {}) }
}

/**
 * The whole editable list: one entry per line (a semicolon also separates).
 * Commas never split a line — `55,000` is a price, not two stocks.
 */
export function parseStocks(text: string | null | undefined): StockEntry[] {
  // No value at all is a fresh install (the default list); an empty string is a
  // wearer who deleted every row, and stays empty (1.1.1).
  const source = typeof text === 'string' ? text : DEFAULT_STOCK_LINES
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

/** The list back as the stored text, so the phone and the lens share one shape. */
export function serializeStocks(entries: readonly StockEntry[]): string {
  return entries
    .filter((e) => e.symbol)
    .slice(0, MAX_STOCKS)
    .map((e) => `${e.label}(${e.symbol})${e.avgPrice > 0 ? `@${e.avgPrice}` : ''}`)
    .join('\n')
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

/**
 * The same number in the two-column dashboard, where every character counts:
 * `175,900` · `$135.20` · `2,480.54`. The name beside it says what it is, and a
 * Korean stock's 원 is obvious on the lens.
 */
export function formatPriceCompact(
  price: number | null | undefined,
  currency: string | null | undefined,
  symbol = '',
): string {
  if (typeof price !== 'number' || !Number.isFinite(price)) return '—'
  if (isIndex(symbol)) return groupNumber(price, 2)
  const code = String(currency || '').toUpperCase()
  if (code === 'USD') return `$${groupNumber(price, 2)}`
  return groupNumber(price, price >= 1000 ? 0 : 2)
}

/** The day's move, as the lens says it: `+3.4%` / `-1.2%`. */
export function formatPercent(percent: number | null | undefined): string {
  if (typeof percent !== 'number' || !Number.isFinite(percent)) return ''
  const rounded = Math.round(percent * 10) / 10
  if (rounded === 0) return '0.0%'
  return `${rounded > 0 ? '+' : ''}${rounded.toFixed(1)}%`
}

/**
 * The day's move as one arrow and a number: `▲3.4%` / `▼5.9%` / `0.0%` (1.1.1).
 * The arrow replaces both the sign and the parentheses, so a line reads
 * `삼성전자 175,900 ▼5.9%` — 1.0's `(-5.9%)` was three characters of clutter.
 */
export function arrowPercent(percent: number | null | undefined): string {
  if (typeof percent !== 'number' || !Number.isFinite(percent)) return ''
  const rounded = Math.round(percent * 10) / 10
  if (rounded === 0) return '0.0%'
  return `${rounded > 0 ? '▲' : '▼'}${Math.abs(rounded).toFixed(1)}%`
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
  /** 1.4.6: 100 yen in 원, for a wearer who watches the yen. */
  jpy100Krw?: number | null
}

export interface DashWeather {
  place?: { name?: string } | null
  tempC?: number | null
  code?: number | null
}

/** Everything one dashboard refresh puts on the lens. */
export interface DashboardInput {
  entries: readonly StockEntry[]
  quotes: readonly QuoteLike[]
  fx: FxLike | null | undefined
  now: Date
  weather?: DashWeather | null
  city?: string
  /**
   * The four tabs on one line, the open one in brackets (1.2.1): the slim strip
   * has no status bar of its own, so its header line carries them instead.
   */
  tabs?: string
}

export interface ColumnGeometry extends DashboardGeometry {
  maxLines: number
}

/** `11:40` — the biggest thing on the left column, after the number itself. */
export function clockText(now: Date): string {
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
}

const WEEKDAY = ['일', '월', '화', '수', '목', '금', '토']

/** `12.13 (일)` — the date, in the order a Korean reads it. */
export function dateText(now: Date): string {
  return `${now.getMonth() + 1}.${now.getDate()} (${WEEKDAY[now.getDay()]})`
}

function trimTo(text: string, geo: DashboardGeometry | undefined): string {
  if (!geo || geo.measure(text) <= geo.maxWidth) return text
  let out = text
  while (out && geo.measure(`${out}…`) > geo.maxWidth) out = [...out].slice(0, -1).join('')
  return out ? `${out}…` : ''
}

/**
 * `다낭 맑음 30°` — the place, the sky and the temperature in one line. A long
 * place name loses the sky first, then gets an ellipsis.
 */
export function weatherLine(
  weather: DashWeather | null | undefined,
  city: string | undefined,
  geo?: DashboardGeometry,
): string {
  const place = (weather?.place?.name || String(city || '').trim() || '').trim()
  const temp =
    typeof weather?.tempC === 'number' && Number.isFinite(weather.tempC) ? Math.round(weather.tempC) : null
  const code = typeof weather?.code === 'number' && Number.isFinite(weather.code) ? weather.code : null
  if (!place && temp === null) return ''
  if (!place) return `${temp}°`
  if (temp === null) return trimTo(place, geo)
  const sky = code === null ? '' : weatherCodeLabel(code).short
  const full = sky ? `${place} ${sky} ${temp}°` : `${place} ${temp}°`
  if (!geo || geo.measure(full) <= geo.maxWidth) return full
  const plain = `${place} ${temp}°`
  if (geo.measure(plain) <= geo.maxWidth) return plain
  return trimTo(plain, geo)
}

/** The sky without its word: "다낭 맑음 28°" → "다낭 28°" (the slim header). */
function plainWeather(input: DashboardInput): string {
  const place = (input.weather?.place?.name || String(input.city || '').trim() || '').trim()
  const tempC = input.weather?.tempC
  const temp =
    typeof tempC === 'number' && Number.isFinite(tempC) ? `${Math.round(tempC)}°` : ''
  return [place, temp].filter(Boolean).join(' ')
}

/** `$ 1,325원` — dollars in the money the wearer actually spends. */
export function usdLine(fx: FxLike | null | undefined): string {
  const usd = fx && typeof fx.usdKrw === 'number' && Number.isFinite(fx.usdKrw) ? fx.usdKrw : null
  return usd ? `$ ${groupNumber(usd, 0)}원` : ''
}

/** `100동 5.09원` — 100 Vietnamese dong in 원. */
export function vndLine(fx: FxLike | null | undefined): string {
  const vnd =
    fx && typeof fx.vnd100Krw === 'number' && Number.isFinite(fx.vnd100Krw) ? fx.vnd100Krw : null
  return vnd ? `100동 ${groupNumber(vnd, 2)}원` : ''
}

/** `100엔 921원` — 100 yen in 원 (1.4.6, the left box's optional line). */
export function jpyLine(fx: FxLike | null | undefined): string {
  const jpy =
    fx && typeof fx.jpy100Krw === 'number' && Number.isFinite(fx.jpy100Krw) ? fx.jpy100Krw : null
  return jpy ? `100엔 ${groupNumber(jpy, 2)}원` : ''
}

/** `$1,325` — the dollar rate without a space, for the one-line slim header. */
export function usdTight(fx: FxLike | null | undefined): string {
  const usd = fx && typeof fx.usdKrw === 'number' && Number.isFinite(fx.usdKrw) ? fx.usdKrw : null
  return usd ? `$${groupNumber(usd, 0)}` : ''
}

/** `100동 5.09` — the dong rate without 원, for the one-line slim header. */
export function vndTight(fx: FxLike | null | undefined): string {
  const vnd =
    fx && typeof fx.vnd100Krw === 'number' && Number.isFinite(fx.vnd100Krw) ? fx.vnd100Krw : null
  return vnd ? `100동 ${groupNumber(vnd, 2)}` : ''
}

/** `달러 1,324.5원 · 100동 5.09원`, or the half that arrived (the phone's card). */
export function fxLine(fx: FxLike | null | undefined): string {
  const parts: string[] = []
  const usd = fx && typeof fx.usdKrw === 'number' && Number.isFinite(fx.usdKrw) ? fx.usdKrw : null
  const vnd = fx && typeof fx.vnd100Krw === 'number' && Number.isFinite(fx.vnd100Krw) ? fx.vnd100Krw : null
  if (usd) parts.push(`달러 ${groupNumber(usd, 1)}원`)
  if (vnd) parts.push(`100동 ${groupNumber(vnd, 2)}원`)
  return parts.join(' · ')
}

/**
 * One stock as the compact lens line, with the longest name that fits:
 * `삼성전자 175,900 ▼5.9% 내 +3.4%`, then without 내 수익, then a shorter name,
 * down to two characters. `maxLabel` caps the name where two stocks share a
 * line (the slim layout).
 */
export function stockCell(
  quote: QuoteLike | undefined,
  entry: StockEntry,
  geo: DashboardGeometry,
  maxLabel = 6,
): string {
  const chars = [...entry.label]
  const cap = Math.max(2, Math.min(maxLabel, chars.length))
  if (!quote || quote.ok === false || typeof quote.price !== 'number' || !Number.isFinite(quote.price)) {
    return trimTo(`${chars.slice(0, cap).join('')} —`, geo)
  }
  const price = formatPriceCompact(quote.price, quote.currency, entry.symbol)
  const move = arrowPercent(quote.changePercent)
  const base = move ? `${price} ${move}` : price
  const profit = isIndex(entry.symbol) ? null : profitPercent(quote.price, entry.avgPrice)
  const mine = profit === null ? '' : ` 내 ${formatPercent(profit)}`
  for (let n = cap; n >= 2; n--) {
    const name = chars.slice(0, n).join('')
    if (mine && geo.measure(`${name} ${base}${mine}`) <= geo.maxWidth) return `${name} ${base}${mine}`
    if (geo.measure(`${name} ${base}`) <= geo.maxWidth) return `${name} ${base}`
  }
  // A very narrow column: the number matters more than the name.
  return trimTo(`${chars.slice(0, 2).join('')} ${base}`, geo)
}

/** The right box: one clean line per stock, in the wearer's own order. */
export function buildStockColumn(input: DashboardInput, geo: ColumnGeometry): string {
  if (!input.entries.length) return '종목을 설정에서 넣어 주세요'
  const bySymbol = new Map(input.quotes.map((q) => [q.symbol, q]))
  const lines = input.entries.map((entry) => stockCell(bySymbol.get(entry.symbol), entry, geo))
  return lines.slice(0, geo.maxLines).join('\n')
}

/**
 * The line under the two columns: what this screen is, and the one gesture. The
 * gesture text is the caller's, because the wearer chooses what the temple does
 * (1.2.1): "톡: 말하기 · 두 번 톡: 접기" by default.
 */
export function buildDashboardStatus(gesture = '두 번 톡: 접기'): string {
  return `시세 · ${gesture}`
}

/**
 * The slim header: `[비서]  사진  뉴스  소리 · 11:40 · 다낭 맑음 30° · $1,325 ·
 * 100동 5.09`. The four tabs come first (1.2.1) so they are never the part that
 * drops; the rates are written tight here, because the whole line shares one row.
 */
export function slimHeader(input: DashboardInput, geo: DashboardGeometry): string {
  const place = weatherLine(input.weather, input.city)
  const tabs = String(input.tabs ?? '').trim()
  // 1.3.0: five tabs are 15 px wider than four. The strip is only three lines,
  // and the clock, both rates and the tab row are the reason it exists, so the
  // sky loses its word first ("다낭 맑음 28°" → "다낭 28°"), which is enough to
  // keep all five; without a sky to lose, the place itself goes next.
  const plain = plainWeather(input)
  const variants = [
    [tabs, clockText(input.now), place, usdTight(input.fx), vndTight(input.fx)],
    [tabs, clockText(input.now), plain, usdTight(input.fx), vndTight(input.fx)],
    [tabs, clockText(input.now), usdTight(input.fx), vndTight(input.fx)],
    [tabs, clockText(input.now), place],
    [tabs, clockText(input.now)],
    [clockText(input.now)],
  ]
  for (const parts of variants) {
    const line = parts.filter(Boolean).join(' · ')
    if (geo.measure(line) <= geo.maxWidth) return line
    // Six tabs (public build) leave a few pixels too little for the spaced dots:
    // the same parts with compact dots still fit the three-line strip.
    const tight = parts.filter(Boolean).join('·')
    if (geo.measure(tight) <= geo.maxWidth && parts.length >= 4) return tight
  }
  return trimTo(clockText(input.now), geo)
}

/** Two stocks on one row, with names short enough for the pair to fit. */
function pairRow(a: StockEntry, b: StockEntry | undefined, quotes: Map<string, QuoteLike>, geo: DashboardGeometry): string {
  for (let label = 6; label >= 2; label--) {
    const cells = [a, b]
      .filter((e): e is StockEntry => !!e)
      .map((entry) => stockCell(quotes.get(entry.symbol), entry, geo, label))
    const line = cells.join(' · ')
    if (geo.measure(line) <= geo.maxWidth) return line
  }
  return stockCell(quotes.get(a.symbol), a, geo, 2)
}

/**
 * The slim three-line HUD: the header, then two stocks per line (four stocks).
 * Everything below the box stays empty — that is the point of this shape.
 */
export function buildSlimDashboard(input: DashboardInput, geo: ColumnGeometry): string {
  const lines = [slimHeader(input, geo)]
  if (!input.entries.length) {
    lines.push('종목을 설정에서 넣어 주세요')
    return lines.join('\n')
  }
  const quotes = new Map(input.quotes.map((q) => [q.symbol, q]))
  for (let i = 0; i < input.entries.length && lines.length < geo.maxLines; i += 2) {
    lines.push(pairRow(input.entries[i], input.entries[i + 1], quotes, geo))
  }
  return lines.join('\n')
}

/** The city the header shows, and what goes to the geocoder. */
export function dashboardCity(text: string | null | undefined): { label: string; query: string } {
  const name = String(text || '').trim()
  // Nothing pinned: the header is the place the weather came back for, so the
  // last-resort city is all this can name (1.4.3).
  if (!name) return { ...DEFAULT_CITY }
  return { label: name, query: name }
}
