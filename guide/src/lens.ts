// Builds what the wearer reads on the 576×288 green lens: a title, the summary
// lines and — from 1.0.5 — the whole explanation in one overflowing
// TextContainer, so Even G2 scrolls it natively when the temple is swiped.
// Pure logic — the width function is passed in, so tests can use a fake.
//
// The firmware only scrolls text it has to: the content must be taller than the
// container. Splitting the answer into one-screen pages (1.0.4 and before) left
// nothing to scroll, so the glasses neither scrolled nor sent the SCROLL_*
// events that keep the lens up while it is read.
//
// The narration still never goes on the lens. The earphones carry the talk; the
// lens carries what can be read at a glance, and scrolls for the rest.

import type { GuideKind } from './vision'

export interface LensDoc {
  /** One line, or two when the title is long. */
  title: string
  /** Summary lines without bullet characters; the lens adds them. */
  lines: string[]
  /** The full explanation, shown after the lines when there is one. */
  detail?: string
}

export interface LensGeometry {
  maxWidth: number
  maxLines: number
  measure: (text: string) => number
}

/** A title longer than this would push every fact off the first page. */
export const MAX_TITLE_LINES = 2
/** A single fact may wrap to this many lens lines before it is trimmed. */
export const MAX_LINE_LINES = 3

// The firmware font is known for ASCII, Hangul, and the punctuation below. Any
// other character (emoji, Chinese, Thai, Latin-extended) is dropped here rather
// than drawn as a missing glyph on the hardware.
const KOREAN_ONLY =
  /[^\n\x20-\x7E\u00B7\u2010-\u2027\u3000-\u303F\uAC00-\uD7A3\u3130-\u318F\u1100-\u11FF\uFF01-\uFF5E]/g

function tidy(text: string): string {
  return text
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]*\n[ \t]*/g, '\n')
    .trim()
}

/**
 * Characters the lens font has no glyph for, written the way Korean reads them.
 * A dropped "×" once turned "77×53cm" into "7753cm" on the lens; these stand
 * in for the symbol instead of deleting it.
 */
const READABLE: [RegExp, string][] = [
  [/[\u00D7\u2715\u2716\u2A2F]/g, 'x'],
  [/[\u2103\u00B0]C?/g, '도'],
  [/\u339C/g, 'mm'],
  [/\u339D/g, 'cm'],
  [/\u339E/g, 'km'],
  [/\u338F/g, 'kg'],
  [/\u3396/g, 'ml'],
  [/\u3389/g, 'kcal'],
]

export function sanitizeLensText(text: string): string {
  let out = text.normalize('NFC')
  for (const [pattern, replacement] of READABLE) out = out.replace(pattern, replacement)
  return tidy(out.replace(KOREAN_ONLY, ''))
}

/** Splits one paragraph into lines no wider than maxWidth. */
export function wrap(text: string, maxWidth: number, measure: (t: string) => number): string[] {
  const lines: string[] = []
  for (const paragraph of text.split('\n')) {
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
      // A single word wider than the lens: break it by character.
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

const ALREADY_BULLETED = /^([·•*\-–—]|\d+[.)]\s|답\s*:)/
/** Continuation lines sit under the text, not under the bullet. */
export const HANG = '  '

/** Breaks one over-wide word into chunks that fit `width`. */
function charChunks(word: string, width: number, measure: (t: string) => number): string[] {
  const out: string[] = []
  let chunk = ''
  for (const ch of word) {
    if (measure(chunk + ch) <= width || !chunk) chunk += ch
    else {
      out.push(chunk)
      chunk = ch
    }
  }
  if (chunk) out.push(chunk)
  return out
}

/** A summary line as it appears on the lens, with a hanging indent when it wraps. */
export function bulletLines(
  text: string,
  geo: Pick<LensGeometry, 'maxWidth' | 'measure'>,
  /** How many lens lines one fact may take; Infinity keeps all of it. */
  limit = MAX_LINE_LINES,
): string[] {
  const clean = tidy(sanitizeLensText(text))
  if (!clean) return []
  // A step number or an answer keeps its own marker; everything else gets a dot.
  const prefix = ALREADY_BULLETED.test(clean) ? '' : '· '
  const lines: string[] = []
  let cur = ''
  let linePrefix = prefix
  const flush = () => {
    if (cur) lines.push(`${linePrefix}${cur}`.trimEnd())
    cur = ''
  }
  for (const word of clean.split(' ').filter(Boolean)) {
    const cand = cur ? `${cur} ${word}` : word
    if (geo.measure(linePrefix + cand) <= geo.maxWidth) {
      cur = cand
      continue
    }
    flush()
    // Everything after the first line sits under the text, past the bullet.
    linePrefix = HANG
    if (geo.measure(linePrefix + word) <= geo.maxWidth) {
      cur = word
      continue
    }
    // A word wider than the lens: fill line by line with as many characters as fit.
    let rest = word
    while (rest) {
      const room = geo.maxWidth - geo.measure(linePrefix)
      const chunk = charChunks(rest, room, geo.measure)[0] ?? ''
      if (!chunk) break
      cur = chunk
      flush()
      linePrefix = HANG
      rest = rest.slice(chunk.length)
    }
  }
  flush()
  // A fact that still runs longer than its budget is cut: the phone has the rest.
  if (lines.length > limit) {
    const kept = lines.slice(0, limit)
    const last = kept.length - 1
    let tail = kept[last]
    while (tail && geo.measure(`${tail}…`) > geo.maxWidth) {
      tail = [...tail].slice(0, -1).join('').trimEnd()
    }
    kept[last] = `${tail}…`
    return kept
  }
  return lines
}

const LEAD = /^[\s·•*\-–—]+/

/** The lens document for one answer: title, bulleted facts and the explanation. */
export function buildLensDoc(answer: {
  title: string
  summary: string[]
  detail?: string
  kind?: GuideKind
}): LensDoc {
  const title = tidy(sanitizeLensText(answer.title.replace(LEAD, '')))
  const lines = answer.summary
    .map((l) => tidy(sanitizeLensText(l.replace(LEAD, ''))))
    .filter(Boolean)
  const detail = tidy(sanitizeLensText(answer.detail ?? ''))
  // The explanation follows the short facts: the lens body scrolls now, so the
  // wearer can read on past the summary instead of finding it only on the phone.
  if (lines.length) return detail ? { title, lines, detail } : { title, lines }
  // A model that answered in prose still gets something on the lens: the first
  // sentences of its explanation become the lines (and the detail is then not
  // repeated underneath them).
  const prose = detail
    .split(/\n\s*\n/)
    .flatMap((p) => p.split(/(?<=[.!?。])\s+/))
    .map((s) => tidy(s.replace(LEAD, '')))
    .filter(Boolean)
    .slice(0, 4)
  return { title, lines: prose }
}

/**
 * The most characters one lens body may carry. The SDK's `TextContainerUpgrade`
 * accepts 2000 and `CreateStartUpPageContainer` 1000, so a body kept under 950
 * is safe on both paths (1.0.5).
 */
export const LENS_TEXT_MAX = 950

/** Cuts a body to `maxChars` at a line break, ending the last line with “…”. */
export function clampLensText(text: string, maxChars = LENS_TEXT_MAX): string {
  if (text.length <= maxChars) return text
  const room = Math.max(1, maxChars - 1)
  const cut = text.slice(0, room)
  const at = cut.lastIndexOf('\n')
  // Prefer a whole line; fall back to the raw cut for one very long line.
  const kept = (at > room / 2 ? cut.slice(0, at) : cut).trimEnd()
  return `${kept}…`
}

/**
 * The whole explanation as one lens body: the title, every summary line, then
 * the full text, each pre-wrapped to the lens width (560 px of the 576 px
 * screen once the padding is off). Sent as one piece into the TextContainer so
 * its content is taller than the container and Even G2 scrolls it itself on a
 * temple swipe (1.0.5).
 */
export function buildFullLensText(
  doc: LensDoc,
  geo: Pick<LensGeometry, 'maxWidth' | 'measure'>,
  maxChars = LENS_TEXT_MAX,
): string {
  const blocks: string[] = []
  const titleLines = doc.title ? wrap(doc.title, geo.maxWidth, geo.measure) : []
  if (titleLines.length) blocks.push(titleLines.join('\n'))
  const body: string[] = []
  for (const line of doc.lines) body.push(...bulletLines(line, geo, Number.POSITIVE_INFINITY))
  if (body.length) blocks.push(body.join('\n'))
  const detail = tidy(sanitizeLensText(doc.detail ?? ''))
  if (detail) {
    const detailLines = detail
      .split('\n')
      .flatMap((p) => wrap(p, geo.maxWidth, geo.measure))
    if (detailLines.length) blocks.push(detailLines.join('\n'))
  }
  return clampLensText(blocks.join('\n\n'), maxChars)
}

/**
 * Pages of lens text. The title opens page one; each fact stays whole on a page
 * when it can, so a tap never leaves half a sentence at the top of a page.
 */
export function lensPages(doc: LensDoc, geo: LensGeometry): string[] {
  const titleLines = doc.title ? wrap(doc.title, geo.maxWidth, geo.measure) : []
  const trimmedTitle = titleLines.slice(0, MAX_TITLE_LINES)
  if (titleLines.length > MAX_TITLE_LINES) trimmedTitle[MAX_TITLE_LINES - 1] += '…'

  const units: string[][] = []
  if (trimmedTitle.length) units.push(trimmedTitle)
  for (const line of doc.lines) {
    const bullets = bulletLines(line, geo)
    if (bullets.length) units.push(bullets)
  }
  if (!units.length) return ['']

  const pages: string[] = []
  let current: string[] = []
  const flush = () => {
    if (current.length) pages.push(current.join('\n'))
    current = []
  }
  for (const unit of units) {
    if (current.length + unit.length <= geo.maxLines) {
      current.push(...unit)
      continue
    }
    flush()
    if (unit.length <= geo.maxLines) {
      current.push(...unit)
      continue
    }
    // Longer than a whole page: fill pages and keep the remainder.
    for (let i = 0; i < unit.length; i += geo.maxLines) {
      const chunk = unit.slice(i, i + geo.maxLines)
      if (chunk.length === geo.maxLines) pages.push(chunk.join('\n'))
      else current.push(...chunk)
    }
  }
  flush()
  return pages.length ? pages : ['']
}

/** The lens page at `index`, clamped so a stale index can never blank the lens. */
export function pageText(pages: string[], index: number): string {
  if (!pages.length) return ''
  const i = ((index % pages.length) + pages.length) % pages.length
  return pages[i]
}

/** The one-line status bar: what mode, which page. */
export function lensStatus(parts: (string | undefined)[]): string {
  return parts.map((p) => tidy(sanitizeLensText(p ?? ''))).filter(Boolean).join(' · ')
}

/** Page indicator for the status bar ("2/3"), empty when there is one page. */
export function pageTag(index: number, count: number): string {
  if (count <= 1) return ''
  const i = ((index % count) + count) % count
  return `${i + 1}/${count}`
}

export const EMPTY_LENS = '무엇이든 찍어 보세요.\n안경에 해설이 뜹니다.'
