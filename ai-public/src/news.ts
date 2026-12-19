// 📰 뉴스 (1.2.0): the cheap way to know what is happening — the relay that is
// already deployed fetches Google News for everyone and caches it for five
// minutes (`/api/relay?action=news&cat=<top|economy|tech|society>`), so the
// glasses app spends no model tokens and needs no key of its own.
//
// This module is pure apart from one `fetch`: it names the four categories, reads
// the relay's answer, and turns it into the lens body, the phone list and the
// line the earphones read.

import { clampLensText, sanitizeLensText, wrap } from './lens'
import { getLang, L } from './i18n'

export type NewsCat = 'top' | 'economy' | 'tech' | 'society'

export interface NewsCatInfo {
  id: NewsCat
  /** The button on the phone and the first word on the lens. */
  label: string
  /** The one word the lens bar has room for (1.2.2): 주요 · 경제 · IT · 사회. */
  tag: string
  hint: string
  /** Words that pick this category from a spoken question. */
  words: RegExp
}

export const NEWS_CATS: readonly NewsCatInfo[] = [
  { id: 'top', label: '주요 속보', tag: '주요', hint: '지금 가장 많이 읽는', words: /(주요|속보|종합|헤드라인|톱|top)/i },
  { id: 'economy', label: '경제·증시', tag: '경제', hint: '코스피·환율·기업', words: /(경제|증시|주식|코스피|환율|기업|금리|부동산)/ },
  { id: 'tech', label: 'IT·테크', tag: 'IT', hint: 'AI·반도체·신제품', words: /(IT|아이티|테크|기술|AI|인공지능|반도체|스마트폰|과학)/i },
  { id: 'society', label: '사회', tag: '사회', hint: '사건·정치·생활', words: /(사회|사건|사고|정치|국회|경찰|법원|생활|교육)/ },
]

const NEWS_CATS_EN: readonly NewsCatInfo[] = [
  { id: 'top', label: 'Top stories', tag: 'Top', hint: 'Most read right now', words: /(top|headlines?|breaking)/i },
  { id: 'economy', label: 'Economy', tag: 'Econ', hint: 'KOSPI · FX · companies', words: /(economy|market|stock|business|finance)/i },
  { id: 'tech', label: 'Tech', tag: 'Tech', hint: 'AI · chips · gadgets', words: /(tech|ai|science|chip)/i },
  { id: 'society', label: 'Society', tag: 'Soc', hint: 'News · politics · life', words: /(society|politics|social|local)/i },
]

export function newsCats(): readonly NewsCatInfo[] {
  return getLang() === 'en' ? NEWS_CATS_EN : NEWS_CATS
}

export const DEFAULT_NEWS_CAT: NewsCat = 'top'
/** The lens has room for five headlines; the phone shows the same five. */
export const NEWS_LIST_SIZE = 5

export function isNewsCat(value: unknown): value is NewsCat {
  return NEWS_CATS.some((c) => c.id === value)
}

export function catInfo(cat: NewsCat): NewsCatInfo {
  const table = newsCats()
  return table.find((c) => c.id === cat) ?? table[0]
}

/**
 * The four news categories on one lens line, the open one in brackets (1.2.2):
 * `[주요]  경제  IT  사회`.
 *
 * 169px of the lens body's 556, so the bar sits at the head of every news screen
 * — the list, one article, and the empty tab — and a tap that moves the bracket
 * is visible on the glasses before the headlines even arrive. Brackets rather
 * than colour because the lens font draws them; the two spaces keep the four
 * words apart on the hardware, the same way the tab bar does (1.2.1).
 */
export function newsCatBar(active: NewsCat, gap = '  '): string {
  return newsCats()
    .map((c) => (c.id === active ? `[${c.tag}]` : c.tag))
    .join(gap)
}

/** The next news category: 주요 → 경제 → IT → 사회 → 주요. */
export function nextNewsCat(cat: NewsCat): NewsCat {
  const i = NEWS_CATS.findIndex((c) => c.id === cat)
  return NEWS_CATS[(i + 1) % NEWS_CATS.length].id
}

/** The line under the headlines: what one tap does now (1.2.2). */
export const NEWS_TAP_HINT = '톡: 다음 뉴스 탭 · 두 번 톡: 나가기'

/**
 * The category a question asks for: "경제 뉴스 읽어 줘" is economy, "IT 뉴스" is
 * tech, and a plain "뉴스" is the top headlines.
 */
export function catFromText(text: string): NewsCat {
  const q = String(text || '')
  // A category word wins over the generic "속보" in the same sentence.
  for (const cat of NEWS_CATS) {
    if (cat.id !== 'top' && cat.words.test(q)) return cat.id
  }
  return 'top'
}

/** True when the sentence is asking for the news rather than about something else. */
export function looksLikeNews(text: string): boolean {
  const q = String(text || '')
  if (/(뉴스|속보|헤드라인|기사)/.test(q)) return true
  return /\b(news|headlines?|breaking news)\b/i.test(q)
}

/** The one word alone that names a news category (1.2.2). */
const CAT_TOKENS: readonly [NewsCat, RegExp][] = [
  ['top', /^(주요|속보|주요속보|헤드라인|톱|top)$/i],
  ['economy', /^(경제|증시|주식|코스피|환율|경제증시)$/],
  ['tech', /^(it|아이티|테크|기술|반도체|과학)$/i],
  ['society', /^(사회|사건|사고|정치|생활)$/],
]

/** Words that carry no category: the tab's name, politeness, and the verbs. */
const CAT_FILLER =
  /^(뉴스|소식|목록|기사|탭|카테고리|분류|좀|다시|한번|지금|빨리|보여|보여줘|띄워|띄워줘|틀어|틀어줘|열어|열어줘|해|해줘|줘|주세요|줄래|봐|보세요|좀더)$/
/** The verb that asks for the list to be read out, with what follows it. */
const READ_VERB = /(?:다시\s*)?(?:읽어|들려|불러|말해)\s*(?:줘|주세요|줄래|봐|보세요|주시겠어요)?/
const PARTICLE = /(을|를|은|는|이|가|로|으로|만|도|에|의|랑|와|과)$/

/** What a short sentence means inside the 📰 뉴스 tab (1.2.2). */
export type NewsVoice = { kind: 'cat'; cat: NewsCat; speak: boolean } | { kind: 'read' }

/**
 * A short word in the news tab is about the tab, not a question for the model:
 * "경제" moves the bracket to 경제, "경제 뉴스 읽어 줘" moves it and reads it,
 * and "읽어 줘" reads the list that is already up.
 *
 * Only a sentence made entirely of category words and filler counts, so a real
 * question ("코스피 지금 얼마야") is still answered by the assistant.
 */
export function newsVoiceCommand(text: string): NewsVoice | null {
  const q = String(text || '')
    .trim()
    .replace(/[.!?~,。]+$/gu, '')
    .replace(/\s+/g, ' ')
  if (!q) return null
  const speak = READ_VERB.test(q)
  const rest = q.replace(new RegExp(READ_VERB.source, 'g'), ' ').replace(/\s+/g, ' ').trim()
  const tokens = rest
    ? rest
        .split(' ')
        .map((t) => t.replace(PARTICLE, ''))
        .filter(Boolean)
    : []
  let cat: NewsCat | null = null
  for (const token of tokens) {
    if (CAT_FILLER.test(token)) continue
    const found = CAT_TOKENS.find(([, words]) => words.test(token))?.[0] ?? null
    // A word that is not a category is the wearer asking something else.
    if (!found) return null
    if (cat && cat !== found) return null
    cat = found
  }
  if (cat) return { kind: 'cat', cat, speak }
  // No category named: "읽어 줘", "뉴스 읽어 줘" mean the list that is up.
  if (speak) return { kind: 'read' }
  return null
}

export interface NewsItem {
  title: string
  source: string
  link: string
  publishedAt: string | null
  /** The relay's three related headlines; empty when only one outlet reported. */
  summary: string[]
}

export interface NewsDigest {
  ok: boolean
  cat: NewsCat
  label: string
  items: NewsItem[]
  /** The relay served headlines it had kept (Google News was down). */
  stale: boolean
  updatedAt: number | null
  message?: string
}

/** `https://…/api/relay?action=news&cat=…` for the saved relay address. */
export function newsUrl(relayUrl: string, cat: NewsCat, limit = NEWS_LIST_SIZE, nocache = false): string {
  const base = String(relayUrl || '').trim()
  if (!base) return ''
  try {
    const url = new URL(base)
    url.searchParams.set('action', 'news')
    url.searchParams.set('cat', cat)
    url.searchParams.set('limit', String(limit))
    if (nocache) url.searchParams.set('nocache', '1')
    return url.toString()
  } catch {
    return ''
  }
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

/** The relay's item list, whatever shape its extra fields came in. */
export function parseNewsItems(raw: unknown, limit = NEWS_LIST_SIZE): NewsItem[] {
  if (!Array.isArray(raw)) return []
  const out: NewsItem[] = []
  for (const row of raw) {
    if (!row || typeof row !== 'object') continue
    const o = row as Record<string, unknown>
    const title = text(o.title)
    const link = text(o.link)
    if (!title || !link) continue
    const related = Array.isArray(o.related)
      ? (o.related as unknown[])
          .map((r) => (typeof r === 'string' ? text(r) : text((r as Record<string, unknown> | null)?.title)))
          .filter(Boolean)
      : []
    const summary = related.length
      ? related
      : String(o.summary ?? '')
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean)
    out.push({
      title,
      source: text(o.source),
      link,
      publishedAt: text(o.publishedAt) || null,
      summary,
    })
    if (out.length >= limit) break
  }
  return out
}

/** One news request, with a sentence the wearer can act on when it fails. */
export async function fetchNews(
  relayUrl: string,
  cat: NewsCat,
  opts: { limit?: number; nocache?: boolean; fetchFn?: typeof fetch } = {},
): Promise<NewsDigest> {
  const limit = opts.limit ?? NEWS_LIST_SIZE
  const label = catInfo(cat).label
  const url = newsUrl(relayUrl, cat, limit, opts.nocache === true)
  const base: NewsDigest = { ok: false, cat, label, items: [], stale: false, updatedAt: null }
  if (!url) return { ...base, message: L('중계 서버 주소가 비어 있어요. 설정에서 주소를 확인해 주세요.', 'Relay address is empty. Check it in Settings.') }
  const f = opts.fetchFn ?? fetch
  try {
    const res = await f(url, { cache: 'no-store' })
    const data = (await res.json().catch(() => null)) as
      | { ok?: boolean; items?: unknown; updatedAt?: string; stale?: boolean; message?: string }
      | null
    if (!res.ok || !data || data.ok !== true) {
      return {
        ...base,
        message: data && data.message ? data.message : L(`뉴스를 받지 못했어요 (${res.status}).`, `Could not load news (${res.status}).`),
      }
    }
    const items = parseNewsItems(data.items, limit)
    if (!items.length) return { ...base, message: L('뉴스가 비어 있어요. 잠시 뒤 다시 볼게요.', 'No news right now. Try again shortly.') }
    const at = data.updatedAt ? Date.parse(data.updatedAt) : NaN
    return {
      ok: true,
      cat,
      label,
      items,
      stale: data.stale === true,
      updatedAt: Number.isFinite(at) ? at : null,
    }
  } catch {
    return { ...base, message: L('중계 서버에 연결하지 못했어요. 인터넷을 확인해 주세요.', 'Could not reach the relay. Check your connection.') }
  }
}

/** "14:05", or "12.13 14:05" for an older article. */
export function formatWhen(iso: string | null, now: Date = new Date()): string {
  if (!iso) return ''
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return ''
  const hh = String(at.getHours()).padStart(2, '0')
  const mi = String(at.getMinutes()).padStart(2, '0')
  const sameDay =
    at.getFullYear() === now.getFullYear() && at.getMonth() === now.getMonth() && at.getDate() === now.getDate()
  if (sameDay) return `${hh}:${mi}`
  return `${String(at.getMonth() + 1).padStart(2, '0')}.${String(at.getDate()).padStart(2, '0')} ${hh}:${mi}`
}

function sourceLine(item: NewsItem, now: Date): string {
  return [item.source, formatWhen(item.publishedAt, now)].filter(Boolean).join(' · ')
}

/** The three related headlines, or the relay's own summary lines. */
export function itemLines(item: NewsItem, max = 3): string[] {
  return item.summary.map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean).slice(0, max)
}

export interface NewsLensText {
  status: string
  body: string
}

interface Geo {
  maxWidth: number
  measure: (t: string) => number
}

/**
 * The list on the lens: five numbered headlines that each fit the lens width.
 * The number is what a temple tap counts through, so it stays in front.
 */
export function newsListLens(
  digest: NewsDigest,
  geo: Geo,
  now: Date = new Date(),
  /** What one tap does here; the 📰 tab passes the wearer's own gesture. */
  hint: string = L(NEWS_TAP_HINT, 'Tap: next news tab · 2-tap: leave'),
): NewsLensText {
  const label = catInfo(digest.cat).label
  const status = L(`${label} · ${digest.items.length}개${digest.stale ? ' · 지난 목록' : ''}`, `${label} · ${digest.items.length}${digest.stale ? ' · cached' : ''}`)
  // The four categories ride at the very top of every news screen (1.2.2).
  const bar = newsCatBar(digest.cat)
  if (!digest.items.length) {
    return { status: L(`${label} · 뉴스 없음`, `${label} · no news`), body: `${bar}\n\n${L('뉴스를 받지 못했어요.\n잠시 뒤 다시 볼게요.', 'Could not load news.\nTry again shortly.')}\n\n${hint}` }
  }
  const lines: string[] = []
  digest.items.forEach((item, i) => {
    const number = `${i + 1}. `
    const room = Math.max(60, geo.maxWidth - geo.measure(number))
    const wrapped = wrap(sanitizeLensText(item.title), room, geo.measure)
    const first = wrapped[0] ?? ''
    const tail = wrapped.length > 1 ? '…' : ''
    lines.push(`${number}${first}${tail}`)
  })
  // The top story's own lines, so the lens carries a summary as well as the list
  // (the request that made this tab: head-lines and the gist of the first one).
  const top = itemLines(digest.items[0], 2)
  const blocks = [bar, lines.join('\n')]
  if (top.length) {
    blocks.push(top.map((l) => wrap(`· ${sanitizeLensText(l)}`, geo.maxWidth, geo.measure).join('\n')).join('\n'))
  }
  const stamp = formatWhen(digest.updatedAt ? new Date(digest.updatedAt).toISOString() : null, now)
  // 1.2.2: a tap moves the category, so the hint names that (and the way out).
  blocks.push(stamp ? L(`${stamp} 기준 · ${hint}`, `as of ${stamp} · ${hint}`) : hint)
  return { status, body: clampLensText(blocks.join('\n\n')) }
}

/** One article on the lens: title, its three lines, the source and the hint. */
export function newsArticleLens(
  digest: NewsDigest,
  index: number,
  geo: Geo,
  now: Date = new Date(),
  hint: string = L(NEWS_TAP_HINT, 'Tap: next news tab · 2-tap: leave'),
): NewsLensText {
  const i = Math.max(0, Math.min(digest.items.length - 1, index))
  const item = digest.items[i]
  if (!item) return newsListLens(digest, geo, now, hint)
  const label = catInfo(digest.cat).label
  const status = L(`${label} ${i + 1}/${digest.items.length} · 쓸기: 스크롤`, `${label} ${i + 1}/${digest.items.length} · Swipe: scroll`)
  const blocks: string[] = [
    newsCatBar(digest.cat),
    wrap(sanitizeLensText(item.title), geo.maxWidth, geo.measure).join('\n'),
  ]
  const lines = itemLines(item)
  if (lines.length) {
    blocks.push(lines.map((l) => wrap(`· ${sanitizeLensText(l)}`, geo.maxWidth, geo.measure).join('\n')).join('\n'))
  } else {
    blocks.push(L('· 관련 보도를 받지 못했어요.\n  폰에서 원문을 열어 보세요.', '· No related coverage.\n  Open the link on the phone.'))
  }
  const meta = sourceLine(item, now)
  if (meta) blocks.push(meta)
  blocks.push(hint)
  return { status, body: clampLensText(blocks.join('\n\n')) }
}

/**
 * The whole briefing as an answer: the five headlines become the lens lines, the
 * top story's lines become the spoken detail. Nothing here is generated, so the
 * phone can show the real links next to it.
 */
export function newsBrief(digest: NewsDigest): { headline: string; lines: string[]; detail: string } {
  const count = digest.items.length
  if (!count) return { headline: '뉴스를 받지 못했어요', lines: [], detail: digest.message ?? '' }
  const headline = `${digest.label} ${count}개${digest.stale ? ' (지난 목록)' : ''}`
  const lines = digest.items.map((item) => {
    const src = item.source ? ` (${item.source})` : ''
    const title = item.title.length > 52 ? `${item.title.slice(0, 51)}…` : item.title
    return `${title}${src}`
  })
  const top = digest.items[0]
  const detail =
    itemLines(top).length > 0
      ? itemLines(top).join('. ') + '.'
      : `${top.title} 자세한 내용은 폰에서 원문을 열어 보세요.`
  return { headline, lines, detail }
}

/** What the earphones read for the whole list, or for one article. */
export function newsSpeech(digest: NewsDigest, index?: number): string {
  if (!digest.items.length) return digest.message ?? '뉴스를 받지 못했어요.'
  if (index !== undefined) {
    const item = digest.items[Math.max(0, Math.min(digest.items.length - 1, index))]
    if (!item) return newsSpeech(digest)
    const lines = itemLines(item)
    const head = [item.title, item.source].filter(Boolean).join('. ')
    return lines.length ? `${head}. ${lines.join('. ')}` : `${head}. 자세한 내용은 폰에서 원문을 열어 보세요.`
  }
  const parts = [`${digest.label} ${digest.items.length}개입니다.`]
  digest.items.forEach((item, i) => parts.push(`${i + 1}번, ${item.title}`))
  const top = itemLines(digest.items[0])
  if (top.length) parts.push(`첫 번째 소식입니다. ${top.join('. ')}.`)
  return parts.join(' ')
}
