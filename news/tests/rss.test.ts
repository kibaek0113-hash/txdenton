import { describe, expect, it } from 'vitest'
import {
  decodeEntities,
  parseGoogleNewsRss,
  pubDateToIso,
  relatedFromDescription,
  rssText,
  splitTitleSource,
  titleKey,
} from '../src/rss'

/** 실제 구글 뉴스 응답과 같은 모양(description 이 두 번 감싸여 온다). */
function item(opts: {
  title: string
  link?: string
  date?: string
  related?: { title: string; source: string; link?: string }[]
}) {
  const link = opts.link ?? 'https://news.google.com/rss/articles/CBMiAAA?oc=5'
  const list = (opts.related ?? [])
    .map(
      (r) =>
        `&lt;li&gt;&lt;a href="${r.link ?? 'https://news.google.com/rss/articles/CBMiBBB?oc=5'}" target="_blank"&gt;${r.title}&lt;/a&gt;&amp;nbsp;&amp;nbsp;&lt;font color="#6f6f6f"&gt;${r.source}&lt;/font&gt;&lt;/li&gt;`,
    )
    .join('')
  const description = opts.related?.length
    ? `&lt;ol&gt;${list}&lt;/ol&gt;`
    : `&lt;a href="${link}" target="_blank"&gt;${opts.title.split(' - ')[0]}&lt;/a&gt;&amp;nbsp;&amp;nbsp;&lt;font color="#6f6f6f"&gt;한겨레&lt;/font&gt;`
  return `<item><title>${opts.title}</title><link>${link}</link><guid isPermaLink="false">X1</guid><pubDate>${opts.date ?? 'Sun, 13 Dec 2026 15:17:00 GMT'}</pubDate><description>${description}</description></item>`
}

const FEED = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><rss version="2.0"><channel><title>주요 뉴스 - Google 뉴스</title><link>https://news.google.com/?hl=ko&amp;gl=KR&amp;ceid=KR:ko</link><language>ko</language>${item(
  {
    title: '헌재 오늘 ‘조희대 탄핵’ 첫 회의…신속심리 - 한겨레',
    related: [
      { title: '헌재 오늘 ‘조희대 탄핵’ 첫 회의…신속심리', source: '한겨레' },
      { title: '헌재, 오늘 재판관 전체 회의', source: 'YTN', link: 'https://news.google.com/rss/articles/CBMiCCC?oc=5' },
      { title: '범여권, ‘보복 탄핵 프레임’ 반박', source: 'JTBC' },
      { title: '네 번째 헤드라인은 잘린다', source: 'SBS' },
    ],
  },
)}${item({
  title: '이재용 아들은 중동 파병 자원, 딸은 美 구글 입사 - 이데일리',
  date: 'Sun, 13 Dec 2026 03:00:04 GMT',
})}${item({ title: '<![CDATA[삼성전자, HBM 맹추격 & 전망 - 이데일리]]>', link: 'https://news.google.com/rss/articles/CBMiDDD?oc=5' })}<item><title>링크 없는 기사 - 매체</title><link></link></item>${item(
  {
    title: '헌재 오늘 ‘조희대 탄핵’ 첫 회의…신속심리 - 한겨레',
    link: 'https://news.google.com/rss/articles/CBMiEEE?oc=5',
  },
)}</channel></rss>`

describe('decodeEntities', () => {
  it('이름·십진·십육진 엔티티를 글자로 되돌린다', () => {
    expect(decodeEntities('&amp; &lt;b&gt; &#39;q&#39; &#x2018;x&#x2019;&nbsp;끝')).toBe(
      "& <b> 'q' ‘x’ 끝",
    )
  })

  it('한 번만 푼다(두 번 감싼 description 이 한 겹 벗겨진다)', () => {
    expect(decodeEntities('&amp;lt;ol&amp;gt;')).toBe('&lt;ol&gt;')
  })

  it('알 수 없는 엔티티는 그대로 둔다', () => {
    expect(decodeEntities('&unknown; 100%')).toBe('&unknown; 100%')
  })
})

describe('splitTitleSource', () => {
  it('마지막 " - " 뒤를 출처로 뗀다', () => {
    expect(splitTitleSource('국회 - 여야 충돌…결론은 - 한겨레')).toEqual({
      title: '국회 - 여야 충돌…결론은',
      source: '한겨레',
    })
  })

  it('꼬리표가 없으면 출처를 비운다', () => {
    expect(splitTitleSource('그냥 제목')).toEqual({ title: '그냥 제목', source: '' })
  })
})

describe('pubDateToIso', () => {
  it('RFC822 날짜를 ISO 로', () => {
    expect(pubDateToIso('Sun, 13 Dec 2026 15:17:00 GMT')).toBe('2026-12-13T15:17:00.000Z')
  })

  it('이상한 값은 null', () => {
    expect(pubDateToIso('')).toBeNull()
    expect(pubDateToIso('어제')).toBeNull()
  })
})

describe('relatedFromDescription', () => {
  it('본문과 같은 제목은 빼고, 최대 3줄', () => {
    const html = `<ol><li><a href="a">같은 제목</a><font>한겨레</font></li><li><a href="b">다른 제목 1</a><font>YTN</font></li><li><a href="c">다른 제목 2</a><font>JTBC</font></li><li><a href="d">네 번째</a><font>SBS</font></li></ol>`
    const out = relatedFromDescription(html, '같은 제목')
    expect(out.map((r) => r.title)).toEqual(['다른 제목 1', '다른 제목 2', '네 번째'])
    expect(out[0]).toEqual({ title: '다른 제목 1', source: 'YTN', link: 'b' })
  })

  it('한 매체만 보도한 기사(li 없음)는 빈 배열 — 지어내지 않는다', () => {
    expect(relatedFromDescription('<a href="x">제목</a>', '제목')).toEqual([])
  })

  it('같은 줄이 두 번 오면 한 번만', () => {
    const html = '<ol><li><a href="a">제목 하나</a></li><li><a href="b">제목  하나</a></li></ol>'
    expect(relatedFromDescription(html, '본문').length).toBe(1)
  })
})

describe('parseGoogleNewsRss', () => {
  it('제목·출처·시각·링크·3줄 요약을 뽑는다', () => {
    const items = parseGoogleNewsRss(FEED, 10)
    expect(items).toHaveLength(3)
    const first = items[0]
    expect(first.title).toBe('헌재 오늘 ‘조희대 탄핵’ 첫 회의…신속심리')
    expect(first.source).toBe('한겨레')
    expect(first.publishedAt).toBe('2026-12-13T15:17:00.000Z')
    expect(first.link).toContain('news.google.com/rss/articles/')
    expect(first.related.map((r) => r.title)).toEqual([
      '헌재, 오늘 재판관 전체 회의',
      '범여권, ‘보복 탄핵 프레임’ 반박',
      '네 번째 헤드라인은 잘린다',
    ])
    expect(first.summary.split('\n')).toHaveLength(3)
  })

  it('관련 보도가 없으면 summary 는 빈 문자열이고 제목은 그대로', () => {
    const items = parseGoogleNewsRss(FEED, 10)
    const solo = items.find((i) => i.title.startsWith('이재용'))
    expect(solo).toBeTruthy()
    expect(solo?.summary).toBe('')
    expect(solo?.source).toBe('이데일리')
  })

  it('CDATA 제목의 엔티티도 풀린다', () => {
    const items = parseGoogleNewsRss(FEED, 10)
    const cdata = items.find((i) => i.title.startsWith('삼성전자'))
    expect(cdata?.title).toBe('삼성전자, HBM 맹추격 & 전망')
  })

  it('링크 없는 항목과 같은 제목이 두 번 온 항목은 버린다', () => {
    const items = parseGoogleNewsRss(FEED, 10)
    expect(items.some((i) => i.title.includes('링크 없는'))).toBe(false)
    expect(items.filter((i) => i.title.startsWith('헌재 오늘'))).toHaveLength(1)
  })

  it('limit 만큼만 준다', () => {
    expect(parseGoogleNewsRss(FEED, 2)).toHaveLength(2)
    expect(parseGoogleNewsRss('', 5)).toEqual([])
  })

  it('titleKey 는 띄어쓰기·문장부호를 무시한다', () => {
    expect(titleKey('“헌재” 오늘! 회의')).toBe(titleKey('헌재 오늘 회의'))
  })

  it('rssText 는 태그 없는 값만 다듬는다', () => {
    expect(rssText('  <![CDATA[  제목  ]]>  ')).toBe('제목')
  })
})
