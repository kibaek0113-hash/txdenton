// 📰 The relay already turns Google News into JSON for everyone; this app only
// has to read it, put five headlines on the lens, and read them out.

import { describe, expect, it } from 'vitest'
import {
  NEWS_LIST_SIZE,
  catFromText,
  catInfo,
  fetchNews,
  formatWhen,
  itemLines,
  newsArticleLens,
  newsBrief,
  newsListLens,
  newsSpeech,
  newsUrl,
  parseNewsItems,
  type NewsDigest,
} from '../src/news'

const RELAY = 'https://txdenton.vercel.app/api/relay'
const GEO = { maxWidth: 520, measure: (t: string) => [...t].length * 12 }

function payload(items: unknown[], extra: Record<string, unknown> = {}): Response {
  return new Response(JSON.stringify({ ok: true, items, ...extra }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
}

const ITEMS = [
  {
    title: '삼성전자, 4분기 실적 신고가',
    source: '연합뉴스',
    link: 'https://news.example/1',
    publishedAt: new Date().toISOString(),
    related: ['반도체 수출이 늘었다', 'HBM 수주가 커졌다'],
  },
  { title: '환율 1,320원대 유지', source: '한국경제', link: 'https://news.example/2', related: [] },
  { title: '다낭 관광객 다시 늘어', source: 'VnExpress', link: 'https://news.example/3', summary: '베트남 관광 통계' },
]

describe('the relay’s news address', () => {
  it('names the category and the count in the query', () => {
    expect(newsUrl(RELAY, 'economy', 5)).toBe(`${RELAY}?action=news&cat=economy&limit=5`)
    expect(newsUrl(RELAY, 'top', 5, true)).toContain('nocache=1')
    expect(newsUrl('', 'top')).toBe('')
  })

  it('knows the four categories the relay offers', () => {
    expect(catInfo('economy').label).toContain('경제')
    expect(catInfo('tech').label).toContain('IT')
    expect(catInfo('society').label).toBe('사회')
    expect(catInfo('top').label).toBe('주요 속보')
    expect(catFromText('IT 뉴스')).toBe('tech')
  })

  it('clamps the list to five, which is what the lens holds', () => {
    expect(NEWS_LIST_SIZE).toBe(5)
  })
})

describe('reading the relay’s answer', () => {
  it('keeps only rows with a title and a link', () => {
    const items = parseNewsItems(
      [
        { title: '제목', link: 'https://a', source: '연합', related: [{ title: '관련1' }] },
        { title: '', link: 'https://b' },
        { title: '링크 없음' },
        { title: '둘', link: 'https://c', summary: '첫 줄\n둘째 줄' },
      ],
      5,
    )
    expect(items).toHaveLength(2)
    expect(items[0].summary).toEqual(['관련1'])
    expect(items[1].summary).toEqual(['첫 줄', '둘째 줄'])
  })

  it('fetches one category and keeps what the lens needs', async () => {
    const asked: string[] = []
    const digest = await fetchNews(RELAY, 'economy', {
      limit: 3,
      fetchFn: async (url) => {
        asked.push(String(url))
        return payload(ITEMS, { updatedAt: new Date().toISOString() })
      },
    })
    expect(asked[0]).toContain('action=news')
    expect(asked[0]).toContain('cat=economy')
    expect(digest.ok).toBe(true)
    expect(digest.label).toBe('경제·증시')
    expect(digest.items).toHaveLength(3)
    expect(digest.stale).toBe(false)
  })

  it('keeps the “stale” flag the relay sends when Google News is down', async () => {
    const digest = await fetchNews(RELAY, 'top', {
      fetchFn: async () => payload(ITEMS, { stale: true }),
    })
    expect(digest.ok).toBe(true)
    expect(digest.stale).toBe(true)
  })

  it('says what went wrong instead of pretending the news is empty', async () => {
    const offline = await fetchNews(RELAY, 'top', {
      fetchFn: async () => {
        throw new Error('offline')
      },
    })
    expect(offline.ok).toBe(false)
    expect(offline.message).toContain('연결하지 못했어요')

    const empty = await fetchNews('', 'top', { fetchFn: async () => payload([]) })
    expect(empty.ok).toBe(false)
    expect(empty.message).toContain('중계 서버 주소')
  })
})

describe('what the lens and the earphones get', () => {
  const digest: NewsDigest = {
    ok: true,
    cat: 'top',
    label: '주요 속보',
    items: parseNewsItems(ITEMS, 5),
    stale: false,
    updatedAt: null,
  }

  it('numbers five headlines for the lens', () => {
    const lens = newsListLens(digest, GEO)
    expect(lens.status).toContain('주요 속보')
    expect(lens.status).toContain('3개')
    expect(lens.body.split('\n')[0].startsWith('1. ')).toBe(true)
    expect(lens.body).toContain('2. ')
    // The gist of the first story travels with the list.
    expect(lens.body).toContain('· 반도체 수출이 늘었다')
    expect(lens.body).toContain('톡: 읽어 주기')
    // Every line fits the lens width, or is cut with an ellipsis.
    for (const line of lens.body.split('\n')) expect(GEO.measure(line)).toBeLessThanOrEqual(520 + 12)
  })

  it('shows one article with its related lines and source', () => {
    const lens = newsArticleLens(digest, 0, GEO)
    expect(lens.status).toContain('1/3')
    expect(lens.body).toContain('삼성전자')
    expect(lens.body).toContain('· 반도체 수출이 늘었다')
    expect(lens.body).toContain('연합뉴스')
    expect(lens.body).toContain('톡: 읽어 주기 · 두 번 톡: 나가기')
  })

  it('turns the list into an answer the phone and the earphones already read', () => {
    const brief = newsBrief(digest)
    expect(brief.headline).toBe('주요 속보 3개')
    expect(brief.lines).toHaveLength(3)
    expect(brief.lines[0]).toContain('연합뉴스')
    expect(brief.detail).toContain('반도체')

    const speech = newsSpeech(digest)
    expect(speech).toContain('주요 속보 3개입니다')
    expect(speech).toContain('1번, 삼성전자')
    expect(speech).toContain('첫 번째 소식입니다')

    const one = newsSpeech(digest, 1)
    expect(one).toContain('환율')
    expect(one).toContain('폰에서 원문')
  })

  it('lists only three related lines, and formats the time', () => {
    expect(itemLines(digest.items[0])).toEqual(['반도체 수출이 늘었다', 'HBM 수주가 커졌다'])
    expect(formatWhen(null)).toBe('')
    expect(formatWhen(new Date().toISOString())).toMatch(/^\d{2}:\d{2}$/)
    expect(formatWhen('2025-12-13T05:05:00Z')).toMatch(/^\d{2}\.\d{2} \d{2}:\d{2}$/)
  })
})
