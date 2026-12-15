// 안경(576×288) 글자 다루기 — 순수 함수만.
//
// 이븐 G2 의 렌즈 폰트는 ASCII·한글·아래 문장부호만 그리고, 그 밖의 글자(이모지·한자·
// 라틴 확장)는 네모나 빈칸으로 나온다. 정류장 이름에 섞여 오는 기호를 지우고, 폭에
// 맞춰 자르는 일을 여기서만 한다.

export interface LensGeometry {
  /** 한 줄에 들어가는 폭(px). */
  maxWidth: number
  /** 상자에 들어가는 줄 수. */
  maxLines: number
  /** 안경 폰트 기준 폭 계산. */
  measure: (text: string) => number
}

/**
 * 한 번에 보낼 수 있는 본문 길이. SDK 의 TextContainerUpgrade 는 2000자,
 * CreateStartUpPageContainer 는 1000자를 받으므로 950 이면 두 길 모두 안전하다.
 */
export const LENS_TEXT_MAX = 950

// 폰트가 아는 글자만 남긴다.
const KOREAN_ONLY =
  /[^\n\x20-\x7E\u00B7\u2010-\u2027\u3000-\u303F\uAC00-\uD7A3\u3130-\u318F\u1100-\u11FF\uFF01-\uFF5E]/g

/** 라틴 확장(베트남어·중부유럽어) 글자 — 발음기호를 떼어 ASCII 로. */
const LATIN_EXT = /[\u00C0-\u024F\u1E00-\u1EFF]/g
const SPECIAL_LATIN: Record<string, string> = {
  Đ: 'D',
  đ: 'd',
  Ø: 'O',
  ø: 'o',
  Æ: 'AE',
  æ: 'ae',
  Œ: 'OE',
  œ: 'oe',
  ß: 'ss',
  Ł: 'L',
  ł: 'l',
  Þ: 'Th',
  þ: 'th',
  Ð: 'D',
  ð: 'd',
}

export function deaccentLatin(text: string): string {
  return String(text ?? '').replace(LATIN_EXT, (ch) => {
    const special = SPECIAL_LATIN[ch]
    if (special) return special
    return ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  })
}

function tidy(text: string): string {
  return text
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]*\n[ \t]*/g, '\n')
    .trim()
}

/** 글꼴이 없는 기호를 읽을 수 있는 글자로 바꾼다. */
const READABLE: [RegExp, string][] = [
  [/[\u00D7\u2715\u2716\u2A2F]/g, 'x'],
  [/[\u2103\u00B0]C?/g, '도'],
  [/[\u2024\u2025\u2026]{2,}/g, '…'],
  [/[\u339C]/g, 'mm'],
  [/[\u339D]/g, 'cm'],
  [/[\u339E]/g, 'km'],
  [/[\u338F]/g, 'kg'],
]

/** 안경에 보낼 수 있는 글자만 남긴 한 덩어리. */
export function sanitizeLensText(text: string): string {
  let out = deaccentLatin(String(text ?? '').normalize('NFC'))
  for (const [pattern, replacement] of READABLE) out = out.replace(pattern, replacement)
  return tidy(out.replace(KOREAN_ONLY, ''))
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

/** 여러 줄로 감되 maxLines 를 넘지 않게 하고, 마지막 줄을 …로 자른다. */
export function clampLines(text: string, geo: LensGeometry, maxLines: number): string[] {
  const lines = wrap(text, geo.maxWidth, geo.measure)
  if (lines.length <= maxLines) return lines
  const kept = lines.slice(0, Math.max(1, maxLines))
  const last = kept.length - 1
  kept[last] = truncateToWidth(`${kept[last]}…`, geo.maxWidth, geo.measure)
  return kept
}

/**
 * 본문을 maxChars 로 자른다. SDK 한도를 넘기면 업그레이드가 통째로 거절돼
 * 안경이 빈 채로 남는다.
 */
export function clampLensText(text: string, maxChars = LENS_TEXT_MAX): string {
  if (text.length <= maxChars) return text
  const room = Math.max(1, maxChars - 1)
  const cut = text.slice(0, room)
  const at = cut.lastIndexOf('\n')
  const kept = (at > room / 2 ? cut.slice(0, at) : cut).trimEnd()
  return `${kept}…`
}
