// 📈 The wearer's own stocks, quoted, for the *answer* rather than the idle lens
// (1.2.3).
//
// The dashboard already keeps a snapshot of the list in settings (the same
// `[중계 서버] action=quote` call, cached there for a minute), so a question like
// "내 종목 시세 어때" or "삼성전자 주가" needs no search engine at all: the numbers
// are free and already one request away. In Vietnam that matters — Gemini's
// search is blocked and Groq's web search sometimes fails, and the model used to
// answer "실시간 주식 시세는 확인이 어려워요" about stocks the wearer had typed in
// themselves.
//
// Two things are made here, both from the same snapshot:
//   · `quoteBlock` — the `[LIVE]` block the model reads, with the exact numbers;
//   · `buildStockAnswer` — the same numbers as a finished answer, made with no
//     model at all, for when every LLM is out of quota or blocked.
//
// Nothing here decides *whether* to answer: ask.ts asks for a `StockLive` and
// uses it. This file is pure apart from `readStockLive`, which owns the one
// network call and is injected with its fetch.

import { fetchQuotes, type QuoteSnapshot } from './dashboard'
import {
  arrowPercent,
  formatPercent,
  formatPrice,
  isIndex,
  KNOWN_LABELS,
  profitPercent,
  SYMBOL_ALIASES,
  type QuoteLike,
  type StockEntry,
} from './stocks'

/** A snapshot this old is reused; older than this asks the relay again. */
export const STOCK_LIVE_MAX_AGE_MS = 90_000

/** The answer the assistant gives, without knowing where it came from. */
export interface StockAnswer {
  headline: string
  lines: string[]
  detail: string
}

/**
 * What the dashboard already holds, handed to `askQuestion` so one question
 * never fetches the same prices twice. `refresh` is the dashboard's own board.
 */
export interface StockCache {
  /** The last good snapshot (`QuoteBoard.current`), or null. */
  snapshot?: QuoteSnapshot | null
  /** Fetches a fresh snapshot (`QuoteBoard.refresh(true)`). */
  refresh?: () => Promise<QuoteSnapshot | null>
}

/** The wearer's list, quoted, ready to be put into an answer. */
export interface StockLive {
  /** The entries this answer is about (the named ones, else the whole list). */
  entries: StockEntry[]
  /** Their quotes, in the same order; a failed quote is absent. */
  quotes: QuoteLike[]
  /** The symbols the question named, in the order they appear. */
  asked: string[]
  /** Stocks the question named that are not in the wearer's list. */
  missing: string[]
  /** When the relay fetched these numbers (ISO). */
  updatedAt: string
  /** The numbers are older than `STOCK_LIVE_MAX_AGE_MS`. */
  stale: boolean
  /** Every stock the question named is in the list and has a price here. */
  covered: boolean
  /** The same answer with no model at all. */
  answer: StockAnswer
  /** The `[LIVE]` block the model reads. */
  block: string
}

// ── Reading the question ────────────────────────────────────────────────────

/**
 * The aliases longest first, so `삼성전자` claims its letters before `삼성` can,
 * and `삼성SDI` before `삼성`. `SK하이닉스` before `하이닉스` for the same reason.
 *
 * Beside the names people say, the bare codes are matched too — `NVDA`, `TSLA`,
 * `005930` — because a wearer who typed a code in their dashboard asks with it.
 */
const MATCH_TOKENS: [string, string][] = (() => {
  const rows: [string, string][] = Object.entries(SYMBOL_ALIASES)
  for (const [symbol, name] of Object.entries(KNOWN_LABELS)) {
    rows.push([symbol.toUpperCase(), symbol])
    const digits = /^(\d{6})\.(KS|KQ)$/.exec(symbol)
    if (digits) rows.push([digits[1], symbol])
    if (name) rows.push([name.replace(/\s+/g, '').toUpperCase(), symbol])
  }
  // Longest first; a duplicate token keeps the first (identical) symbol.
  const seen = new Set<string>()
  return rows
    .filter(([token]) => token.length >= 2 && /[A-Z0-9^가-힣]/.test(token))
    .sort((a, b) => b[0].length - a[0].length)
    .filter(([token]) => (seen.has(token) ? false : (seen.add(token), true)))
})()

function flatten(text: string): string {
  return String(text || '')
    .replace(/\s+/g, '')
    .toUpperCase()
}

/**
 * The stocks a sentence names, by the names people actually use: `삼성전자`,
 * `삼성`, `005930`, `NVDA`, `엔비디아`, `코스피`. Each span of the sentence is
 * claimed once, so `삼성SDI` is one stock and not `삼성SDI` + `삼성`.
 */
export function stockSymbolsInText(text: string): string[] {
  const flat = flatten(text)
  if (!flat) return []
  const used = new Array<boolean>(flat.length).fill(false)
  const hits: { symbol: string; at: number }[] = []
  for (const [key, symbol] of MATCH_TOKENS) {
    let at = flat.indexOf(key)
    while (at >= 0) {
      let free = true
      for (let i = at; i < at + key.length; i++) {
        if (used[i]) {
          free = false
          break
        }
      }
      if (free) {
        for (let i = at; i < at + key.length; i++) used[i] = true
        hits.push({ symbol, at })
      }
      at = flat.indexOf(key, at + 1)
    }
  }
  // In the order the question said them, which is the order the answer keeps.
  hits.sort((a, b) => a.at - b.at)
  return [...new Set(hits.map((h) => h.symbol))]
}

/**
 * True when the question is about the wearer's stocks: it names one of them
 * (`삼성전자`, `005930`, `NVDA`) or talks about the list itself ("내 종목",
 * "내 주식"). A general stock question ("테슬라 어때") is not this.
 */
export function namesStock(question: string, entries: readonly StockEntry[]): boolean {
  const named = stockSymbolsInText(question)
  if (named.some((symbol) => entries.some((entry) => entry.symbol === symbol))) return true
  const flat = flatten(question)
  for (const entry of entries) {
    const label = flatten(entry.label)
    if (label.length >= 2 && flat.includes(label)) return true
  }
  return /(내|내가|제|나의|내꺼)[\s\S]{0,12}(종목|주식|포트폴리오)|(종목|주식)[\s\S]{0,10}(넣어|저장|설정|골라)/.test(
    question,
  )
}

/** The entries a question is about: the named ones, else the whole list. */
function pickEntries(question: string, entries: readonly StockEntry[]): { picked: StockEntry[]; asked: string[] } {
  const names = new Set(stockSymbolsInText(question))
  for (const entry of entries) {
    if (flatten(question).includes(flatten(entry.label))) names.add(entry.symbol)
  }
  const asked = entries.filter((e) => names.has(e.symbol)).map((e) => e.symbol)
  const picked = asked.length ? entries.filter((e) => names.has(e.symbol)) : [...entries]
  return { picked, asked }
}

// ── Saying the numbers ──────────────────────────────────────────────────────

/**
 * `12.14 23:41` on the wearer's own clock (1.4.3). It used to be Vietnam's UTC+7
 * for the trip; a quote is stamped in the same time zone the ear is in, so the
 * minute the price was taken matches the clock on the lens beside it.
 */
export function timeLabel(iso: string): string {
  const d = new Date(String(iso || ''))
  if (!Number.isFinite(d.getTime())) return ''
  const mm = d.getMonth() + 1
  const dd = d.getDate()
  const hh = String(d.getHours()).padStart(2, '0')
  const mi = String(d.getMinutes()).padStart(2, '0')
  return `${mm}.${dd} ${hh}:${mi}`
}

const BATCHIM = (code: number): boolean => (code - 0xac00) % 28 !== 0

/** `삼성전자` → `삼성전자는`, `코스피` → `코스피는`, `NVDA` → `NVDA는`. */
export function withTopic(word: string): string {
  const chars = [...String(word || '').trim()]
  const last = chars[chars.length - 1]
  if (!last) return word
  const code = last.charCodeAt(0)
  const topic = code >= 0xac00 && code <= 0xd7a3 && BATCHIM(code) ? '은' : '는'
  return `${chars.join('')}${topic}`
}

function price(value: number | null | undefined, quote: QuoteLike | undefined, symbol: string): string {
  return formatPrice(value, quote?.currency, symbol)
}

function abs(percent: number): string {
  const rounded = Math.abs(Math.round(percent * 10) / 10)
  return rounded.toFixed(1)
}

/** The day's move as a person says it: `어제보다 5.9% 내렸어요`. */
export function moveSentence(changePercent: number | null | undefined): string {
  if (typeof changePercent !== 'number' || !Number.isFinite(changePercent)) return '오늘 움직임은 아직 안 나왔어요'
  if (Math.round(changePercent * 10) / 10 === 0) return '어제와 거의 같아요'
  return `어제보다 ${abs(changePercent)}% ${changePercent > 0 ? '올랐어요' : '내렸어요'}`
}

/**
 * The numbers as an answer, with no model in between: one line per stock, the
 * wearer's own return against the average price they typed, and the whole thing
 * as spoken sentences. Used when every LLM is rate-limited or blocked — the
 * wearer with stocks configured never gets "확인할 수 없어요" from here.
 */
export function buildStockAnswer(
  entries: readonly StockEntry[],
  quotes: readonly QuoteLike[],
  opts: { updatedAt?: string; stale?: boolean } = {},
): StockAnswer {
  if (!entries.length) return { headline: '', lines: [], detail: '' }
  const bySymbol = new Map(quotes.map((q) => [q.symbol, q]))
  const lines: string[] = []
  const spoken: string[] = []
  let firstPriced: { entry: StockEntry; quote: QuoteLike } | null = null

  for (const entry of entries) {
    const quote = bySymbol.get(entry.symbol)
    const has = !!quote && quote.ok !== false && typeof quote.price === 'number' && Number.isFinite(quote.price)
    if (!has) {
      lines.push(`${entry.label} 시세를 못 받았어요`)
      spoken.push(`${withTopic(entry.label)} 지금 시세를 못 받았어요.`)
      continue
    }
    const shown = price(quote!.price, quote, entry.symbol)
    const move = arrowPercent(quote!.changePercent)
    const profit = isIndex(entry.symbol) ? null : profitPercent(quote!.price, entry.avgPrice)
    const mine = profit === null ? '' : ` 내 ${formatPercent(profit)}`
    lines.push(`${entry.label} ${shown}${move ? ` ${move}` : ''}${mine}`)
    if (!firstPriced) firstPriced = { entry, quote: quote! }

    const unit = isIndex(entry.symbol) ? '포인트' : ''
    let sentence = `${withTopic(entry.label)} 지금 ${shown}${unit}인데 ${moveSentence(quote!.changePercent)}.`
    if (profit !== null) {
      const avg = formatPrice(entry.avgPrice, quote!.currency, entry.symbol)
      sentence += ` 내 평균 ${avg}보다 ${abs(profit)}% ${profit > 0 ? '위예요' : '아래예요'}.`
    }
    spoken.push(sentence)
  }

  let headline: string
  if (firstPriced === null) {
    headline = '지금 시세를 받지 못했어요'
  } else if (entries.length === 1) {
    const shown = price(firstPriced.quote.price, firstPriced.quote, firstPriced.entry.symbol)
    const move = arrowPercent(firstPriced.quote.changePercent)
    headline = `${firstPriced.entry.label} ${shown}${move ? ` ${move}` : ''}`
  } else {
    const move = arrowPercent(firstPriced.quote.changePercent)
    headline = `${entries.length}종목 · ${firstPriced.entry.label} ${move || '시세'}`
  }

  if (opts.stale) {
    const at = timeLabel(opts.updatedAt || '')
    if (at) spoken.push(`${at}에 받은 값이라 지금과 조금 다를 수 있어요.`)
  }

  return { headline, lines, detail: spoken.join(' ') }
}

/**
 * The block the model reads: the same numbers as text, labelled with when they
 * were fetched so the model can say "방금" and mean it.
 */
export function quoteBlock(
  entries: readonly StockEntry[],
  quotes: readonly QuoteLike[],
  opts: { updatedAt?: string; stale?: boolean } = {},
): string {
  if (!entries.length) return ''
  const bySymbol = new Map(quotes.map((q) => [q.symbol, q]))
  const at = timeLabel(opts.updatedAt || '')
  const head = opts.stale ? `조금 전에 받은 값${at ? ` (${at})` : ''}` : `방금 받은 값${at ? ` (${at} 기준)` : ''}`
  const rows: string[] = []
  for (const entry of entries) {
    const quote = bySymbol.get(entry.symbol)
    const has = !!quote && quote.ok !== false && typeof quote.price === 'number' && Number.isFinite(quote.price)
    if (!has) {
      rows.push(`${entry.label} (${entry.symbol}): 시세를 받지 못했어요`)
      continue
    }
    const shown = price(quote!.price, quote, entry.symbol)
    const move = arrowPercent(quote!.changePercent)
    const profit = isIndex(entry.symbol) ? null : profitPercent(quote!.price, entry.avgPrice)
    const mine =
      profit === null
        ? ''
        : ` · 내 평균 ${formatPrice(entry.avgPrice, quote!.currency, entry.symbol)} 대비 ${formatPercent(profit)}`
    rows.push(`${entry.label} (${entry.symbol}): ${shown}${move ? ` ${move}` : ''}${mine}`)
  }
  return `[LIVE] 내 종목 시세 — 중계 서버에서 ${head}\n${rows.join('\n')}`
}

// ── The one network call ────────────────────────────────────────────────────

export interface StockLiveOptions {
  /** The wearer's list (`parseStocks(settings.dashStocks)`). */
  entries: readonly StockEntry[]
  /** The question, so only the stocks it names are quoted at length. */
  question?: string
  /** The relay that answers `?action=quote`. */
  relayUrl: string
  fetchFn?: typeof fetch
  now?: Date
  /** A cached snapshot and the board that made it. */
  cache?: StockCache | null
  maxAgeMs?: number
  /**
   * The question is about the wearer's own list rather than another market
   * (금·비트코인·채권·환율). Only then may the numbers stand as the answer.
   * Default true: a caller asking for quotes is asking about the list.
   */
  aboutOwnList?: boolean
}

/**
 * The quotes for one question, from the dashboard's snapshot when it is fresh
 * and from one relay request otherwise. `null` when there is nothing to say:
 * no list, no relay, or a request that failed with no snapshot to fall back on.
 *
 * A stale snapshot is still used when the relay is unreachable — a ten-minute-old
 * price with its time on it beats "확인할 수 없어요" — and is marked `stale`.
 */
export async function readStockLive(opts: StockLiveOptions): Promise<StockLive | null> {
  const question = opts.question ?? ''
  const { picked, asked } = pickEntries(question, opts.entries)
  if (!picked.length) return null
  // A stock the wearer does not have saved: the model still gets their list, but
  // this is not an answer to the question, so it may not be passed off as one.
  const missing = stockSymbolsInText(question).filter(
    (symbol) => !opts.entries.some((entry) => entry.symbol === symbol),
  )
  const symbols = picked.map((e) => e.symbol)
  const now = opts.now ?? new Date()
  const maxAge = opts.maxAgeMs ?? STOCK_LIVE_MAX_AGE_MS

  const usable = (snapshot: QuoteSnapshot | null | undefined): boolean => {
    if (!snapshot) return false
    return picked.every((entry) => snapshot.quotes.some((q) => q.symbol === entry.symbol))
  }

  let snapshot = opts.cache?.snapshot ?? null
  let stale = false
  const fresh = (candidate: QuoteSnapshot | null): boolean => {
    if (!candidate) return false
    const at = Date.parse(candidate.updatedAt)
    if (!Number.isFinite(at)) return false
    return now.getTime() - at <= maxAge
  }

  if (!usable(snapshot) || !fresh(snapshot)) {
    let next: QuoteSnapshot | null = null
    try {
      next = opts.cache?.refresh
        ? await opts.cache.refresh()
        : await fetchQuotes(opts.relayUrl, symbols, opts.fetchFn ?? fetch)
    } catch {
      next = null
    }
    if (next && usable(next)) {
      snapshot = next
      stale = false
    } else if (usable(snapshot)) {
      // The relay did not answer: keep the last good numbers, and say how old.
      stale = true
    }
  }
  if (!snapshot || !usable(snapshot)) return null

  const quotes: QuoteLike[] = picked
    .map((entry) => snapshot!.quotes.find((q) => q.symbol === entry.symbol))
    .filter((q): q is NonNullable<typeof q> => !!q)
  if (!quotes.length) return null

  const covered =
    (opts.aboutOwnList ?? true) &&
    missing.length === 0 &&
    asked.every((symbol) => {
      const quote = quotes.find((q) => q.symbol === symbol)
      return !!quote && quote.ok !== false && typeof quote.price === 'number' && Number.isFinite(quote.price)
    })

  const updatedAt = snapshot.updatedAt
  return {
    entries: picked,
    quotes,
    asked,
    missing,
    updatedAt,
    stale,
    covered,
    answer: buildStockAnswer(picked, quotes, { updatedAt, stale }),
    block: quoteBlock(picked, quotes, { updatedAt, stale }),
  }
}

// ── Reading the model's answer back ─────────────────────────────────────────

/**
 * A refusal the model must not make when the numbers were handed to it: the
 * whole point of 1.2.3 is that "실시간 주식 시세는 확인이 어려워요" can no longer
 * be the answer to a question about the wearer's own list.
 */
const LIVE_REFUSAL =
  /확인(이|은|을|하는|하기|할)[^.\n]{0,8}(어려|불가|안\s*돼|못\s*해)|확인할\s*수\s*없|알\s*수\s*없|(시세|주가|현재가|가격)[^.\n]{0,14}(못\s*(보|가져|확인|알)|확인[^.\n]{0,6}못|없어요|없습니다|어려)|실시간[^.\n]{0,12}(어려|없)|데이터[^.\n]{0,8}없/

/** True when the answer says it could not fetch prices. */
export function isLiveRefusal(text: string): boolean {
  return LIVE_REFUSAL.test(String(text || ''))
}

/**
 * The answer to keep: the model's own when it used the numbers, the ready-made
 * one when it refused or answered with no number at all (it clearly ignored
 * the `[LIVE]` block, and a canned price beats a vague sentence).
 */
export function keepLiveNumbers(answer: StockAnswer, live: StockLive): StockAnswer {
  const text = [answer.headline, ...answer.lines, answer.detail].join(' ')
  if (isLiveRefusal(text)) return live.answer
  if (!/\d/.test(text)) return live.answer
  return answer
}

