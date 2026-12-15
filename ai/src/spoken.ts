// What the earphones are handed (1.4.1).
//
// The lens and the phone card are read, so they keep their markdown, their
// links and their emoji. The ear is not: a voice reads `**`, `##`, `-`, a
// backtick, a URL or an emoji as either silence or a stream of letters, and a
// long answer read whole is a minute of walking with nothing but the phone
// talking. So the same answer goes to speech through this one pure function:
// the symbols are dropped, the links keep their words, and an answer that runs
// past a couple of sentences is cut at a sentence — never mid-word — to roughly
// the length a wearer wants in one ear.
//
// Nothing here changes what is shown: `narrationFor` and the answer card stay as
// they are, and `__STOP__` never passes through this (webhook.ts posts it as it
// is).

/** About two spoken sentences, and the length the 안경 answer is built for. */
export const SPEECH_MAX_CHARS = 180
/**
 * For a line that has to be read whole however long it is: one translated
 * sentence in the 통역 tab, where cutting the end is losing what was said.
 */
export const SPEECH_MAX_WHOLE = Number.POSITIVE_INFINITY
/**
 * The shortest cut worth making: below this, one more whole sentence is better
 * than a stump ("다낭은 지금 27도예요. 저녁에는…" keeps its first sentence).
 */
export const SPEECH_MIN_CUT = 60

/**
 * Characters a reader turns into noise or nothing at all: arrows, geometric
 * marks, dingbats, emoji (with their joiners and skin tones) and the enclosed
 * numbering that sometimes arrives from a model. ▲▼ are handled first, as
 * words, because they carry the meaning of a stock line.
 */
const SILENT_MARKS =
  /[\u2190-\u21FF\u2300-\u23FF\u2460-\u24FF\u25A0-\u25FF\u2600-\u27BF\u2B00-\u2BFF\u{1F000}-\u{1FAFF}\uFE0E}\uFE0F\u200D\u20E3\u{E0020}-\u{E007F}]/gu

/** `▲ 2.1%` reads as `상승 2.1%` rather than as nothing. */
function wordsForMarks(text: string): string {
  return text
    .replace(/▲/g, '상승 ')
    .replace(/▼/g, '하락 ')
    .replace(/[·•▪◦]/g, ', ')
}

/** Where the last finished sentence ends in `head`, or -1. */
function lastSentenceEnd(head: string): number {
  for (let i = head.length - 1; i >= 0; i -= 1) {
    if (!'。.!?'.includes(head[i])) continue
    const next = head[i + 1]
    if (next === undefined || /\s/.test(next)) return i + 1
  }
  return -1
}

/**
 * The answer as it should be read aloud: markdown, URLs, emoji and stray
 * punctuation gone, one natural run of words, cut to `maxChars` at a sentence
 * or a word boundary.
 */
export function speechText(text: string, maxChars = SPEECH_MAX_CHARS): string {
  let out = String(text ?? '')
  if (!out.trim()) return ''
  // Code is not an answer: a fenced block is skipped whole, an inline span keeps
  // the words inside its backticks.
  out = out.replace(/```[\s\S]*?```/g, ' ')
  out = out.replace(/`([^`]*)`/g, '$1')
  // A link is its label; an image is nothing to read.
  out = out.replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
  out = out.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
  out = out.replace(/(?:https?:\/\/|www\.)[^\s<>()"'「」]+/gi, ' ')
  // A tag pasted into an answer (`<b>`, `<br>`) is markup, not speech.
  out = out.replace(/<\/?[a-z][^>\n]{0,200}>/gi, ' ')
  out = wordsForMarks(out)
  // Line furniture: headings, quotes, rules, bullets, numbered lists, tables.
  out = out.replace(/^[ \t]{0,3}#{1,6}[ \t]*/gm, '')
  out = out.replace(/^[ \t]{0,3}>[ \t]?/gm, '')
  out = out.replace(/^[ \t]{0,3}([-*_])[ \t]*(\1[ \t]*){2,}$/gm, ' ')
  out = out.replace(/^[ \t]{0,3}[-*+][ \t]+/gm, '')
  out = out.replace(/^[ \t]{0,3}\d{1,2}[.)][ \t]+/gm, '')
  out = out.replace(/^[ \t]*[-:| \t]+$/gm, ' ')
  out = out.replace(/\|/g, ' ')
  // Emphasis markers. A single `_` is left alone: it is often part of a name.
  out = out.replace(/(\*\*|__|~~|\*)/g, '')
  out = out.replace(SILENT_MARKS, '')
  // One line of words, with the punctuation still doing its pausing work.
  out = out.replace(/[\t\u00A0]+/g, ' ').replace(/\s*\n\s*/g, ' ')
  out = out.replace(/\s{2,}/g, ' ')
  out = out.replace(/\s+([,.!?])/g, '$1')
  out = out.replace(/([,.!?])\1{1,}/g, '$1')
  out = out.replace(/^[\s\-–—:;,.·/\\]+/, '')
  out = out.replace(/[\s\-–—:;,·/\\]+$/, '')
  if (!out) return ''
  if (out.length <= maxChars) return out
  // Too long for one ear: keep whole sentences first, then a whole word.
  const head = out.slice(0, maxChars)
  const sentence = lastSentenceEnd(head)
  if (sentence >= SPEECH_MIN_CUT) return head.slice(0, sentence).trim()
  const space = head.lastIndexOf(' ')
  if (space >= SPEECH_MIN_CUT) return head.slice(0, space).trim()
  return head.trim()
}
