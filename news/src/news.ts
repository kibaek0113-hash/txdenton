// 어디서 무엇을 받아 오는가: 카테고리, 중계 서버(와 폴백), 응답 해석, 화면에
// 쓰는 글자 만들기.
//
// 길은 두 개다.
//   1) 이 저장소의 Vercel 중계 — /api/relay?action=news&cat=…  (기본, 가장 빠름)
//   2) 중계가 죽었을 때 — CORS 를 열어 주는 공개 프록시로 구글 뉴스 RSS 를 직접
//      받아 같은 파서(rss.ts)로 만든다. 같은 피드라서 결과가 같다.
// 둘 다 안 되면 그 사실을 그대로 말하고, 지난 목록을 화면에 남겨 둔다.

import { parseGoogleNewsRss, type NewsItem } from './rss'

export type NewsCat = 'top' | 'economy' | 'tech' | 'society'

export interface CatInfo {
  id: NewsCat
  /** 안경 상태줄과 폰 버튼에 쓰는 이름. */
  label: string
  /** 폰 버튼 아래 한 줄. */
  hint: string
  /** 폴백이 직접 부를 구글 뉴스 피드 경로. */
  feed: string
}

const FEED_TAIL = 'hl=ko&gl=KR&ceid=KR:ko'

export const CATS: CatInfo[] = [
  { id: 'top', label: '주요 속보', hint: '지금 가장 많이 읽는', feed: `/rss?${FEED_TAIL}` },
  {
    id: 'economy',
    label: '경제·증시',
    hint: '코스피·환율·기업',
    feed: `/rss/headlines/section/topic/BUSINESS?${FEED_TAIL}`,
  },
  {
    id: 'tech',
    label: 'IT·테크',
    hint: 'AI·반도체·신제품',
    feed: `/rss/headlines/section/topic/TECHNOLOGY?${FEED_TAIL}`,
  },
  {
    id: 'society',
    label: '사회',
    hint: '사건·정치·생활',
    feed: `/rss/headlines/section/topic/NATION?${FEED_TAIL}`,
  },
]

export function catInfo(cat: NewsCat): CatInfo {
  return CATS.find((c) => c.id === cat) ?? CATS[0]
}

export function isNewsCat(value: unknown): value is NewsCat {
  return CATS.some((c) => c.id === value)
}

/** 중계 서버가 없을 때 쓸 기본 주소(이 저장소의 Vercel 배포). */
export const DEFAULT_RELAY = 'https://txdenton.vercel.app'
export const RELAY_PATH = '/api/relay'
/** 안경 목록은 5줄, 폰 목록은 10줄. */
export const LENS_LIST_SIZE = 5
export const PHONE_LIST_SIZE = 10

/** CORS 를 열어 주는 공개 프록시(중계가 죽었을 때만). */
export const FALLBACK_PROXY = 'https://api.allorigins.win/raw?url='
export const GOOGLE_NEWS_BASE = 'https://news.google.com'

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

function defaultFetch(input: string, init?: RequestInit): Promise<Response> {
  const f = (globalThis as { fetch?: typeof fetch }).fetch
  if (!f) return Promise.reject(new Error('fetch is not available here'))
  return f(input, init)
}

function hostIsPlausible(hostname: string): boolean {
  if (!hostname) return false
  if (hostname === 'localhost') return true
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(hostname)) return true
  return hostname.includes('.')
}

function withScheme(text: string): string {
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) return text
  if (/^[a-z][a-z0-9+.-]*:/i.test(text)) return ''
  return `https://${text}`
}

/**
 * 붙여 넣은 주소를 `scheme://host[:port]` 로 줄인다.
 * `https://txdenton.vercel.app/api/relay?action=news` 를 넣어도 같은 주소가 된다.
 */
export function normalizeRelayUrl(raw: unknown): string {
  let text = typeof raw === 'string' ? raw.trim() : ''
  if (!text) return ''
  text = text.replace(/[?#].*$/, '').replace(/\/+$/, '')
  text = text.replace(/\/api\/relay$/i, '').replace(/\/+$/, '')
  const candidate = withScheme(text)
  if (!candidate) return ''
  try {
    const u = new URL(candidate)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return ''
    if (!hostIsPlausible(u.hostname)) return ''
    return candidate
  } catch {
    return ''
  }
}

/** 중계의 뉴스 주소. */
export function newsRelayUrl(base: unknown, cat: NewsCat, limit = PHONE_LIST_SIZE, nocache = false): string {
  const root = normalizeRelayUrl(base)
  if (!root) return ''
  const search = new URLSearchParams({ action: 'news', cat, limit: String(limit) })
  if (nocache) search.set('nocache', '1')
  return `${root}${RELAY_PATH}?${search.toString()}`
}

/** 폴백 주소: 공개 프록시가 구글 뉴스 피드를 대신 받아 온다. */
export function newsProxyUrl(cat: NewsCat): string {
  const feed = `${GOOGLE_NEWS_BASE}${catInfo(cat).feed}`
  return `${FALLBACK_PROXY}${encodeURIComponent(feed)}`
}

/** 중계가 없다고 할 때(미설정) 쓸 목록: 저장된 주소가 없으면 기본 주소. */
export function relayBase(saved: string): string {
  return normalizeRelayUrl(saved) || DEFAULT_RELAY
}

export interface NewsResult {
  ok: boolean
  items: NewsItem[]
  label: string
  /** 어디서 받았나 — 상태줄에 그대로 쓴다. */
  via: 'relay' | 'proxy'
  /** 지난 목록을 다시 보여 주는 중인가. */
  stale: boolean
  updatedAt: number | null
  message?: string
}

function toItems(raw: unknown, limit: number): NewsItem[] {
  if (!Array.isArray(raw)) return []
  const out: NewsItem[] = []
  for (const row of raw) {
    if (!row || typeof row !== 'object') continue
    const o = row as Record<string, unknown>
    const title = typeof o.title === 'string' ? o.title.trim() : ''
    const link = typeof o.link === 'string' ? o.link.trim() : ''
    if (!title || !link) continue
    const summary = typeof o.summary === 'string' ? o.summary.trim() : ''
    const related = Array.isArray(o.related)
      ? (o.related as unknown[])
          .map((r) => {
            const rr = (r ?? {}) as Record<string, unknown>
            return {
              title: typeof rr.title === 'string' ? rr.title.trim() : '',
              source: typeof rr.source === 'string' ? rr.source.trim() : '',
              link: typeof rr.link === 'string' ? rr.link.trim() : '',
            }
          })
          .filter((r) => r.title)
      : summary
          .split('\n')
          .map((line) => line.trim())
          .filter(Boolean)
          .map((line) => ({ title: line, source: '', link: '' }))
    out.push({
      title,
      source: typeof o.source === 'string' ? o.source.trim() : '',
      publishedAt: typeof o.publishedAt === 'string' ? o.publishedAt : null,
      link,
      summary: summary || related.map((r) => r.title).join('\n'),
      related,
    })
    if (out.length >= limit) break
  }
  return out
}

/**
 * 뉴스 한 판. 중계 → (실패하면) 공개 프록시 순서로 시도하고, 둘 다 실패하면
 * `ok: false` 와 이유를 돌려준다(부르는 쪽이 지난 목록을 그대로 둔다).
 */
export async function fetchNews(
  base: unknown,
  cat: NewsCat,
  opts: { limit?: number; nocache?: boolean; fetchFn?: FetchLike } = {},
): Promise<NewsResult> {
  const limit = opts.limit ?? PHONE_LIST_SIZE
  const f = opts.fetchFn ?? defaultFetch
  const label = catInfo(cat).label
  const relay = newsRelayUrl(base, cat, limit, opts.nocache === true)
  const problems: string[] = []

  if (relay) {
    try {
      const res = await f(relay, { cache: 'no-store' })
      const data = (await res.json().catch(() => null)) as
        | { ok?: boolean; items?: unknown; message?: string; updatedAt?: string; stale?: boolean }
        | null
      if (res.ok && data && data.ok === true) {
        const items = toItems(data.items, limit)
        if (items.length) {
          const at = data.updatedAt ? Date.parse(data.updatedAt) : NaN
          return {
            ok: true,
            items,
            label,
            via: 'relay',
            stale: data.stale === true,
            updatedAt: Number.isFinite(at) ? at : null,
          }
        }
        problems.push('중계가 빈 목록을 보냈습니다')
      } else {
        problems.push(data && data.message ? data.message : `중계 ${res.status}`)
      }
    } catch {
      problems.push('중계에 연결하지 못했습니다')
    }
  } else {
    problems.push('중계 주소가 비어 있습니다')
  }

  try {
    const res = await f(newsProxyUrl(cat), { cache: 'no-store' })
    if (!res.ok) throw new Error(`proxy ${res.status}`)
    const xml = await res.text()
    const items = parseGoogleNewsRss(xml, limit)
    if (!items.length) throw new Error('proxy empty')
    return { ok: true, items, label, via: 'proxy', stale: false, updatedAt: null }
  } catch {
    problems.push('대체 경로(공개 프록시)도 실패')
  }

  return {
    ok: false,
    items: [],
    label,
    via: 'relay',
    stale: false,
    updatedAt: null,
    message: `뉴스를 받지 못했습니다 — ${problems.join(' · ')}. 설정에서 중계 서버 주소를 확인하고 새로고침해 주세요.`,
  }
}

/** 기사 하나의 핵심 3줄: 관련 헤드라인(없으면 빈 배열 — 지어내지 않는다). */
export function summaryLines(item: NewsItem, max = 3): string[] {
  const lines = (item.related.length ? item.related.map((r) => r.title) : item.summary.split('\n'))
    .map((line) => line.trim())
    .filter(Boolean)
  // 같은 문장이 두 번 오면 한 번만.
  const seen = new Set<string>()
  const out: string[] = []
  for (const line of lines) {
    const key = line.replace(/\s/g, '')
    if (seen.has(key)) continue
    seen.add(key)
    out.push(line)
    if (out.length >= max) break
  }
  return out
}

/** 폰 카드와 안경에 쓰는 시각: 오늘이면 "22:19", 아니면 "12.13 22:19". */
export function formatWhen(iso: string | null, now: Date = new Date()): string {
  if (!iso) return ''
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return ''
  const mm = String(at.getMonth() + 1).padStart(2, '0')
  const dd = String(at.getDate()).padStart(2, '0')
  const hh = String(at.getHours()).padStart(2, '0')
  const mi = String(at.getMinutes()).padStart(2, '0')
  const sameDay =
    at.getFullYear() === now.getFullYear() && at.getMonth() === now.getMonth() && at.getDate() === now.getDate()
  return sameDay ? `${hh}:${mi}` : `${mm}.${dd} ${hh}:${mi}`
}

/** 이어폰으로 읽을 글: 제목, 그리고 핵심 줄들. */
export function ttsText(item: NewsItem, lines: string[] = summaryLines(item)): string {
  const parts = [item.title]
  if (item.source) parts.push(item.source)
  if (lines.length) parts.push(lines.join('. '))
  return parts
    .join('. ')
    .replace(/\.{2,}/g, '.')
    .replace(/[.·]\s*$/, '')
    .trim()
}

/** 상태줄·폰에 쓰는 "받은 곳" 표시. */
export function viaLabel(result: NewsResult): string {
  if (result.via === 'proxy') return '중계 없이 직접'
  return result.stale ? '지난 목록' : '중계'
}

export interface RelayHealth {
  ok: boolean
  message: string
}

/** "1.2.0" 이 [1,2,0] 이상인가. 읽을 수 없는 값이면 false. */
export function versionAtLeast(version: string | undefined, a: number, b: number, c: number): boolean {
  if (!version) return false
  const parts = version
    .replace(/^v/i, '')
    .split('.')
    .map((n) => Number.parseInt(n, 10))
  if (parts.length < 2 || parts.some((n) => !Number.isFinite(n))) return false
  const [x = 0, y = 0, z = 0] = parts
  if (x !== a) return x > a
  if (y !== b) return y > b
  return z >= c
}

/** “중계 확인” 버튼: 주소가 살아 있는지, news 를 아는 버전인지. */
export async function checkRelay(base: unknown, f: FetchLike = defaultFetch): Promise<RelayHealth> {
  const root = normalizeRelayUrl(base) || DEFAULT_RELAY
  try {
    const res = await f(`${root}${RELAY_PATH}?action=health`, { cache: 'no-store' })
    const data = (await res.json().catch(() => null)) as
      | {
          ok?: boolean
          service?: string
          version?: string
          actions?: Record<string, unknown>
          limits?: Record<string, unknown>
        }
      | null
    if (!res.ok || !data || data.ok !== true) {
      return { ok: false, message: `중계 서버가 응답하지 않습니다 (${res.status}).` }
    }
    const version = data.version ? `v${data.version}` : ''
    // 뉴스가 있다는 표시는 세 곳 중 하나로 온다: 뿌리 문서의 actions, health 의
    // limits, 또는 1.2.0 이상이라는 판번호.
    const knowsNews =
      !!data.actions && Object.prototype.hasOwnProperty.call(data.actions, 'news')
        ? true
        : !!data.limits && Object.prototype.hasOwnProperty.call(data.limits, 'newsTtlSeconds')
          ? true
          : versionAtLeast(data.version, 1, 2, 0)
    return {
      ok: true,
      message: knowsNews
        ? `중계 서버 연결됨${version ? ` · ${version}` : ''} · 뉴스 사용 가능`
        : `중계 서버 연결됨${version ? ` · ${version}` : ''} — 이 버전에는 뉴스가 없습니다. 저장소의 api/relay.js 를 배포하세요.`,
    }
  } catch {
    return { ok: false, message: '중계 서버에 연결하지 못했습니다. 주소와 인터넷을 확인하세요.' }
  }
}
