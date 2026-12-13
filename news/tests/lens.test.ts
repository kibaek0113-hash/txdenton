import { describe, expect, it } from 'vitest'
import {
  LENS_TEXT_MAX,
  articleSpeech,
  articleStatus,
  buildArticleText,
  clampLensText,
  clampLines,
  listLabel,
  listLabels,
  listStatus,
  sanitizeLensText,
  truncateToWidth,
  wrap,
} from '../src/lens'
import { formatWhen } from '../src/news'
import type { NewsItem } from '../src/rss'

/** 안경 폰트 대신 글자 수를 폭으로 쓰는 가짜 자 (1글자 = 1px). */
const measure = (text: string) => text.length
const geo = { maxWidth: 60, maxLines: 9, measure }

function makeItem(over: Partial<NewsItem> = {}): NewsItem {
  return {
    title: '헌재 오늘 ‘조희대 탄핵’ 첫 회의…신속심리·완전체 재판 가능할까',
    source: '한겨레',
    publishedAt: '2026-12-13T15:17:00.000Z',
    link: 'https://news.google.com/rss/articles/CBMiAAA',
    summary: '',
    related: [],
    ...over,
  }
}

describe('sanitizeLensText', () => {
  it('안경 폰트에 없는 글자(이모지·드문 한자)를 버린다', () => {
    expect(sanitizeLensText('속보 🔥 與 의원')).toBe('속보 여 의원')
    expect(sanitizeLensText('발언 曰 있음')).toBe('발언 있음')
  })

  it('기호를 읽을 수 있는 글자로 바꾼다', () => {
    expect(sanitizeLensText('77×53cm')).toBe('77x53cm')
    expect(sanitizeLensText('32°C')).toBe('32도')
    expect(sanitizeLensText('격차 37%p→9%p')).toBe('격차 37%p->9%p')
  })

  it('한자 약칭은 읽는 소리로 (안경 폰트에 한자가 없다)', () => {
    expect(sanitizeLensText('李 대통령, 與·野 ‘중 테슬라’')).toBe('이 대통령, 여·야 ‘중 테슬라’')
    expect(sanitizeLensText('美 구글 입사')).toBe('미 구글 입사')
  })

  it('여러 칸 공백을 하나로', () => {
    expect(sanitizeLensText('가    나')).toBe('가 나')
  })
})

describe('wrap / truncate', () => {
  it('폭에 맞춰 낱말 단위로 나눈다', () => {
    expect(wrap('가나다 라마바 사아자 차카타', 8, measure)).toEqual(['가나다 라마바', '사아자 차카타'])
  })

  it('폭보다 긴 낱말은 글자 단위로 끊는다', () => {
    const lines = wrap('가'.repeat(25), 10, measure)
    expect(lines).toEqual(['가'.repeat(10), '가'.repeat(10), '가'.repeat(5)])
  })

  it('긴 제목은 …로 자른다', () => {
    const out = truncateToWidth('가'.repeat(100), 10, measure)
    expect(out).toHaveLength(10)
    expect(out.endsWith('…')).toBe(true)
  })

  it('clampLines 는 최대 줄 수까지만', () => {
    const text = '가나다 라마바 사아자 차카타 파하거 너더러 머버서 어저처 커터퍼'
    const lines = wrap(text, 8, measure)
    const kept = clampLines(text, { maxWidth: 8, maxLines: 9, measure }, 3)
    expect(lines.length).toBeGreaterThan(3)
    expect(kept).toHaveLength(3)
    expect(kept[2].endsWith('…')).toBe(true)
  })
})

describe('목록', () => {
  it('번호가 붙고, 넓으면 자른다', () => {
    const narrow = { maxWidth: 47, measure }
    const label = listLabel(
      0,
      '코스피 5천선 턱걸이…이번 주 AI 실적 등 주목, 연말 배당주와 환율까지 한 번에 보기',
      narrow,
    )
    expect(label.startsWith('1. ')).toBe(true)
    expect(measure(label)).toBeLessThanOrEqual(narrow.maxWidth)
    expect(label.endsWith('…')).toBe(true)
  })

  it('두 번째 줄은 2.', () => {
    expect(listLabel(1, '짧은 기사', geo)).toBe('2. 짧은 기사')
  })

  it('5줄만, ▶ 는 mark 일 때만(실제 안경은 OS 테두리)', () => {
    const items = Array.from({ length: 7 }, (_, i) => makeItem({ title: `기사 ${i + 1}`, link: `L${i}` }))
    const plain = listLabels(items, 2, geo, 5)
    expect(plain).toHaveLength(5)
    expect(plain.some((l) => l.includes('▶'))).toBe(false)
    const marked = listLabels(items, 2, geo, 5, true)
    expect(marked[2].startsWith('▶3. ')).toBe(true)
    expect(marked[0].startsWith('1. ')).toBe(true)
  })

  it('상태줄에 ▶ 와 번호가 보인다', () => {
    expect(listStatus('주요 속보', 1, 5)).toBe('주요 속보 · ▶2/5')
    expect(listStatus('사회', 9, 5)).toBe('사회 · ▶5/5')
  })

  it('기사 상태줄', () => {
    expect(articleStatus(1, 5)).toBe('기사 2/5 · 쓸기: 다음')
  })
})

describe('기사 본문', () => {
  const item = makeItem({
    related: [
      { title: '헌재, 오늘 재판관 전체 회의…판사 회의도 줄줄이 열린다', source: 'YTN', link: '1' },
      { title: '범여권, ‘보복 탄핵 프레임’ 반박 자료 53페이지 배포', source: 'JTBC', link: '2' },
      { title: '신속심리 가능할까…헌재 판례 다시 본다', source: 'SBS', link: '3' },
    ],
  })

  it('제목 · 핵심 3줄 · 출처를 한 덩어리로', () => {
    // 안경 폭(60)은 좁아서 한 덩어리 한도에 걸리므로 여기서는 넓은 화면으로.
    const wide = { maxWidth: 200, maxLines: 9, measure }
    const now = new Date(2026, 11, 13, 23, 0)
    const body = buildArticleText(item, undefined, wide, now)
    const lines = body.split('\n')
    expect(lines[0]).toContain('헌재 오늘')
    expect(body).toContain('· 헌재, 오늘 재판관 전체 회의')
    expect(body).toContain(`한겨레 · ${formatWhen(item.publishedAt, now)}`)
    expect(body).toContain('톡: 목록으로')
    expect(body).not.toContain('· ·')
  })

  it('한 덩어리가 안경 한도를 넘지 않는다', () => {
    const long = makeItem({ title: '아주 긴 제목 '.repeat(20) })
    // 한 덩어리 한도를 확실히 넘기는 요약(각 400자).
    const body = buildArticleText(long, ['가'.repeat(400), '나'.repeat(400), '다'.repeat(400)], geo)
    expect(body.length).toBeLessThanOrEqual(LENS_TEXT_MAX)
    expect(body.endsWith('…')).toBe(true)
    // 넘치지 않는 기사는 그대로 나간다.
    const short = buildArticleText(makeItem({ related: [{ title: '짧은 줄', source: 'M', link: '1' }] }), undefined, {
      maxWidth: 200,
      maxLines: 9,
      measure,
    })
    expect(short.endsWith('…')).toBe(false)
    expect(short).toContain('짧은 줄')
  })

  it('관련 보도가 없으면 그 사실을 적는다(지어내지 않는다)', () => {
    const body = buildArticleText(makeItem(), undefined, geo)
    expect(body).toContain('관련 보도를 받지 못했습니다')
    expect(body).toContain('원문')
  })

  it('clampLensText 는 줄바꿈 자리에서 끊는다', () => {
    const text = '가'.repeat(40) + '\n' + '나'.repeat(40) + '\n' + '다'.repeat(40)
    const cut = clampLensText(text, 90)
    expect(cut.length).toBeLessThanOrEqual(90)
    expect(cut.endsWith('…')).toBe(true)
    expect(clampLensText('짧다', 90)).toBe('짧다')
  })

  it('읽어 줄 글에는 제목·출처·3줄이 들어간다', () => {
    const speech = articleSpeech(item)
    expect(speech).toContain('헌재 오늘')
    expect(speech).toContain('한겨레')
    expect(speech).toContain('범여권')
    expect(articleSpeech(makeItem())).toContain('원문을 열어')
  })
})
