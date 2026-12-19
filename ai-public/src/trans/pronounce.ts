// 1.5.2: 한글 발음 가이드 — the Korean-script reading shown under a sentence
// the wearer is about to say out loud (`▶ 신 짜오↘`).
//
// The HomeLabs-style conversation app puts Japanese and Chinese into Korean
// letters so the traveller can read them off the lens. This app keeps that free:
// the reading is built here from what the free translators already returned,
// with no extra paid API.
//
//  - Vietnamese: the alphabet, including its six tones, is regular enough to be
//    read straight from the translated text. Each syllable becomes Hangul and a
//    tone arrow (↗ sắc, ↘ huyền, ↓ nặng, ↓↗ hỏi, ↗↘ ngã; level tone has none).
//  - Japanese: kana → Hangul (long vowel `-`, っ/ッ a ㅅ batchim, ん a ㄴ
//    batchim). Kanji needs a kana reading, which the AI translator supplies.
//  - Chinese: Hanyu Pinyin (supplied by the AI translator) → Hangul with the
//    four tone arrows (→ 1st, ↗ 2nd, ↓ 3rd, ↘ 4th).
//  - Other languages: whatever Hangul pronunciation the AI supplied.
//
// Pure functions only: the network calls live in mine.ts, and the formatting is
// shared with the lens and the phone card through `formatPronLine`.

/** The marker that leads the pronunciation line on the lens. */
export const PRON_PREFIX = '▶ '

/** How many characters one pronunciation line may carry (lens width is ~27). */
export const PRON_MAX_CHARS = 27

const PRON_TONE_VI: Record<string, string> = {
  '\u0301': '↗', // sắc — rising
  '\u0300': '↘', // huyền — falling
  '\u0323': '↓', // nặng — heavy, low falling
  '\u0309': '↓↗', // hỏi — dipping then rising
  '\u0303': '↗↘', // ngã — broken rising
}

// ── Hangul composition ──────────────────────────────────────────────────────

const HANGUL_BASE = 0xac00
const HANGUL_LAST = 0xd7a3

/** 19 initial consonants: ㄱ0 ㄲ1 ㄴ2 ㄷ3 ㄸ4 ㄹ5 ㅁ6 ㅂ7 ㅃ8 ㅅ9 ㅆ10 ㅇ11 ㅈ12 ㅉ13 ㅊ14 ㅋ15 ㅌ16 ㅍ17 ㅎ18 */
const INITIAL_IEUNG = 11
/** 28 final consonants: 0 none, 1 ㄱ, 4 ㄴ, 16 ㅁ, 17 ㅂ, 19 ㅅ, 21 ㅇ */
const CODA_NONE = 0
const CODA_GIYEOK = 1
const CODA_NIEUN = 4
const CODA_MIEUM = 16
const CODA_BIEUP = 17
const CODA_SIOT = 19
const CODA_IEUNG = 21

function isHangulBlock(ch: string): boolean {
  const cp = ch.codePointAt(0) ?? 0
  return cp >= HANGUL_BASE && cp <= HANGUL_LAST
}

function initialOf(ch: string): number {
  return Math.floor((ch.codePointAt(0)! - HANGUL_BASE) / 588)
}

function vowelOf(ch: string): number {
  return Math.floor(((ch.codePointAt(0)! - HANGUL_BASE) % 588) / 28)
}

function codaOf(ch: string): number {
  return (ch.codePointAt(0)! - HANGUL_BASE) % 28
}

function composeHangul(initial: number, vowel: number, coda = 0): string {
  return String.fromCodePoint(HANGUL_BASE + (initial * 21 + vowel) * 28 + coda)
}

/** Replaces the silent ㅇ of a vowel block (`아`) with a real onset (`카`). */
function withInitial(block: string, initial: number): string {
  const chars = [...block]
  if (!chars.length || !isHangulBlock(chars[0]) || initialOf(chars[0]) !== INITIAL_IEUNG) {
    return `${composeHangul(initial, 0)}${block}`
  }
  const first = chars[0]
  chars[0] = composeHangul(initial, vowelOf(first), codaOf(first))
  return chars.join('')
}

/** Adds a final consonant to the last Hangul block (`가` → `간`), if it has none. */
function withCoda(text: string, coda: number): string {
  const chars = [...text]
  for (let i = chars.length - 1; i >= 0; i--) {
    if (!isHangulBlock(chars[i])) return text
    if (codaOf(chars[i]) === CODA_NONE) {
      chars[i] = composeHangul(initialOf(chars[i]), vowelOf(chars[i]), coda)
      return chars.join('')
    }
    return text
  }
  return text
}

// ── Vietnamese ──────────────────────────────────────────────────────────────

/** Onsets, longest first; the number is the Hangul initial consonant index. */
const VI_ONSETS: readonly [string, number][] = [
  ['ngh', INITIAL_IEUNG],
  ['ch', 13],
  ['gh', 0],
  ['gi', 12],
  ['kh', 15],
  ['ng', INITIAL_IEUNG],
  ['nh', 2],
  ['ph', 17],
  ['th', 16],
  ['tr', 13],
  ['b', 7],
  ['c', 1],
  ['d', 12],
  ['đ', 3],
  ['g', 0],
  ['h', 18],
  ['k', 15],
  ['l', 5],
  ['m', 6],
  ['n', 2],
  ['p', 17],
  ['q', 1],
  ['r', 5],
  ['s', 9],
  ['t', 4],
  ['v', 7],
  ['x', 9],
  // A syllable that starts with a vowel (ăn, ơn, uống) has a silent onset.
  ['', INITIAL_IEUNG],
]

/** Vowel clusters (base letters, modifiers kept, tones stripped), longest first. */
const VI_VOWELS: readonly [string, string][] = (
  [
    ['uyê', '위에'],
    ['yêu', '이에우'],
    ['iêu', '이에우'],
    ['ươu', '으어우'],
    ['ươi', '으어이'],
    ['uôi', '우오이'],
    ['uây', '웨이'],
    ['oai', '와이'],
    ['oay', '와이'],
    ['uya', '우야'],
    ['uyu', '위우'],
    ['iê', '이에'],
    ['yê', '이에'],
    ['uô', '우오'],
    ['ươ', '으어'],
    ['ưa', '으아'],
    ['ưi', '으이'],
    ['ưu', '으우'],
    ['uâ', '우어'],
    ['uơ', '우어'],
    ['oă', '와'],
    ['uê', '웨'],
    ['ai', '아이'],
    ['ao', '아오'],
    ['au', '아우'],
    ['ay', '아이'],
    ['âu', '어우'],
    ['ây', '어이'],
    ['eo', '에오'],
    ['êu', '에우'],
    ['ia', '이아'],
    ['iu', '이우'],
    ['oa', '와'],
    ['oe', '웨'],
    ['oi', '오이'],
    ['ôi', '오이'],
    ['ơi', '어이'],
    ['ua', '우아'],
    ['ui', '우이'],
    ['uy', '위'],
    ['a', '아'],
    ['ă', '아'],
    ['â', '어'],
    ['e', '에'],
    ['ê', '에'],
    ['i', '이'],
    ['o', '오'],
    ['ô', '오'],
    ['ơ', '어'],
    ['u', '우'],
    ['ư', '으'],
    ['y', '이'],
  ] as [string, string][]
).sort((a, b) => b[0].length - a[0].length || a[0].localeCompare(b[0]))

/** Final consonants, longest first. */
const VI_CODAS: readonly [string, number][] = [
  ['ch', CODA_GIYEOK],
  ['nh', CODA_NIEUN],
  ['ng', CODA_IEUNG],
  ['c', CODA_GIYEOK],
  ['k', CODA_GIYEOK],
  ['t', CODA_SIOT],
  ['p', CODA_BIEUP],
  ['m', CODA_MIEUM],
  ['n', CODA_NIEUN],
]

interface VnParts {
  onset: string
  vowel: string
  coda: string
}

/** Reads one toneless Vietnamese syllable into onset + vowel cluster + coda. */
function splitVietnamese(base: string): VnParts | null {
  for (const [onset] of VI_ONSETS) {
    if (!base.startsWith(onset)) continue
    const rest = base.slice(onset.length)
    if (!rest) continue
    for (const [vowel] of VI_VOWELS) {
      if (!rest.startsWith(vowel)) continue
      const tail = rest.slice(vowel.length)
      if (!tail) return { onset, vowel, coda: '' }
      for (const [coda] of VI_CODAS) {
        if (tail === coda) return { onset, vowel, coda }
      }
    }
  }
  return null
}

/** One Vietnamese syllable → Hangul + tone arrow (`chào` → `짜오↘`). */
export function vietnameseSyllable(syllable: string): string {
  const nfd = syllable.normalize('NFD')
  let arrow = ''
  let stripped = ''
  for (const ch of nfd) {
    const tone = PRON_TONE_VI[ch]
    if (tone) {
      arrow = tone
      continue
    }
    stripped += ch
  }
  const base = stripped.normalize('NFC').toLowerCase()
  const parts = splitVietnamese(base)
  if (!parts) return syllable
  const vowelBlock = VI_VOWELS.find(([v]) => v === parts.vowel)?.[1]
  if (!vowelBlock) return syllable
  const onsetIndex = VI_ONSETS.find(([o]) => o === parts.onset)?.[1] ?? INITIAL_IEUNG
  let out = withInitial(vowelBlock, onsetIndex)
  if (parts.coda) {
    const coda = VI_CODAS.find(([c]) => c === parts.coda)?.[1]
    if (coda !== undefined) out = withCoda(out, coda)
  }
  return `${out}${arrow}`
}

/** Vietnamese sentence → Korean reading with tone arrows. */
export function vietnameseToHangul(text: string): string {
  return text
    .split(/\s+/)
    .map((word) => {
      if (!word) return ''
      const m = /^([^\p{L}]*)(.*?)([^\p{L}]*)$/u.exec(word)
      if (!m || !m[2]) return word
      const pieces = m[2].split(/([-–])/).map((piece) => {
        if (piece === '-' || piece === '–') return ' '
        if (!/\p{L}/u.test(piece)) return piece
        return vietnameseSyllable(piece)
      })
      return `${m[1]}${pieces.join('')}${m[3]}`
    })
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
}

// ── Japanese (kana → Hangul) ────────────────────────────────────────────────

interface KanaInfo {
  hangul: string
  vowel: string
}

function kanaTable(): Map<string, KanaInfo> {
  const map = new Map<string, KanaInfo>()
  const add = (kana: string, hangul: string, vowel: string) => map.set(kana, { hangul, vowel })
  const rows: [string, string, string[]][] = [
    ['', 'あいうえお', ['아', '이', '우', '에', '오']],
    ['k', 'かきくけこ', ['카', '키', '쿠', '케', '코']],
    ['s', 'さしすせそ', ['사', '시', '스', '세', '소']],
    ['t', 'たちつてと', ['타', '치', '쓰', '테', '토']],
    ['n', 'なにぬねの', ['나', '니', '누', '네', '노']],
    ['h', 'はひふへほ', ['하', '히', '후', '헤', '호']],
    ['m', 'まみむめも', ['마', '미', '무', '메', '모']],
    ['y', 'やゆよ', ['야', '유', '요']],
    ['r', 'らりるれろ', ['라', '리', '루', '레', '로']],
    ['w', 'わを', ['와', '오']],
    ['g', 'がぎぐげご', ['가', '기', '구', '게', '고']],
    ['z', 'ざじずぜぞ', ['자', '지', '즈', '제', '조']],
    ['d', 'だぢづでど', ['다', '지', '즈', '데', '도']],
    ['b', 'ばびぶべぼ', ['바', '비', '부', '베', '보']],
    ['p', 'ぱぴぷぺぽ', ['파', '피', '푸', '페', '포']],
  ]
  const vowels = ['a', 'i', 'u', 'e', 'o']
  for (let r = 0; r < rows.length; r++) {
    const [, kana, hangul] = rows[r]
    // Rows whose kana do not line up with the five vowels (や行, わ行).
    const rowVowels = hangul.length === 5 ? vowels : hangul.length === 3 ? ['a', 'u', 'o'] : ['a', 'o']
    for (let i = 0; i < kana.length; i++) add(kana[i], hangul[i], rowVowels[i])
  }
  const combos: [string, string, string][] = [
    ['きゃ', '캬', 'a'],
    ['きゅ', '큐', 'u'],
    ['きょ', '쿄', 'o'],
    ['しゃ', '샤', 'a'],
    ['しゅ', '슈', 'u'],
    ['しょ', '쇼', 'o'],
    ['ちゃ', '차', 'a'],
    ['ちゅ', '추', 'u'],
    ['ちょ', '초', 'o'],
    ['にゃ', '냐', 'a'],
    ['にゅ', '뉴', 'u'],
    ['にょ', '뇨', 'o'],
    ['ひゃ', '햐', 'a'],
    ['ひゅ', '휴', 'u'],
    ['ひょ', '효', 'o'],
    ['みゃ', '먀', 'a'],
    ['みゅ', '뮤', 'u'],
    ['みょ', '묘', 'o'],
    ['りゃ', '랴', 'a'],
    ['りゅ', '류', 'u'],
    ['りょ', '료', 'o'],
    ['ぎゃ', '갸', 'a'],
    ['ぎゅ', '규', 'u'],
    ['ぎょ', '교', 'o'],
    ['じゃ', '자', 'a'],
    ['じゅ', '주', 'u'],
    ['じょ', '조', 'o'],
    ['びゃ', '뱌', 'a'],
    ['びゅ', '뷰', 'u'],
    ['びょ', '뵤', 'o'],
    ['ぴゃ', '퍄', 'a'],
    ['ぴゅ', '퓨', 'u'],
    ['ぴょ', '표', 'o'],
  ]
  for (const [kana, hangul, vowel] of combos) add(kana, hangul, vowel)
  // Small vowels after a kana read the same vowel as the kana itself.
  add('しぇ', '셰', 'e')
  add('じぇ', '제', 'e')
  add('ちぇ', '체', 'e')
  return map
}

const KANA = kanaTable()

function toHiragana(ch: string): string {
  const cp = ch.codePointAt(0) ?? 0
  // Katakana ァ..ヶ (30A1..30F6) sit 0x60 above the hiragana.
  if (cp >= 0x30a1 && cp <= 0x30f6) return String.fromCodePoint(cp - 0x60)
  return ch
}

const LONG_VOWEL_SMALL = new Set(['あ', 'い', 'う', 'え', 'お'])

/** Japanese kana → Korean reading (`ありがとう` → `아리가토-`, `がっこう` → `갓코-`). */
export function japaneseKanaToHangul(kanaInput: string): string {
  const chars = [...kanaInput.normalize('NFC')]
  let out = ''
  let lastVowel = ''
  let i = 0
  while (i < chars.length) {
    const raw = chars[i]
    const ch = toHiragana(raw)
    if (ch === 'ー' || ch === '－' || ch === '-') {
      out += '-'
      lastVowel = ''
      i++
      continue
    }
    if (ch === 'っ') {
      out = withCoda(out, CODA_SIOT)
      lastVowel = ''
      i++
      continue
    }
    if (ch === 'ん') {
      out = withCoda(out, CODA_NIEUN)
      lastVowel = ''
      i++
      continue
    }
    // A vowel-only kana right after a matching vowel is a long vowel.
    if (LONG_VOWEL_SMALL.has(ch) && isLongVowel(lastVowel, ch)) {
      out += '-'
      lastVowel = ''
      i++
      continue
    }
    const next = i + 1 < chars.length ? toHiragana(chars[i + 1]) : ''
    const pair = ch + next
    const info = KANA.get(pair) ?? KANA.get(ch)
    if (!info) {
      // Punctuation passes through as a space; anything else (kanji) cannot be
      // read here — the caller supplies a kana reading for those.
      if (/[、。，．！？!?,.\s]/.test(ch)) {
        out += /[、。，]/.test(ch) ? ' ' : ch
        lastVowel = ''
        i++
        continue
      }
      return ''
    }
    out += info.hangul
    lastVowel = info.vowel
    i += KANA.has(pair) ? 2 : 1
  }
  return out.replace(/\s+/g, ' ').trim()
}

function isLongVowel(prev: string, current: string): boolean {
  if (prev === 'o' && (current === 'う' || current === 'お')) return true
  if (prev === 'e' && (current === 'い' || current === 'え')) return true
  if (prev === 'u' && current === 'う') return true
  if (prev === 'a' && current === 'あ') return true
  if (prev === 'i' && current === 'い') return true
  return false
}

/** True when the text is written only in kana (no kanji to look up). */
export function isKanaOnly(text: string): boolean {
  const t = text.trim()
  if (!t) return false
  return /^[\u3040-\u30ffー、。，．！？!?,.\s]+$/.test(t) && /[\u3040-\u30ff]/.test(t)
}

// ── Chinese (pinyin → Hangul with tone arrows) ───────────────────────────────

const PINYIN_TONE_MARKS: Record<string, [string, string]> = {
  ā: ['a', '→'],
  á: ['a', '↗'],
  ǎ: ['a', '↓'],
  à: ['a', '↘'],
  ē: ['e', '→'],
  é: ['e', '↗'],
  ě: ['e', '↓'],
  è: ['e', '↘'],
  ī: ['i', '→'],
  í: ['i', '↗'],
  ǐ: ['i', '↓'],
  ì: ['i', '↘'],
  ō: ['o', '→'],
  ó: ['o', '↗'],
  ǒ: ['o', '↓'],
  ò: ['o', '↘'],
  ū: ['u', '→'],
  ú: ['u', '↗'],
  ǔ: ['u', '↓'],
  ù: ['u', '↘'],
  ǖ: ['v', '→'],
  ǘ: ['v', '↗'],
  ǚ: ['v', '↓'],
  ǜ: ['v', '↘'],
  ü: ['v', ''],
  ê: ['e', ''],
}

const PINYIN_TONE_ARROWS: Record<string, string> = { '1': '→', '2': '↗', '3': '↓', '4': '↘' }

const PINYIN_INITIALS: readonly [string, number][] = [
  ['zh', 12],
  ['ch', 14],
  ['sh', 9],
  ['b', 7],
  ['p', 17],
  ['m', 6],
  ['f', 17],
  ['d', 3],
  ['t', 16],
  ['n', 2],
  ['l', 5],
  ['g', 0],
  ['k', 15],
  ['h', 18],
  ['j', 12],
  ['q', 14],
  ['x', 9],
  ['r', 5],
  ['z', 12],
  ['c', 14],
  ['s', 9],
]

const PINYIN_FINALS: Record<string, string> = {
  a: '아',
  o: '오',
  e: '어',
  ai: '아이',
  ei: '에이',
  ao: '아오',
  ou: '어우',
  an: '안',
  en: '언',
  ang: '앙',
  eng: '엉',
  ong: '옹',
  er: '어',
  i: '이',
  ia: '이아',
  io: '이오',
  ie: '이에',
  iao: '이아오',
  iu: '이우',
  ian: '이엔',
  in: '인',
  iang: '이앙',
  ing: '잉',
  iong: '이옹',
  u: '우',
  ua: '우아',
  uo: '우오',
  uai: '와이',
  ui: '우이',
  uan: '우안',
  un: '운',
  uang: '우앙',
  ueng: '우엉',
  v: '위',
  ve: '위에',
  van: '위엔',
  vn: '윈',
  'ü': '위',
  'üe': '위에',
  'üan': '위엔',
  'ün': '윈',
}

/** After j/q/x/y the written `u` is really ü (`ju` → 쥐, `xue` → 쉬에). */
const PINYIN_FINALS_AFTER_J: Record<string, string> = {
  ...PINYIN_FINALS,
  u: '위',
  ue: '위에',
  uan: '위엔',
  un: '윈',
}

const PINYIN_Y: Record<string, string> = {
  '': '이',
  i: '이',
  a: '야',
  o: '요',
  e: '예',
  ai: '야이',
  ao: '야오',
  ou: '여우',
  an: '옌',
  in: '인',
  ang: '양',
  ing: '잉',
  ong: '융',
  u: '위',
  ue: '위에',
  uan: '위엔',
  un: '윈',
}

const PINYIN_W: Record<string, string> = {
  u: '우',
  a: '와',
  o: '워',
  ai: '와이',
  ei: '웨이',
  an: '완',
  en: '원',
  ang: '왕',
  eng: '웡',
}

interface PinyinSyllable {
  text: string
  arrow: string
}

interface PinyinCandidate {
  text: string
  end: number
}

/** Every syllable that can start at `sub[0]`, longest first. */
function pinyinCandidates(sub: string): PinyinCandidate[] {
  const out: PinyinCandidate[] = []
  const sortedKeys = (o: Record<string, string>) => Object.keys(o).sort((a, b) => b.length - a.length)
  if (sub.startsWith('y')) {
    for (const key of sortedKeys(PINYIN_Y)) {
      if (key && sub.slice(1, 1 + key.length) === key) out.push({ text: PINYIN_Y[key], end: 1 + key.length })
    }
  }
  if (sub.startsWith('w')) {
    for (const key of sortedKeys(PINYIN_W)) {
      if (key && sub.slice(1, 1 + key.length) === key) out.push({ text: PINYIN_W[key], end: 1 + key.length })
    }
  }
  const onsets: [string, number][] = [...PINYIN_INITIALS, ['', INITIAL_IEUNG]]
  for (const [initial, index] of onsets) {
    if (!sub.startsWith(initial)) continue
    const after = sub.slice(initial.length)
    const table = initial === 'j' || initial === 'q' || initial === 'x' ? PINYIN_FINALS_AFTER_J : PINYIN_FINALS
    for (const final of sortedKeys(table)) {
      if (!after.startsWith(final)) continue
      const hangul = initial ? withInitial(table[final], index) : table[final]
      out.push({ text: hangul, end: initial.length + final.length })
    }
  }
  return out.sort((a, b) => b.end - a.end)
}

/** Splits a toneless pinyin word into syllables by backtracking. */
function segmentPinyin(base: string, arrows: Map<number, string>): PinyinSyllable[] | null {
  const memo = new Map<number, PinyinSyllable[] | null>()
  const arrowIn = (from: number, to: number): string => {
    for (let i = from; i < to; i++) {
      const a = arrows.get(i)
      if (a) return a
    }
    return ''
  }
  const walk = (pos: number): PinyinSyllable[] | null => {
    if (pos >= base.length) return []
    if (memo.has(pos)) return memo.get(pos) ?? null
    let found: PinyinSyllable[] | null = null
    for (const cand of pinyinCandidates(base.slice(pos))) {
      const tail = walk(pos + cand.end)
      if (tail === null) continue
      found = [{ text: cand.text, arrow: arrowIn(pos, pos + cand.end) }, ...tail]
      break
    }
    memo.set(pos, found)
    return found
  }
  return walk(0)
}

/** One pinyin word (possibly several joined syllables) → Hangul + arrows. */
function pinyinWord(base: string, arrows: Map<number, string>, digits: string[]): PinyinSyllable[] | null {
  const syllables = segmentPinyin(base, arrows)
  if (!syllables) return null
  if (digits.length === syllables.length) {
    return syllables.map((s, i) => ({ ...s, arrow: s.arrow || digits[i] }))
  }
  if (digits.length === 1) {
    const last = syllables.length - 1
    syllables[last] = { ...syllables[last], arrow: syllables[last].arrow || digits[0] }
  }
  return syllables
}

/** Hanyu Pinyin → Hangul with tone arrows (`nǐ hǎo` → `니↓ 하오↓`). */
export function pinyinToHangul(pinyin: string): string {
  const words = pinyin.trim().split(/\s+/).filter(Boolean)
  if (!words.length) return ''
  const out: string[] = []
  for (const word of words) {
    const m = /^([^\p{L}0-9]*)(.*?)([^\p{L}0-9]*)$/u.exec(word)
    if (!m || !m[2]) {
      out.push(word)
      continue
    }
    const pieces: string[] = []
    for (const part of m[2].replace(/u:/gi, 'v').split("'")) {
      let base = ''
      const arrows = new Map<number, string>()
      const digits: string[] = []
      for (const raw of part.toLowerCase()) {
        const marked = PINYIN_TONE_MARKS[raw]
        if (marked) {
          if (marked[1]) arrows.set([...base].length, marked[1])
          base += marked[0]
          continue
        }
        if (raw >= '1' && raw <= '4') {
          digits.push(PINYIN_TONE_ARROWS[raw] ?? '')
          continue
        }
        if (raw === '5' || raw === '0') continue
        base += raw
      }
      if (!base || !/^[a-zv]+$/.test(base)) return ''
      const syllables = pinyinWord(base, arrows, digits)
      if (!syllables) return ''
      for (const s of syllables) pieces.push(`${s.text}${s.arrow}`)
    }
    out.push(`${m[1]}${pieces.join(' ')}${m[3]}`)
  }
  return out.join(' ').replace(/\s+/g, ' ').trim()
}

// ── Choosing the reading ────────────────────────────────────────────────────

/** Strips any marker/label an AI may have put in front of the reading. */
export function cleanAid(text: string): string {
  return String(text ?? '')
    .normalize('NFC')
    .replace(/[▶▷►]/g, ' ')
    .replace(/^(?:한글\s*발음|발음|읽기|reading|pinyin|병음)\s*[:：]?\s*/i, '')
    .replace(/[`"'“”‘’]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

const HANGUL_ONLY = /^[가-힣\s·.,!?~-]+$/

/**
 * The pronunciation line for a translation.
 * `aid` is the AI's extra reading when one was needed: kana for Japanese, pinyin
 * for Chinese, or Hangul for other languages.
 */
export function pronunciationFor(text: string, lang: string, aid = ''): string {
  const cleanText = text.trim()
  const cleanAidText = cleanAid(aid)
  if (lang === 'vi') {
    if (!cleanText) return ''
    const out = vietnameseToHangul(cleanText)
    return /[가-힣]/.test(out) ? out : ''
  }
  if (lang === 'ja') {
    const kana = cleanAidText || (isKanaOnly(cleanText) ? cleanText : '')
    if (!kana) return ''
    const out = japaneseKanaToHangul(kana)
    return /[가-힣]/.test(out) ? out : ''
  }
  if (lang === 'zh') {
    if (!cleanAidText) return ''
    const out = pinyinToHangul(cleanAidText)
    return /[가-힣]/.test(out) ? out : ''
  }
  if (!cleanAidText) return ''
  if (!/[가-힣]/.test(cleanAidText)) return ''
  return HANGUL_ONLY.test(cleanAidText) ? cleanAidText : cleanAidText
}

/** `▶ 신 짜오↘` — the line exactly as it appears on the lens. */
export function formatPronLine(pron: string): string {
  const clean = cleanAid(pron)
  if (!clean) return ''
  return `${PRON_PREFIX}${clean}`
}

/** True when the pronunciation contains only characters the lens can draw. */
export function lensSafePron(pron: string): boolean {
  return /^[가-힣0-9A-Za-z\s·.,!?~\-→↗↘↓↑←]+$/.test(pron)
}

// ── Reading the AI's two-part answer ────────────────────────────────────────

export interface RichReply {
  translation: string
  aid: string
}

function cleanTranslation(raw: string): string {
  let s = raw
    .replace(/^(?:translation|translated|번역|번역문|한국어|vietnamese|japanese|chinese)\s*[:：]\s*/i, '')
    .replace(/[`"'“”‘’]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  s = s.replace(/^[▶▷►]\s*/, '')
  return s
}

/**
 * Parses the model's answer for the wearer's Korean:
 *   `<translation> ||| <reading aid>`   (or JSON, or two lines)
 * Small free models answer in any of those shapes, so all three are read.
 */
export function parseRichReply(raw: string): RichReply {
  let s = String(raw ?? '').replace(/\r\n?/g, '\n').trim()
  if (!s) return { translation: '', aid: '' }
  s = s.replace(/<think\b[^>]*>[\s\S]*?<\/think>/gi, ' ').replace(/<think\b[^>]*>[\s\S]*$/i, ' ').trim()
  const fence = /^```[a-zA-Z]*\s*\n?([\s\S]*?)\n?```$/.exec(s)
  if (fence) s = fence[1].trim()
  // JSON answer.
  const candidates = [s]
  const start = s.indexOf('{')
  const end = s.lastIndexOf('}')
  if (start >= 0 && end > start) candidates.push(s.slice(start, end + 1))
  for (const c of candidates) {
    try {
      const o = JSON.parse(c) as Record<string, unknown>
      if (o && typeof o === 'object') {
        const tr = o.translation ?? o.translated ?? o.text ?? o.번역
        const aid = o.aid ?? o.reading ?? o.pinyin ?? o.pronunciation ?? o.pron ?? o['한글발음'] ?? o['발음']
        if (typeof tr === 'string' && tr.trim()) {
          return { translation: cleanTranslation(tr), aid: cleanAid(typeof aid === 'string' ? aid : '') }
        }
      }
    } catch {
      /* not JSON: the next shape */
    }
  }
  const bars = s.split(/\s*(?:\|\|\||\t)\s*/).map((p) => p.trim()).filter(Boolean)
  if (bars.length >= 2) {
    return { translation: cleanTranslation(bars[0]), aid: cleanAid(bars.slice(1).join(' ')) }
  }
  const lines = s.split('\n').map((l) => l.trim()).filter(Boolean)
  if (lines.length >= 2) {
    return { translation: cleanTranslation(lines[0]), aid: cleanAid(lines.slice(1).join(' ')) }
  }
  return { translation: cleanTranslation(s), aid: '' }
}
