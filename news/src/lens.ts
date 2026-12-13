// 안경(576×288)에 무엇을 어떻게 그리는가 — 순수 함수만.
//
// 목록 화면은 OS 의 목록 컴포넌트가 그린다(선택 테두리·쓸기 이동은 OS 몫).
// 여기서는 그 목록에 들어갈 줄("1. 제목")과 상태줄("주요 속보 · ▶2/5")을 만든다.
//
// 기사 화면은 TextContainer 하나에 **넘치는 한 덩어리**로 보낸다. 안경 펌웨어는
// 내용이 컨테이너보다 길 때만 스스로 스크롤하고 SCROLL_* 이벤트를 보내므로,
// 기사 본문은 제목·요약·출처·안내까지 붙여 한 화면을 넘기게 만든다(최대 950자).

import type { NewsItem } from './rss'
import { formatWhen, summaryLines } from './news'

export interface LensGeometry {
  maxWidth: number
  maxLines: number
  /** 이 폭 함수는 안경 폰트 기준이다(pretext 의 getTextWidth). */
  measure: (text: string) => number
}

/**
 * 한 번에 보낼 수 있는 본문 길이. SDK 의 TextContainerUpgrade 는 2000자,
 * CreateStartUpPageContainer 는 1000자를 받으므로 950 이면 두 길 모두 안전하다.
 */
export const LENS_TEXT_MAX = 950

// 안경 폰트가 아는 글자만 남긴다(이모지·한자·태국어는 네모로 그려진다).
const KOREAN_ONLY =
  /[^\n\x20-\x7E\u00B7\u2010-\u2027\u3000-\u303F\uAC00-\uD7A3\u3130-\u318F\u1100-\u11FF\uFF01-\uFF5E]/g

function tidy(text: string): string {
  return text
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]*\n[ \t]*/g, '\n')
    .trim()
}

const READABLE: [RegExp, string][] = [
  [/[\u00D7\u2715\u2716\u2A2F]/g, 'x'],
  [/[\u2103\u00B0]C?/g, '도'],
  [/[\u2192\u21D2\u2794\u279C\u279D\u27F6]/g, '->'],
  [/[\u2190\u21D0]/g, '<-'],
  [/[\u2024\u2025\u2026]{2,}/g, '…'],
  [/\u339C/g, 'mm'],
  [/\u339D/g, 'cm'],
  [/\u339E/g, 'km'],
  [/\u338F/g, 'kg'],
  [/\u3396/g, 'ml'],
  [/\u3389/g, 'kcal'],
]

/**
 * 한국 뉴스가 성(姓)·약칭으로 쓰는 한자. 안경 폰트에는 한자 글이 없어 네모로
 * 그려지므로, 읽는 소리(한글)로 바꿔 준다: "李 대통령" → "이 대통령",
 * "與·野" → "여·야", "中 테슬라" → "중 테슬라".
 */
const HANJA: [RegExp, string][] = [
  [/\u674E/g, '이'], // 李
  [/\u8207/g, '여'], // 與
  [/\u91CE/g, '야'], // 野
  [/\u5317/g, '북'], // 北
  [/\u7F8E/g, '미'], // 美
  [/\u4E2D/g, '중'], // 中
  [/\u65E5/g, '일'], // 日
  [/\u8ECD/g, '군'], // 軍
  [/\u6AA2/g, '검'], // 檢
  [/\u9751/g, '청'], // 靑
  [/\u5C39/g, '윤'], // 尹
  [/\u6587/g, '문'], // 文
  [/\u91D1/g, '김'], // 金
  [/\u6734/g, '박'], // 朴
  [/\u5D14/g, '최'], // 崔
  [/\u912D/g, '정'], // 鄭
  [/\u97D3/g, '한'], // 韓
  [/\u5B89/g, '안'], // 安
  [/\u6D2A/g, '홍'], // 洪
  [/\u6B0A/g, '권'], // 權
  [/\u9EC3/g, '황'], // 黃
  [/\u5B8B/g, '송'], // 宋
  [/\u5143/g, '원'], // 元
  [/\u6D41|\u67F3/g, '류'], // 流/柳
  [/\u9AD8/g, '고'], // 高
  [/\u5F90/g, '서'], // 徐
  [/\u6C5F/g, '강'], // 江
  [/\u7533/g, '신'], // 申
  [/\u6797/g, '임'], // 林
  [/\u5433/g, '오'], // 吳
  [/\u5357/g, '남'], // 南
]

export function sanitizeLensText(text: string): string {
  let out = String(text ?? '').normalize('NFC')
  for (const [pattern, replacement] of READABLE) out = out.replace(pattern, replacement)
  for (const [pattern, replacement] of HANJA) out = out.replace(pattern, replacement)
  return tidy(out.replace(KOREAN_ONLY, ''))
}

/** 한 문단을 폭에 맞춰 줄로 나눈다(낱말 단위, 너무 길면 글자 단위). */
export function wrap(text: string, maxWidth: number, measure: (t: string) => number): string[] {
  const lines: string[] = []
  for (const paragraph of String(text ?? '').split('\n')) {
    let line = ''
    for (const word of paragraph.split(' ')) {
      if (!word) continue
      const cand = line ? `${line} ${word}` : word
      if (measure(cand) <= maxWidth) {
        line = cand
        continue
      }
      if (line) lines.push(line)
      if (measure(word) <= maxWidth) {
        line = word
        continue
      }
      let chunk = ''
      for (const ch of word) {
        if (measure(chunk + ch) <= maxWidth) chunk += ch
        else {
          if (chunk) lines.push(chunk)
          chunk = ch
        }
      }
      line = chunk
    }
    if (line) lines.push(line)
  }
  return lines.filter(Boolean)
}

/** 폭에 안 들어가면 끝을 …로 자른 한 줄. */
export function truncateToWidth(text: string, maxWidth: number, measure: (t: string) => number): string {
  const clean = tidy(sanitizeLensText(text))
  if (measure(clean) <= maxWidth) return clean
  const chars = [...clean]
  while (chars.length) {
    chars.pop()
    const cand = `${chars.join('').trimEnd()}…`
    if (measure(cand) <= maxWidth) return cand
  }
  return '…'
}

/** 한 줄을 폭에 맞춰 자르되 여러 줄로 감는다(최대 maxLines). */
export function clampLines(text: string, geo: LensGeometry, maxLines: number): string[] {
  const lines = wrap(text, geo.maxWidth, geo.measure)
  if (lines.length <= maxLines) return lines
  const kept = lines.slice(0, maxLines)
  const last = kept.length - 1
  kept[last] = truncateToWidth(`${kept[last]}…`, geo.maxWidth, geo.measure)
  return kept
}

/**
 * 본문을 maxChars 로 자른다. 줄바꿈 자리에서 끊고 마지막 줄에 …를 붙인다.
 * (SDK 한도를 넘기면 업그레이드가 통째로 거절돼 안경이 빈 채로 남는다.)
 */
export function clampLensText(text: string, maxChars = LENS_TEXT_MAX): string {
  if (text.length <= maxChars) return text
  const room = Math.max(1, maxChars - 1)
  const cut = text.slice(0, room)
  const at = cut.lastIndexOf('\n')
  const kept = (at > room / 2 ? cut.slice(0, at) : cut).trimEnd()
  return `${kept}…`
}

/** 목록 한 줄: "2. 제목…" — 번호는 고정폭이라 정렬이 맞는다. */
export function listLabel(index: number, title: string, geo: Pick<LensGeometry, 'maxWidth' | 'measure'>): string {
  const number = `${index + 1}. `
  const room = Math.max(40, geo.maxWidth - geo.measure(number) - 6)
  return `${number}${truncateToWidth(title, room, geo.measure)}`
}

/**
 * 안경 목록에 넣을 5줄.
 *
 * `mark` 를 켜면 지금 고른 줄 앞에 ▶ 를 붙인다(폰 미리보기). 실제 안경에서는
 * 목록을 다시 그리면 OS 의 선택이 첫 줄로 돌아가므로 글자로는 표시하지 않고,
 * OS 가 그리는 선택 테두리 + 상태줄의 “▶2/5” 로 보여 준다.
 */
export function listLabels(
  items: NewsItem[],
  selected: number,
  geo: Pick<LensGeometry, 'maxWidth' | 'measure'>,
  max = 5,
  mark = false,
): string[] {
  return items.slice(0, max).map((item, i) => {
    const label = listLabel(i, item.title, geo)
    return mark && i === selected ? `▶${label}` : label
  })
}

/** 목록 화면 상태줄: "주요 속보 · ▶2/5". */
export function listStatus(catLabel: string, selected: number, count: number): string {
  const total = Math.max(1, count)
  const at = Math.min(total, Math.max(1, selected + 1))
  return tidy(`${catLabel} · ▶${at}/${total}`)
}

/** 기사 화면 상태줄: "기사 2/5 · 쓸기: 다음". */
export function articleStatus(index: number, count: number): string {
  const total = Math.max(1, count)
  return `기사 ${Math.min(total, index + 1)}/${total} · 쓸기: 다음`
}

/** 요약 줄을 "· " 로, 이어지는 줄은 글자 아래로(indent). */
function bullet(text: string, geo: LensGeometry): string[] {
  const lines = wrap(text, geo.maxWidth - geo.measure('· '), geo.measure)
  if (!lines.length) return []
  return lines.map((line, i) => (i === 0 ? `· ${line}` : `  ${line}`))
}

/**
 * 기사 하나를 안경 본문 한 덩어리로. 제목 → 핵심 3줄 → 출처·시각 → 안내.
 * 요약이 없으면(한 매체만 보도) 그 사실을 그대로 적고, 원문은 폰에서 열라고 한다.
 */
export function buildArticleText(
  item: NewsItem,
  lines: string[] = summaryLines(item),
  geo: LensGeometry,
  now: Date = new Date(),
  maxChars = LENS_TEXT_MAX,
): string {
  const blocks: string[] = []
  const title = clampLines(sanitizeLensText(item.title), geo, 3)
  if (title.length) blocks.push(title.join('\n'))

  const facts = lines.map((line) => sanitizeLensText(line)).filter(Boolean)
  if (facts.length) {
    const body: string[] = []
    for (const fact of facts) body.push(...bullet(fact, geo))
    if (body.length) blocks.push(body.join('\n'))
  } else {
    // 한 매체만 보도했거나(관련 목록 없음), 중계가 검색까지 하지 못한 경우.
    // 둘 다 사실인 말로 적고, 원문을 폰에서 열게 한다.
    blocks.push('· 관련 보도를 받지 못했습니다.\n  자세한 내용은 폰에서 원문을 열어 보세요.')
  }

  const meta = [sanitizeLensText(item.source), formatWhen(item.publishedAt, now)].filter(Boolean).join(' · ')
  if (meta) blocks.push(meta)
  blocks.push('톡: 목록으로 · 두 번 톡: 읽기')
  return clampLensText(blocks.join('\n\n'), maxChars)
}

/** 기사 하나를 이어폰으로 읽을 글(안경 본문과 같은 재료). */
export function articleSpeech(item: NewsItem, lines: string[] = summaryLines(item)): string {
  const head = [item.title, item.source].filter(Boolean).join('. ')
  if (!lines.length) return `${head}. 자세한 내용은 폰에서 원문을 열어 보세요.`
  return `${head}. ${lines.join('. ')}`
}
