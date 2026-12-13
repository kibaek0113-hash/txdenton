// 구글 뉴스 한국판 RSS 를 앱이 그리는 모양으로 바꾼다.
//
// 왜 앱에도 파서가 있나: 중계 서버(api/relay.js)가 보통 이 일을 하지만, 중계가
// 잠깐 죽었을 때를 위해 CORS 를 열어 주는 공개 프록시로 피드를 직접 받아 같은
// 모양으로 만들 수 있어야 한다. 두 길이 같은 결과를 내도록 서버와 같은 규칙을
// 쓴다(제목의 " - 출처" 분리, description 안의 관련 헤드라인, 엔티티 복원).
//
// 구글 뉴스 RSS 에는 기사 본문이 없다. description 의 <ol><li> 는 같은 사건을
// 다룬 다른 매체의 헤드라인이고, 안경의 "핵심 3줄"은 그 줄들로 채운다.

export interface NewsItem {
  /** 헤드라인 (출처 꼬리표를 뗀 것). */
  title: string
  /** 매체 이름. */
  source: string
  /** ISO 문자열, 없으면 null. */
  publishedAt: string | null
  /** 구글 뉴스 기사 링크. */
  link: string
  /** 관련 헤드라인을 줄바꿈으로 이은 것(최대 3줄). 없으면 ''. */
  summary: string
  related: { title: string; source: string; link: string }[]
}

/** 한 기사에 붙는 요약 줄 수 — 안경 화면이 3줄이다. */
export const SUMMARY_LINES = 3

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
}

/** `&amp;` `&#39;` `&#x2018;` 같은 것을 글자로 되돌린다(한 번만). */
export function decodeEntities(text: string): string {
  return String(text ?? '').replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (whole, name: string) => {
    if (name.charAt(0) === '#') {
      const hex = name.charAt(1) === 'x' || name.charAt(1) === 'X'
      const code = Number.parseInt(hex ? name.slice(2) : name.slice(1), hex ? 16 : 10)
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return whole
      try {
        return String.fromCodePoint(code)
      } catch {
        return whole
      }
    }
    const value = NAMED_ENTITIES[name.toLowerCase()]
    return value === undefined ? whole : value
  })
}

/** 제어문자와 여러 칸 공백을 한 칸으로: 안경에 줄바꿈이 엉키지 않게. */
export function tidyText(text: string): string {
  return String(text ?? '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/[\s\u00a0]+/g, ' ')
    .trim()
}

/** 제목·링크처럼 태그가 없어야 하는 값. */
export function rssText(raw: unknown): string {
  let text = String(raw ?? '')
  const cdata = /<!\[CDATA\[([\s\S]*?)\]\]>/.exec(text)
  if (cdata) text = cdata[1]
  return tidyText(decodeEntities(text))
}

/** description 은 두 번 감싸여 온다(`&lt;ol&gt;...`): 태그를 살려 두고 엔티티만 푼다. */
export function rssHtml(raw: unknown): string {
  let text = String(raw ?? '')
  const cdata = /<!\[CDATA\[([\s\S]*?)\]\]>/.exec(text)
  if (cdata) text = cdata[1]
  return decodeEntities(text)
}

function rssField(block: string, name: string): string {
  const re = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${name}>`, 'i')
  const m = re.exec(block)
  return m ? m[1] : ''
}

/** 같은 사건을 다룬 다른 매체 헤드라인을 비교할 때 쓰는 열쇠. */
export function titleKey(title: string): string {
  return String(title)
    .replace(/\s/g, '')
    .replace(/[.,'"“”‘’·…!?\[\]()<>|~-]/g, '')
    .toLowerCase()
}

/** 구글 뉴스 제목은 "제목 - 출처" 꼴이다. 마지막 ' - ' 뒤가 출처. */
export function splitTitleSource(raw: unknown): { title: string; source: string } {
  const text = rssText(raw)
  const at = text.lastIndexOf(' - ')
  const tail = at >= 0 ? text.slice(at + 3).trim() : ''
  // 출처는 짧다. 제목 안의 ' - ' ("국회 - 여야")는 꼬리표가 아니다.
  if (at >= 2 && tail && tail.length <= 30) {
    return { title: text.slice(0, at).trim(), source: tail }
  }
  return { title: text, source: '' }
}

export function pubDateToIso(raw: unknown): string | null {
  const text = rssText(raw)
  if (!text) return null
  const at = new Date(text)
  return Number.isNaN(at.getTime()) ? null : at.toISOString()
}

/**
 * description 안의 `<li>` 목록 → 관련 헤드라인(최대 SUMMARY_LINES).
 * 이야기가 한 매체만 보도했으면 구글은 `<li>` 없이 링크 하나만 주는데, 그때는
 * 빈 배열이다(지어내지 않는다).
 */
export function relatedFromDescription(
  html: string,
  mainTitle: string,
): { title: string; source: string; link: string }[] {
  const out: { title: string; source: string; link: string }[] = []
  const seen = new Set([titleKey(mainTitle)])
  const parts = String(html || '')
    .split(/<li\b[^>]*>/i)
    .slice(1)
  for (const part of parts) {
    const anchor = /<a\b[^>]*>([\s\S]*?)<\/a>/i.exec(part)
    if (!anchor) continue
    const title = tidyText(decodeEntities(anchor[1].replace(/<[^>]*>/g, ' ')))
    if (!title) continue
    const key = titleKey(title)
    if (!key || seen.has(key)) continue
    seen.add(key)
    const href = /href="([^"]+)"/i.exec(anchor[0])
    const source = /<font\b[^>]*>([\s\S]*?)<\/font>/i.exec(part)
    out.push({
      title,
      source: source ? tidyText(decodeEntities(source[1])) : '',
      link: href ? decodeEntities(href[1]) : '',
    })
    if (out.length >= SUMMARY_LINES) break
  }
  return out
}

/** RSS XML → 기사 목록(상위 limit 건). 링크가 없거나 제목이 빈 항목은 버린다. */
export function parseGoogleNewsRss(xml: string, limit = 10): NewsItem[] {
  const items: NewsItem[] = []
  const seen = new Set<string>()
  const re = /<item\b[^>]*>([\s\S]*?)<\/item>/gi
  let match: RegExpExecArray | null
  while ((match = re.exec(String(xml ?? ''))) !== null) {
    const block = match[1]
    const parsed = splitTitleSource(rssField(block, 'title'))
    if (!parsed.title) continue
    const key = titleKey(parsed.title)
    if (!key || seen.has(key)) continue
    seen.add(key)
    const link = rssText(rssField(block, 'link'))
    if (!link) continue
    const related = relatedFromDescription(rssHtml(rssField(block, 'description')), parsed.title)
    items.push({
      title: parsed.title,
      source: parsed.source || related[0]?.source || '구글 뉴스',
      publishedAt: pubDateToIso(rssField(block, 'pubDate')),
      link,
      summary: related.map((row) => row.title).join('\n'),
      related,
    })
    if (items.length >= limit) break
  }
  return items
}
