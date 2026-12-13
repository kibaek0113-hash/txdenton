import { describe, expect, it } from 'vitest'
import {
  CATS,
  DEFAULT_RELAY,
  catInfo,
  checkRelay,
  fetchNews,
  formatWhen,
  newsProxyUrl,
  newsRelayUrl,
  normalizeRelayUrl,
  relayBase,
  summaryLines,
  ttsText,
  versionAtLeast,
  viaLabel,
  isNewsCat,
} from '../src/news'
import type { NewsItem } from '../src/rss'

function makeItem(over: Partial<NewsItem> = {}): NewsItem {
  return {
    title: '5천선 턱걸이 코스피…이번 주 AI 실적 주목',
    source: 'YTN',
    publishedAt: '2026-12-13T07:00:00.000Z',
    link: 'https://news.google.com/rss/articles/CBMiAAA',
    summary: '또다시 5천피 턱걸이\n2주 연속 검은 금요일',
    related: [],
    ...over,
  }
}

function jsonResponse(payload: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload,
    text: async () => JSON.stringify(payload),
  } as unknown as Response
}

function textResponse(body: string, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => body,
    json: async () => JSON.parse(body),
  } as unknown as Response
}

describe('카테고리', () => {
  it('네 개이고 베트남은 없다', () => {
    expect(CATS.map((c) => c.id)).toEqual(['top', 'economy', 'tech', 'society'])
    expect(CATS.map((c) => c.label)).toEqual(['주요 속보', '경제·증시', 'IT·테크', '사회'])
    expect(isNewsCat('vietnam')).toBe(false)
    expect(catInfo('economy').label).toBe('경제·증시')
  })

  it('경제·테크·사회는 구글 뉴스 토픽 피드를 쓴다', () => {
    expect(catInfo('top').feed).toContain('/rss?hl=ko&gl=KR&ceid=KR:ko')
    expect(catInfo('economy').feed).toContain('/topic/BUSINESS')
    expect(catInfo('tech').feed).toContain('/topic/TECHNOLOGY')
    expect(catInfo('society').feed).toContain('/topic/NATION')
  })
})

describe('주소 만들기', () => {
  it('붙여 넣은 /api/relay·쿼리·슬래시를 걷어 낸다', () => {
    expect(normalizeRelayUrl('https://txdenton.vercel.app/api/relay?action=news')).toBe(
      'https://txdenton.vercel.app',
    )
    expect(normalizeRelayUrl('txdenton.vercel.app/')).toBe('https://txdenton.vercel.app')
    expect(normalizeRelayUrl('javascript:alert(1)')).toBe('')
    expect(normalizeRelayUrl('')).toBe('')
  })

  it('중계 news 주소', () => {
    expect(newsRelayUrl(DEFAULT_RELAY, 'economy', 10)).toBe(
      'https://txdenton.vercel.app/api/relay?action=news&cat=economy&limit=10',
    )
    const fresh = newsRelayUrl(DEFAULT_RELAY, 'tech', 5, true)
    expect(fresh).toContain('nocache=1')
    expect(newsRelayUrl('', 'top')).toBe('')
  })

  it('저장된 주소가 비면 기본 주소', () => {
    expect(relayBase('')).toBe(DEFAULT_RELAY)
    expect(relayBase('https://mine.vercel.app/api/relay')).toBe('https://mine.vercel.app')
  })

  it('폴백은 공개 프록시로 구글 뉴스 피드를 감싼다', () => {
    const url = newsProxyUrl('society')
    expect(url.startsWith('https://api.allorigins.win/raw?url=')).toBe(true)
    expect(decodeURIComponent(url.split('url=')[1])).toContain('news.google.com')
    expect(decodeURIComponent(url.split('url=')[1])).toContain('NATION')
  })
})

describe('fetchNews', () => {
  it('중계가 주면 그대로 쓰고 via=relay', async () => {
    const calls: string[] = []
    const result = await fetchNews(DEFAULT_RELAY, 'economy', {
      fetchFn: async (url) => {
        calls.push(url)
        return jsonResponse({
          ok: true,
          cat: 'economy',
          label: '경제·증시',
          updatedAt: '2026-12-13T10:00:00.000Z',
          items: [
            {
              title: '코스피 5천선',
              source: 'YTN',
              publishedAt: '2026-12-13T07:00:00.000Z',
              link: 'https://news.google.com/rss/articles/A',
              summary: '첫 줄\n둘째 줄',
              related: [{ title: '첫 줄', source: 'YTN', link: 'x' }],
            },
          ],
        })
      },
    })
    expect(calls).toHaveLength(1)
    expect(result.ok).toBe(true)
    expect(result.via).toBe('relay')
    expect(result.items[0].title).toBe('코스피 5천선')
    expect(result.items[0].related).toHaveLength(1)
    expect(result.label).toBe('경제·증시')
  })

  it('중계의 related 가 없으면 summary 줄로 대신한다', async () => {
    const result = await fetchNews(DEFAULT_RELAY, 'top', {
      fetchFn: async () =>
        jsonResponse({
          ok: true,
          items: [{ title: 'T', link: 'L', summary: '가\n나\n다\n라' }],
        }),
    })
    expect(result.items[0].related.map((r) => r.title)).toEqual(['가', '나', '다', '라'])
    expect(result.items[0].summary).toBe('가\n나\n다\n라')
  })

  it('중계가 500 이면 공개 프록시로 한 번 더', async () => {
    const seen: string[] = []
    const xml = `<rss><channel><item><title>프록시 기사 - 한겨레</title><link>https://news.google.com/rss/articles/P</link><pubDate>Sun, 13 Dec 2026 01:00:00 GMT</pubDate><description>&lt;ol&gt;&lt;li&gt;&lt;a href="a"&gt;관련 하나&lt;/a&gt;&lt;font&gt;MBC&lt;/font&gt;&lt;/li&gt;&lt;/ol&gt;</description></item></channel></rss>`
    const result = await fetchNews(DEFAULT_RELAY, 'top', {
      fetchFn: async (url) => {
        seen.push(url)
        if (url.includes('/api/relay')) return jsonResponse({ ok: false, message: '중계 없음' }, 502)
        return textResponse(xml)
      },
    })
    expect(seen).toHaveLength(2)
    expect(seen[1].startsWith('https://api.allorigins.win')).toBe(true)
    expect(result.ok).toBe(true)
    expect(result.via).toBe('proxy')
    expect(result.items[0].title).toBe('프록시 기사')
    expect(result.items[0].source).toBe('한겨레')
    expect(result.items[0].summary).toBe('관련 하나')
  })

  it('둘 다 죽으면 이유를 담아 실패', async () => {
    const result = await fetchNews(DEFAULT_RELAY, 'top', {
      fetchFn: async () => {
        throw new Error('offline')
      },
    })
    expect(result.ok).toBe(false)
    expect(result.items).toEqual([])
    expect(result.message).toContain('중계에 연결하지 못했습니다')
    expect(result.message).toContain('대체 경로')
  })

  it('중계가 빈 목록이면 프록시로 넘어간다', async () => {
    const result = await fetchNews(DEFAULT_RELAY, 'top', {
      fetchFn: async (url) =>
        url.includes('/api/relay')
          ? jsonResponse({ ok: true, items: [] })
          : textResponse('<rss><channel></channel></rss>'),
    })
    expect(result.ok).toBe(false)
    expect(result.message).toContain('빈 목록')
  })

  it('stale 응답은 그대로 표시', async () => {
    const result = await fetchNews(DEFAULT_RELAY, 'top', {
      fetchFn: async () =>
        jsonResponse({
          ok: true,
          stale: true,
          items: [{ title: '지난 기사', link: 'L' }],
        }),
    })
    expect(result.stale).toBe(true)
    expect(viaLabel(result)).toBe('지난 목록')
  })
})

describe('checkRelay', () => {
  it('news 를 아는 버전이면 사용 가능', async () => {
    const r = await checkRelay(DEFAULT_RELAY, async () =>
      jsonResponse({ ok: true, service: 'txdenton-relay', version: '1.2.0', actions: { news: '…', quote: '…' } }),
    )
    expect(r.ok).toBe(true)
    expect(r.message).toContain('v1.2.0')
    expect(r.message).toContain('뉴스 사용 가능')
  })

  it('health 의 limits 로도 뉴스를 알아본다', async () => {
    const r = await checkRelay(DEFAULT_RELAY, async () =>
      jsonResponse({ ok: true, version: 'garbage', limits: { newsTtlSeconds: 300 } }),
    )
    expect(r.message).toContain('뉴스 사용 가능')
  })

  it('구버전이면 알려 준다', async () => {
    const r = await checkRelay(DEFAULT_RELAY, async () =>
      jsonResponse({ ok: true, version: '1.1.2', actions: { quote: '…' }, limits: { quoteTtlSeconds: 60 } }),
    )
    expect(r.ok).toBe(true)
    expect(r.message).toContain('이 버전에는 뉴스가 없습니다')
  })

  it('판번호 비교', () => {
    expect(versionAtLeast('1.2.0', 1, 2, 0)).toBe(true)
    expect(versionAtLeast('v1.2.1', 1, 2, 0)).toBe(true)
    expect(versionAtLeast('1.1.9', 1, 2, 0)).toBe(false)
    expect(versionAtLeast('2.0.0', 1, 2, 0)).toBe(true)
    expect(versionAtLeast(undefined, 1, 2, 0)).toBe(false)
    expect(versionAtLeast('abc', 1, 2, 0)).toBe(false)
  })

  it('연결 실패는 ok:false', async () => {
    const r = await checkRelay(DEFAULT_RELAY, async () => {
      throw new Error('nope')
    })
    expect(r.ok).toBe(false)
    expect(r.message).toContain('연결하지 못했습니다')
  })
})

describe('화면 글자', () => {
  it('summaryLines 는 related 우선, 3줄까지, 중복 제거', () => {
    const item = makeItem({
      related: [
        { title: '같은 줄', source: 'A', link: '1' },
        { title: '같은  줄', source: 'B', link: '2' },
        { title: '다른 줄', source: 'C', link: '3' },
        { title: '네 번째', source: 'D', link: '4' },
      ],
    })
    expect(summaryLines(item)).toEqual(['같은 줄', '다른 줄', '네 번째'])
  })

  it('related 가 비면 summary 문자열을 쓴다', () => {
    expect(summaryLines(makeItem())).toEqual(['또다시 5천피 턱걸이', '2주 연속 검은 금요일'])
  })

  it('formatWhen: 오늘은 시:분, 다른 날은 월.일 시:분', () => {
    const now = new Date(2026, 11, 13, 22, 30)
    expect(formatWhen(new Date(2026, 11, 13, 7, 5).toISOString(), now)).toBe('07:05')
    expect(formatWhen(new Date(2026, 11, 11, 23, 9).toISOString(), now)).toBe('12.11 23:09')
    expect(formatWhen(null, now)).toBe('')
  })

  it('ttsText 는 제목·출처·3줄을 읽기 좋게 잇는다', () => {
    expect(ttsText(makeItem({ summary: '', related: [] }))).toBe(
      '5천선 턱걸이 코스피…이번 주 AI 실적 주목. YTN',
    )
    const withLines = ttsText(makeItem({
      related: [
        { title: '첫 줄', source: 'A', link: '1' },
        { title: '둘째 줄', source: 'B', link: '2' },
      ],
    }))
    expect(withLines).toContain('첫 줄. 둘째 줄')
  })
})
