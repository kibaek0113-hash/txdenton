// 안경(576×288) 글자 다루기 — 순수 함수만.
//
// 이븐 G2 렌즈 폰트는 ASCII·한글·일부 문장부호만 그린다. 이모지·한자·화살표는
// 네모나 빈칸으로 나오므로 지운다. 대신 혼잡도 막대는 유니코드 도형 ● ○ 만 쓴다.
// (이 파일은 그 밖의 문자를 모두 지우는 안전망이다.)

export interface LensGeometry {
  /** 한 줄에 들어가는 폭(px). */
  maxWidth: number
  /** 상자에 들어가는 줄 수. */
  maxLines: number
  /** 안경 폰트 기준 폭 계산(pretext 의 getTextWidth). */
  measure: (text: string) => number
}

/** SDK TextContainerUpgrade 는 2000자, CreateStartUpPageContainer 는 1000자 — 950이면 둘 다 안전하다. */
export const LENS_TEXT_MAX = 950

// 렌즈 폰트가 아는 글자만 남긴다: 줄바꿈, ASCII, 가운뎃점, 하이픈류, CJK 문장부호,
// 한글 음절·자모, 전각 문장부호, 막대 도형 ● ○, 그리고 구분선 상자 그리기 ━ (U+2501).
const LENS_ALLOWED = /[^\n\x20-\x7E\u00B7\u2010-\u2027\u3000-\u303F\uAC00-\uD7A3\u3130-\u318F\u1100-\u11FF\uFF01-\uFF5E\u2500-\u257F\u25CF\u25CB]/g

function tidy(text: string): string {
  return text
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]*\n[ \t]*/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** 안경에 보낼 수 있는 글자만 남긴 한 덩어리. */
export function sanitizeLensText(text: string): string {
  return tidy(String(text ?? '').normalize('NFC').replace(LENS_ALLOWED, ''))
}

/** 안경 미리보기·테스트에서 쓰는 근사 폭(한글 14px, ASCII 7px). */
export function estimateWidth(text: string): number {
  let width = 0
  for (const ch of String(text ?? '')) {
    if (ch === '\n') continue
    const code = ch.codePointAt(0) ?? 0
    if (code >= 0xac00 && code <= 0xd7a3) width += 14
    else if (code >= 0x1100 && code <= 0x11ff) width += 14
    else if (code >= 0x3130 && code <= 0x318f) width += 14
    else if (code >= 0xff01 && code <= 0xff5e) width += 14
    else if (code >= 0x3000 && code <= 0x303f) width += 14
    else if (code === 0x25cf || code === 0x25cb) width += 16
    else if (code >= 0x2500 && code <= 0x257f) width += 14
    else if (ch === ' ') width += 4
    else width += 7
  }
  return width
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

/** 본문을 maxChars 로 자른다. SDK 한도를 넘기면 업그레이드가 통째로 거절돼 안경이 빈 채로 남는다. */
export function clampLensText(text: string, maxChars = LENS_TEXT_MAX): string {
  if (text.length <= maxChars) return text
  const room = Math.max(1, maxChars - 1)
  const cut = text.slice(0, room)
  const at = cut.lastIndexOf('\n')
  const kept = (at > room / 2 ? cut.slice(0, at) : cut).trimEnd()
  return `${kept}…`
}

/** 안경에 보내기 직전 거치는 마지막 관문. */
export function prepareLensText(text: string): string {
  return clampLensText(sanitizeLensText(text))
}
