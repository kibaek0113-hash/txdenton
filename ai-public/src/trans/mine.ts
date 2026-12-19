// 1.5.2: the wearer's own Korean → the other person's language, with the 한글
// 발음 line (`▶ 신 짜오↘`) that the wearer reads out loud.
//
// Free routes only, reusing the keys already saved for 통역:
//  - Groq Whisper hears the Korean (about 250 ms) and one Groq chat call returns
//    the translation plus, for Japanese and Chinese, the kana/pinyin reading the
//    rule in pronounce.ts needs. No second request.
//  - With only a Gemini key, Gemini's one-shot translation reads the audio and
//    translates; a small text call fetches the kana/pinyin when the target is
//    one the rule cannot read on its own.
//  - When Groq answers with nothing, the keyless Google / MyMemory translator
//    takes over (Vietnamese is still read straight from its text).
//
// Nothing here throws for an empty network answer: the caller decides what to
// write on the lens.

import { translateUtterance as geminiTranslateUtterance } from './gemini'
import { koreanTarget } from './languages'
import { parseRichReply, pronunciationFor } from './pronounce'
import { readingAidChat, transcribeAudio, translateFree, translateMineChat } from './groq'
import type { Settings } from './settings'

const GEMINI_ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models'

/** What one spoken Korean sentence became. */
export interface KoreanSpeechResult {
  /** What the microphone heard, in Korean. */
  korean: string
  /** The other person's language. */
  translation: string
  /** Korean-script reading of `translation` (no ▶ marker). */
  pronunciation: string
}

/** True when either key that can hear Korean and translate it is saved. */
export function canSpeakKorean(s: Settings): boolean {
  return s.groqKey.trim().length > 0 || s.geminiKey.trim().length > 0
}

/**
 * Korean text → the selected language + its 한글 발음 reading.
 * `aid` is the reading the AI supplied (kana for ja, pinyin for zh, Hangul for
 * other languages); Vietnamese needs none — its rule reads the text itself.
 */
export async function translateKoreanText(
  text: string,
  s: Settings,
  fetchFn: typeof fetch = fetch,
): Promise<{ translation: string; pronunciation: string; aid: string }> {
  const clean = text.trim()
  if (!clean) return { translation: '', pronunciation: '', aid: '' }
  const target = koreanTarget(s.targetLang)
  const groqKey = s.groqKey.trim()
  let raw = ''
  if (groqKey) {
    try {
      raw = await translateMineChat(clean, s.targetLang, groqKey, s.groqChatModel, fetchFn)
    } catch {
      raw = ''
    }
  }
  let translation = ''
  let aid = ''
  if (raw) {
    const parsed = parseRichReply(raw)
    translation = parsed.translation
    aid = parsed.aid
  }
  if (!translation) {
    try {
      translation = await translateFree(clean, 'ko', fetchFn, s.targetLang)
    } catch {
      translation = ''
    }
  }
  const pronunciation = pronunciationFor(translation, target, aid)
  return { translation, pronunciation, aid }
}

/** A reading aid for a sentence already translated (kana / pinyin / Hangul). */
export async function readingAidFor(text: string, s: Settings, fetchFn: typeof fetch = fetch): Promise<string> {
  const clean = text.trim()
  if (!clean) return ''
  const target = koreanTarget(s.targetLang)
  const groqKey = s.groqKey.trim()
  if (groqKey) {
    try {
      const aid = await readingAidChat(clean, s.targetLang, groqKey, s.groqChatModel, fetchFn)
      if (aid) return aid
    } catch {
      /* the Gemini route or nothing */
    }
  }
  const geminiKey = s.geminiKey.trim()
  if (geminiKey) {
    try {
      return await geminiReadingAid(clean, target, geminiKey, s.geminiModel, fetchFn)
    } catch {
      /* nothing */
    }
  }
  return ''
}

/** One spoken Korean utterance → Korean transcript + translation + reading. */
export async function translateKoreanSpeech(
  pcm: Int16Array,
  s: Settings,
  fetchFn: typeof fetch = fetch,
): Promise<KoreanSpeechResult> {
  const target = koreanTarget(s.targetLang)
  const groqKey = s.groqKey.trim()
  if (groqKey) {
    const stt = await transcribeAudio(pcm, groqKey, s.groqSttModel, fetchFn, 'ko')
    const korean = stt.text.trim()
    if (!korean) return { korean: '', translation: '', pronunciation: '' }
    const { translation, pronunciation } = await translateKoreanText(korean, s, fetchFn)
    return { korean, translation, pronunciation }
  }
  const geminiKey = s.geminiKey.trim()
  if (geminiKey) {
    const r = await geminiTranslateUtterance(pcm, geminiKey, s.geminiModel, fetchFn, s.targetLang, true)
    const korean = r.original.trim()
    const translation = r.translation.trim()
    if (!korean) return { korean: '', translation: '', pronunciation: '' }
    let pronunciation = pronunciationFor(translation, target)
    if (!pronunciation && translation) {
      const aid = await geminiReadingAid(translation, target, geminiKey, s.geminiModel, fetchFn).catch(() => '')
      pronunciation = pronunciationFor(translation, target, aid)
    }
    return { korean, translation, pronunciation }
  }
  throw new Error('말하기 모드에는 Groq 또는 Gemini API 키가 필요해요. 아래 설정에서 키를 넣어 주세요.')
}

/** A text-only Gemini call for the kana/pinyin reading (free tier, no audio). */
async function geminiReadingAid(
  text: string,
  target: string,
  apiKey: string,
  model: string,
  fetchFn: typeof fetch = fetch,
): Promise<string> {
  const ask =
    target === 'ja'
      ? `Give the full hiragana reading of this Japanese sentence. Reply with ONLY the hiragana reading.\n${text}`
      : target === 'zh'
        ? `Give the Hanyu Pinyin of this Chinese sentence with a tone mark on every syllable. Reply with ONLY the pinyin.\n${text}`
        : `Write the pronunciation of this sentence in Korean Hangul letters only. Reply with ONLY the pronunciation.\n${text}`
  const res = await fetchFn(`${GEMINI_ENDPOINT}/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: ask }] }],
      generationConfig: { temperature: 0 },
    }),
  })
  if (!res.ok) return ''
  const json = (await res.json().catch(() => ({}))) as {
    candidates?: { content?: { parts?: { text?: string }[] } }[]
  }
  const out =
    json?.candidates?.[0]?.content?.parts
      ?.map((p) => p.text ?? '')
      .join('')
      .trim() ?? ''
  return out.split('\n')[0]?.trim() ?? ''
}
