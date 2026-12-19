// Groq (OpenAI-compatible) engine: Whisper speech recognition + Llama
// translation, both on Groq's free tier. Works from anywhere a Gemini key
// cannot be used ("User location is not supported" in Vietnam).
//
// The app's whole point lives in the `language` field: only Vietnamese
// utterances are allowed onto the glasses lens. Whisper's detected language is
// checked twice — against the API answer and against the text itself — and
// broadcast filler / hallucinated noise is dropped before any translation call.

import { GROQ_CHAT_FAST as GROQ_FAST_CHAT_MODEL, GROQ_CHAT_MODEL, rankChatModels } from '../ask'
import { GROQ_BASE, GROQ_STT_MODEL, listGroqModels, rankSttModels, toWav } from '../stt'
import type { GeminiResult } from './gemini'
import { classify, isNoise, isRepetitive, looksKorean, looksVietnamese } from './classify'
import { MY_LANG, isAuto, koreanTarget, koreanTargetName, language, translatorCode } from './languages'

// The language my Korean becomes is part of what callers ask this module for;
// it lives in languages.ts so the Gemini prompt can use it without a cycle.
export { koreanTarget, koreanTargetName }

// Kept as part of this module's public surface: the noise/language rules live in
// classify.ts (the Deepgram stream needs them too) and are re-exported here so
// every caller and test that knew them by this name still works.
export { classify, isNoise, isRepetitive, looksKorean, looksVietnamese }

// 1.3.0: the endpoint, the WAV wrapper, the speech models and the model ranking
// are the ones the app already had (stt.ts, ask.ts); this module only keeps the
// translation half, so a Groq model table exists once in the whole app.
export { GROQ_BASE, GROQ_STT_MODEL, GROQ_CHAT_MODEL, GROQ_FAST_CHAT_MODEL, rankChatModels, rankSttModels }

export class GroqError extends Error {
  constructor(
    message: string,
    readonly fatal: boolean,
    /** This account cannot use the model that was asked for; another may work. */
    readonly modelMissing = false,
  ) {
    super(message)
  }
}

// Which model actually answers, per key and per requested name, so a name this
// account cannot use is tried once and never again in this session. The key
// itself is not kept in the table, only a hash of it.
const resolvedModels = new Map<string, string>()
/** Best chat model the key has been seen to offer, for the settings screen. */
const suggestedModels = new Map<string, string>()

function keyId(apiKey: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < apiKey.length; i++) {
    h ^= apiKey.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h.toString(36)
}

/** Forgets what earlier keys could use (tests and a key change). */
export function resetModelCache(): void {
  resolvedModels.clear()
  suggestedModels.clear()
}

export function cachedChatModel(apiKey: string, requested = GROQ_CHAT_MODEL): string | undefined {
  return resolvedModels.get(`${keyId(apiKey)}|chat|${requested}`)
}

/** The best chat model this key was last seen to offer, if it was looked up. */
export function suggestedChatModel(apiKey: string): string | undefined {
  return suggestedModels.get(keyId(apiKey)) || undefined
}

function rememberModel(apiKey: string, kind: 'chat' | 'stt', requested: string, working: string): void {
  if (working) resolvedModels.set(`${keyId(apiKey)}|${kind}|${requested}`, working)
}

export interface Transcription {
  text: string
  /** Language as the API named it (code or name), if it sent one. */
  language?: string
  noSpeechProb?: number
  avgLogprob?: number
}

// The answer is asked for as plain text on purpose. Groq validates a JSON mode
// answer on its own server and rejects the whole call (HTTP 400,
// `json_validate_failed`) when a small model's generation misses it, so no
// `response_format` is sent at all and the sentence itself is the reply.
//
// The prompt is deliberately two short sentences. A longer metadata prompt
// (`language: vi` / `progress: final` / `transcript: …`) made small models —
// and every reasoning model, whose tokens go to its thinking block — answer
// with an empty message, which is what left the lens on `[원문]` Vietnamese.
/**
 * One prompt for both directions; only the language the wearer's Korean becomes
 * changes with the selection. The fixed half is what keeps the answer usable on
 * a tiny lens: one short sentence, no commentary, never empty.
 */
export function chatSystem(targetLang = 'vi'): string {
  const to = koreanTargetName(targetLang)
  return `You are a translator. Translate the given text accurately into natural, idiomatic, everyday spoken Korean (해요체) for smart glasses (or natural spoken ${to} if the language is Korean). When the speech-to-text text has small typos or is a broken fragment, infer what the speaker most likely meant and translate that — do not render it word for word. Keep it to one short sentence. Output ONLY the translated sentence. Never answer with an empty message.`
}

export const CHAT_SYSTEM = chatSystem('vi')

/**
 * How the translation target is named in the user message. English only, even
 * though the wearer's screen is Korean: an English prompt keeps the model's own
 * answer in the target script (kana, Cyrillic, Arabic …) instead of nudging it
 * back toward Korean.
 */
export function translateInstruction(lang: string, targetLang = 'vi'): string {
  if (lang !== MY_LANG) return 'Translate to Korean (해요체):'
  return `Translate to ${koreanTargetName(targetLang)}:`
}

/**
 * Added on the retry when a valid transcript came back with an empty answer.
 * Small models skip short or colloquial fragments when told they may stay silent,
 * and a reasoning model can spend the whole budget on its thinking block.
 */
export const CHAT_EMPTY_REMINDER =
  'Your previous answer was empty. Translate the text above now: one short natural sentence in plain text. Never answer with an empty message.'

/** Added on the second try when Groq's own JSON validator rejected the first answer. */
export const CHAT_PLAIN_REMINDER =
  'Reminder: reply with plain text only — just the translated sentence, no JSON object, no markdown.'

export function parseTranscription(json: unknown): Transcription {
  const o = (json ?? {}) as {
    text?: unknown
    language?: unknown
    segments?: { no_speech_prob?: unknown; avg_logprob?: unknown }[]
  }
  const text = typeof o.text === 'string' ? o.text.normalize('NFC').trim() : ''
  const language = typeof o.language === 'string' ? o.language : undefined
  let noSpeechProb: number | undefined
  const seg = Array.isArray(o.segments) ? o.segments[0] : undefined
  if (seg && typeof seg.no_speech_prob === 'number') noSpeechProb = seg.no_speech_prob
  const avg = seg && typeof seg.avg_logprob === 'number' ? seg.avg_logprob : undefined
  return { text, language, noSpeechProb, avgLogprob: avg }
}

/**
 * `language` is the code the wearer listens to, sent to Whisper as a hint.
 *
 * It is left out for Vietnamese and for `auto` on purpose: in the original
 * Vietnamese mode the wearer may still say a Korean word, and forcing 'vi'
 * would turn that into garbled Vietnamese and put it on the lens. For the other
 * languages a hint is a real accuracy win on one short utterance, and it is
 * dropped again whenever Korean speech must be recognised too (both-languages
 * mode), because then the audio is not in one language.
 */
export function buildTranscriptionForm(
  wav: Uint8Array,
  model = GROQ_STT_MODEL,
  language?: string,
): FormData {
  const form = new FormData()
  const blob = new Blob([wav as unknown as BlobPart], { type: 'audio/wav' })
  form.append('file', blob, 'utterance.wav')
  form.append('model', model)
  form.append('response_format', 'verbose_json')
  form.append('temperature', '0')
  if (language) form.append('language', language)
  return form
}

/** The Whisper hint for a target language, or undefined to let it detect. */
export function sttLanguageHint(targetLang: string | undefined, allowKorean: boolean): string | undefined {
  if (allowKorean) return undefined
  if (!targetLang || isAuto(targetLang) || targetLang === 'vi') return undefined
  return language(targetLang).code
}

/** Room for a reasoning block plus the sentence, on one short utterance. */
export const MAX_CHAT_TOKENS = 1024

/**
 * Request body for `/chat/completions`. It carries no `response_format`: the model
 * is told to answer with the bare sentence, so nothing can fail Groq's JSON
 * validator. `remind` adds the plain-text rule again for the retry after one of
 * those failures.
 *
 * `_partial` is kept for callers but no longer reaches the prompt: a short
 * `progress:` metadata line was one of the things that made small models answer
 * with nothing, and a cut-off transcript translates the same way either way.
 */
export function buildChatRequest(
  original: string,
  lang: string,
  model: string,
  _partial = false,
  remind = false,
  force = false,
  targetLang = 'vi',
) {
  const messages = [
    { role: 'system', content: chatSystem(targetLang) },
    { role: 'user', content: `${translateInstruction(lang, targetLang)}\n${original}` },
  ]
  if (remind) messages.push({ role: 'system', content: CHAT_PLAIN_REMINDER })
  if (force) messages.push({ role: 'system', content: CHAT_EMPTY_REMINDER })
  // 200 tokens was not enough: a reasoning model (qwen3, gpt-oss) spends them
  // inside its thinking block and `message.content` comes back empty.
  return { model, messages, temperature: 0, max_tokens: MAX_CHAT_TOKENS }
}

/** Takes a `translation` field out of an answer that is JSON anyway, fenced or not. */
function translationFromJson(s: string): string | undefined {
  const candidates = [s]
  const start = s.indexOf('{')
  const end = s.lastIndexOf('}')
  if (start >= 0 && end > start) candidates.push(s.slice(start, end + 1))
  for (const c of candidates) {
    try {
      const o = JSON.parse(c) as { translation?: unknown } | null
      if (o && typeof o === 'object' && typeof o.translation === 'string') return o.translation
    } catch {
      /* not JSON: the next candidate, or the plain sentence */
    }
  }
  return undefined
}

/**
 * Drops a reasoning model's thinking block. Left in, `<think>…</think>` would be
 * shown on the lens as the translation; a truncated block leaves nothing.
 */
export function stripThinking(raw: string): string {
  let s = raw.replace(/<think\b[^>]*>[\s\S]*?<\/think>/gi, ' ')
  // Cut off before it closed its block: only the thinking came back.
  s = s.replace(/<think\b[^>]*>[\s\S]*$/i, ' ')
  // Some models emit the closing tag only.
  const closed = s.match(/^[\s\S]*<\/think\b[^>]*>/i)
  if (closed) s = s.slice(closed[0].length)
  return s
}

/** One sentence for the lens: no fences, no quotes, no label, no line breaks. */
export function cleanAnswer(raw: string): string {
  let s = stripThinking(raw.replace(/\r\n?/g, '\n')).trim()
  if (!s) return ''
  // ```json … ```, ``` … ```: the model wrapped its sentence anyway.
  const fence = s.match(/^```[a-zA-Z]*\s*\n?([\s\S]*?)\n?```$/)
  if (fence) s = fence[1].trim()
  const fromJson = translationFromJson(s)
  if (fromJson !== undefined) s = fromJson
  // A label the model put in front of the sentence ("translation: …").
  s = s.replace(/^(?:translation|translated|korean|vietnamese|번역)\s*[:：]\s*/i, '')
  // Straight or typographic quotes around the whole sentence.
  s = s.replace(/^["'`“”‘’\s]+|["'`“”‘’\s]+$/g, '')
  return s.replace(/\s+/g, ' ').trim()
}

export function parseChat(json: unknown): string {
  const content = (json as { choices?: { message?: { content?: unknown } }[] })?.choices?.[0]?.message
    ?.content
  const text = typeof content === 'string' ? content : ''
  return cleanAnswer(text)
}

/** The account cannot use this model name (disabled, renamed, or not granted). */
const MODEL_UNAVAILABLE =
  /model_not_found|does not exist|do not have access|no access to (this |the )?model|model_permission_blocked|decommissioned|invalid model|model[^.\n]*not found|model is not supported|unsupported model/i

/**
 * Groq's server-side JSON validator refused the model's generation. No request
 * from this app asks for JSON any more, but a proxy in front of Groq can still
 * impose the check, so an answer like this is retried once.
 */
export const JSON_VALIDATE_FAILED = /json_validate_failed|failed to validate json|failed_generation/i

export function isJsonValidateFailure(status: number, message: string): boolean {
  return status === 400 && JSON_VALIDATE_FAILED.test(message)
}

export function isModelMissing(status: number, message: string): boolean {
  if (MODEL_UNAVAILABLE.test(message)) return true
  // chat/completions and audio/transcriptions only 404 over their model name.
  return status === 404
}

export function describeGroqError(status: number, message: string): GroqError {
  // A blocked model answers 403 like a blocked key does, so read the message first.
  if (isModelMissing(status, message)) {
    return new GroqError('이 모델을 쓸 수 없습니다. 쓸 수 있는 모델로 다시 시도합니다.', false, true)
  }
  if (isJsonValidateFailure(status, message)) {
    return new GroqError('번역 모델이 번역문을 제대로 내지 못했습니다. 한 번 더 말해 주세요.', false)
  }
  if (status === 401 || status === 403 || /invalid api key|unauthorized/i.test(message)) {
    return new GroqError('Groq API 키가 올바르지 않습니다. 설정에서 키를 확인하세요.', true)
  }
  if (status === 429) {
    return new GroqError('Groq 무료 사용량 한도에 걸렸습니다. 잠시 뒤 자동으로 다시 됩니다.', false)
  }
  if (status === 413) return new GroqError('녹음이 너무 깁니다. 짧게 나눠 말해 주세요.', false)
  return new GroqError(`Groq 오류 ${status}: ${message || '알 수 없는 오류'}`, false)
}

async function readError(res: Response): Promise<string> {
  const json = (await res.json().catch(() => ({}))) as {
    error?: { message?: string; code?: unknown }
  }
  const message = json?.error?.message ?? res.statusText
  const code = typeof json?.error?.code === 'string' ? json.error.code : ''
  // The code is what names a validation failure on some responses, so keep it.
  return code && !message.includes(code) ? `${message} [${code}]` : message
}

export interface GroqOptions {
  sttModel?: string
  chatModel?: string
  /** Translate Korean speech into the target language too (both-languages mode). */
  allowKorean?: boolean
  /** This audio is still being spoken; ask for a shorter, provisional answer. */
  partial?: boolean
  /** The language the other person speaks (a catalog code, or `auto`). */
  targetLang?: string
}

export async function transcribeAudio(
  pcm: Int16Array,
  apiKey: string,
  model = GROQ_STT_MODEL,
  fetchFn: typeof fetch = fetch,
  languageHint?: string,
): Promise<Transcription> {
  const first = resolvedModels.get(`${keyId(apiKey)}|stt|${model}`) ?? model
  try {
    const t = await transcribeOnce(pcm, apiKey, first, fetchFn, languageHint)
    rememberModel(apiKey, 'stt', model, first)
    return t
  } catch (e) {
    if (!(e instanceof GroqError) || !e.modelMissing) throw e
    const next = await nextSttModel(apiKey, fetchFn, new Set([first]))
    const t = await transcribeOnce(pcm, apiKey, next, fetchFn, languageHint)
    rememberModel(apiKey, 'stt', model, next)
    return t
  }
}

async function transcribeOnce(
  pcm: Int16Array,
  apiKey: string,
  model: string,
  fetchFn: typeof fetch,
  languageHint?: string,
): Promise<Transcription> {
  let res: Response
  try {
    res = await fetchFn(`${GROQ_BASE}/audio/transcriptions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}` },
      body: buildTranscriptionForm(toWav(pcm), model, languageHint),
    })
  } catch {
    throw new GroqError('인터넷 연결을 확인하세요.', false)
  }
  if (!res.ok) throw describeGroqError(res.status, await readError(res))
  return parseTranscription(await res.json().catch(() => ({})))
}

/** Lists every model the key can see, exactly as the console shows it. */
/** Every model the key can see: the app's one lister, with this module's errors. */
export async function listModelIds(apiKey: string, fetchFn: typeof fetch = fetch): Promise<string[]> {
  try {
    return await listGroqModels(apiKey, fetchFn)
  } catch {
    throw new GroqError('인터넷 연결을 확인하세요.', false)
  }
}

const NO_CHAT_MODEL =
  'Groq에서 지금 쓸 수 있는 번역 모델이 없습니다. console.groq.com 의 모델 사용량·제한을 확인하세요.'

/** Picks the next usable chat model the key offers, skipping the ones that failed. */
async function nextChatModel(apiKey: string, fetchFn: typeof fetch, tried: Set<string>): Promise<string> {
  const ranked = rankChatModels(await listModelIds(apiKey, fetchFn))
  if (ranked[0]) suggestedModels.set(keyId(apiKey), ranked[0])
  const pick = ranked.find((m) => !tried.has(m))
  if (!pick) throw new GroqError(NO_CHAT_MODEL, true)
  return pick
}

async function nextSttModel(apiKey: string, fetchFn: typeof fetch, tried: Set<string>): Promise<string> {
  const ranked = rankSttModels(await listModelIds(apiKey, fetchFn))
  const pick = ranked.find((m) => !tried.has(m))
  if (!pick) throw new GroqError('Groq에서 쓸 수 있는 음성인식 모델을 찾지 못했습니다.', true)
  return pick
}

export async function translateText(
  text: string,
  lang: string,
  apiKey: string,
  model = GROQ_CHAT_MODEL,
  partial = false,
  fetchFn: typeof fetch = fetch,
  /** The last answer was empty: tell the model it must translate this time. */
  force = false,
  /** The other person's language: what my Korean becomes, and the prompt's target. */
  targetLang = 'vi',
): Promise<string> {
  let current = resolvedModels.get(`${keyId(apiKey)}|chat|${model}`) ?? model
  const tried = new Set<string>()
  let forceNext = force
  // One other model is worth a try; after that a working free translation
  // beats a fourth paid-tier call that may only hit the rate limit.
  let usedAlternate = false
  // A model name this account cannot use must not reach the user: swap it for
  // one the account does offer and retry, then remember the swap.
  for (let attempt = 0; attempt < 4; attempt++) {
    tried.add(current)
    try {
      const out = await translateOnce(text, lang, apiKey, current, partial, fetchFn, forceNext, targetLang)
      rememberModel(apiKey, 'chat', model, current)
      if (out) return out
      // The model answered with nothing. A snapshot is dropped by the caller
      // anyway, so only a finished sentence escalates: the same model once more
      // with the empty-answer rule spelled out, then one other model this key
      // offers, then a free public translation — and only after all of those
      // does the caller fall back to `[원문]`.
      if (partial) return ''
      if (!forceNext) {
        forceNext = true
        continue
      }
      if (usedAlternate) break
      const next = await nextUsableChatModel(apiKey, fetchFn, tried)
      if (!next) break
      current = next
      usedAlternate = true
      forceNext = true
    } catch (e) {
      if (!(e instanceof GroqError) || !e.modelMissing) throw e
      current = await nextChatModel(apiKey, fetchFn, tried)
      forceNext = true
    }
  }
  if (partial) return ''
  return translateFree(text, lang, fetchFn, targetLang)
}

/**
 * Public translations, tried in order, only after Groq answered with nothing.
 * Both are keyless GETs with a short timeout; any failure answers '' so the
 * caller can still show the transcript itself.
 */
export async function translateFree(
  text: string,
  lang: string,
  fetchFn: typeof fetch = fetch,
  targetLang = 'vi',
): Promise<string> {
  const fromGoogle = await translateWithGoogle(text, lang, fetchFn, targetLang)
  if (fromGoogle) return fromGoogle
  return translateWithMyMemory(text, lang, fetchFn, targetLang)
}

/**
 * The `sl`/`tl` pair for the keyless translators. Speech in the other person's
 * language goes to Korean; the wearer's Korean goes to the selected language
 * (English in `auto`, which both services handle best).
 */
export function freePair(lang: string, targetLang = 'vi'): { sl: string; tl: string } {
  if (lang === MY_LANG) return { sl: 'ko', tl: translatorCode(koreanTarget(targetLang)) }
  return { sl: translatorCode(lang), tl: 'ko' }
}

/**
 * Another chat model the key offers, or '' when there is none left. A failure of
 * the model list itself is not fatal here: the free translation still follows.
 */
async function nextUsableChatModel(
  apiKey: string,
  fetchFn: typeof fetch,
  tried: Set<string>,
): Promise<string> {
  try {
    const ranked = rankChatModels(await listModelIds(apiKey, fetchFn))
    return ranked.find((m) => !tried.has(m)) ?? ''
  } catch {
    return ''
  }
}

/** Free public translation used only when Groq answered with nothing. */
export const GOOGLE_TRANSLATE_URL = 'https://translate.googleapis.com/translate_a/single'
export const MYMEMORY_URL = 'https://api.mymemory.translated.net/get'
export const FREE_TRANSLATE_TIMEOUT_MS = 3000

/** Runs one keyless GET with a hard timeout; '' on any refusal. */
async function freeGet(url: string, fetchFn: typeof fetch): Promise<unknown> {
  const controller = typeof AbortController === 'function' ? new AbortController() : undefined
  const timer = controller ? setTimeout(() => controller.abort(), FREE_TRANSLATE_TIMEOUT_MS) : undefined
  try {
    const res = await fetchFn(url, controller ? { signal: controller.signal } : {})
    if (!res.ok) return null
    return await res.json().catch(() => null)
  } catch {
    return null
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/**
 * Google's `gtx` endpoint: no key, one GET, the answer as `[[["번역", …], …], …]`.
 * A blocked network (Google answers 429 "Sorry…" to many datacenter IPs), a
 * timeout or odd JSON all answer '' and the next free route is tried.
 */
export async function translateWithGoogle(
  text: string,
  lang: string,
  fetchFn: typeof fetch = fetch,
  targetLang = 'vi',
): Promise<string> {
  const q = text.trim()
  if (!q) return ''
  const { sl, tl } = freePair(lang, targetLang)
  const url = `${GOOGLE_TRANSLATE_URL}?client=gtx&sl=${sl}&tl=${tl}&dt=t&q=${encodeURIComponent(q)}`
  const json = await freeGet(url, fetchFn)
  if (!Array.isArray(json) || !Array.isArray(json[0])) return ''
  const pieces = (json[0] as unknown[])
    .map((seg) => (Array.isArray(seg) && typeof seg[0] === 'string' ? seg[0] : ''))
    .join('')
  return cleanAnswer(pieces)
}

/**
 * MyMemory answers `{ responseData: { translatedText } }`, keyless and CORS-open.
 * It is the second free route because Google's gtx endpoint answers 429 to whole
 * networks; an echoed query or its daily-quota notice is treated as no answer.
 */
export async function translateWithMyMemory(
  text: string,
  lang: string,
  fetchFn: typeof fetch = fetch,
  targetLang = 'vi',
): Promise<string> {
  const q = text.trim()
  if (!q) return ''
  const { sl, tl } = freePair(lang, targetLang)
  const pair = `${sl}|${tl}`
  const url = `${MYMEMORY_URL}?q=${encodeURIComponent(q)}&langpair=${encodeURIComponent(pair)}`
  const json = (await freeGet(url, fetchFn)) as {
    responseData?: { translatedText?: unknown }
    responseStatus?: unknown
    quotaFinished?: unknown
  } | null
  if (!json || typeof json !== 'object') return ''
  if (json.quotaFinished) return ''
  if (typeof json.responseStatus === 'number' && json.responseStatus !== 200) return ''
  const raw = json.responseData?.translatedText
  if (typeof raw !== 'string') return ''
  const out = cleanAnswer(raw)
  const low = out.toLowerCase()
  // An echo, or MyMemory's own warning text, is not a translation.
  if (!out || low === q.toLowerCase() || /my ?memory|available free translations/i.test(out)) return ''
  return out
}

async function translateOnce(
  text: string,
  lang: string,
  apiKey: string,
  model: string,
  partial: boolean,
  fetchFn: typeof fetch,
  force = false,
  targetLang = 'vi',
): Promise<string> {
  const first = await postChat(text, lang, apiKey, model, partial, fetchFn, false, force, targetLang)
  if (first.ok) return parseChat(await first.json().catch(() => ({})))
  const failure = await readError(first)
  if (!isJsonValidateFailure(first.status, failure)) throw describeGroqError(first.status, failure)
  // Groq's validator refused the generation. Nothing here asked for JSON, so the
  // whole call is repeated once with the plain-text rule spelled out again
  // instead of failing the utterance in front of the traveler.
  const retry = await postChat(text, lang, apiKey, model, partial, fetchFn, true, force, targetLang)
  if (retry.ok) return parseChat(await retry.json().catch(() => ({})))
  throw describeGroqError(retry.status, await readError(retry))
}

/** POSTs one chat/completions call; a dead connection becomes a Korean error. */
async function postChat(
  text: string,
  lang: string,
  apiKey: string,
  model: string,
  partial: boolean,
  fetchFn: typeof fetch,
  remind = false,
  force = false,
  targetLang = 'vi',
): Promise<Response> {
  try {
    return await fetchFn(`${GROQ_BASE}/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(buildChatRequest(text, lang, model, partial, remind, force, targetLang)),
    })
  } catch {
    throw new GroqError('인터넷 연결을 확인하세요.', false)
  }
}

/**
 * One utterance in, language + transcript + translation out.
 * Recognises, classifies, and only then translates — speech in a language the
 * wearer is not listening to never reaches the lens and costs no second request.
 */
export async function translateUtterance(
  pcm: Int16Array,
  apiKey: string,
  opts: GroqOptions = {},
  fetchFn: typeof fetch = fetch,
): Promise<GeminiResult> {
  const targetLang = opts.targetLang ?? 'vi'
  const stt = await transcribeAudio(
    pcm,
    apiKey,
    opts.sttModel ?? GROQ_STT_MODEL,
    fetchFn,
    sttLanguageHint(targetLang, opts.allowKorean === true),
  )
  const language = classify(stt.text, stt.language, stt.noSpeechProb, targetLang)
  const original = stt.text.trim()
  if (language === 'other') {
    // Keep recognisable but unwanted speech on the phone log only.
    return { language: 'other', original: original.slice(0, 120), translation: '' }
  }
  if (language === MY_LANG && !opts.allowKorean) return { language, original, translation: '' }
  // Snapshots use the fastest model; the finished sentence gets the accurate one.
  const chatModel = opts.partial ? GROQ_FAST_CHAT_MODEL : (opts.chatModel ?? GROQ_CHAT_MODEL)
  // translateText already reasks an empty answer (same model with the reminder,
  // then one other model, then a free public translation), so a finished
  // sentence only lands on `[원문]` when every route came back empty.
  const translation = await translateText(
    original,
    language,
    apiKey,
    chatModel,
    opts.partial ?? false,
    fetchFn,
    false,
    targetLang,
  )
  if (language !== MY_LANG && !translation) {
    // Snapshots may pass empty (the stream skips them); a finished sentence may
    // not: show the transcript itself rather than letting the lens sit at "…".
    if (opts.partial) return { language, original, translation: '' }
    return { language, original, translation: `[원문] ${original}`.slice(0, 160) }
  }
  return { language, original, translation }
}

// ── 1.5.2: my Korean → the other language, with a 한글 발음 reading aid ──────
//
// The one sentence the wearer reads off the lens is the translation; the reading
// under it (`▶ 신 짜오↘`) is built in pronounce.ts. Japanese needs a kana reading
// and Chinese a pinyin reading to get there — the Korean text alone does not
// say how a kanji or hanzi is read — so both come back from the same chat call,
// after ` ||| `, with no second request.

type ChatMessage = { role: string; content: string }

export function mineAidRule(targetLang = 'vi'): string {
  const target = koreanTarget(targetLang)
  if (target === 'ja') return 'the full hiragana reading of the Japanese sentence'
  if (target === 'zh') return 'the Hanyu Pinyin of the Chinese sentence with a tone mark on every syllable'
  return 'its pronunciation written only in Korean Hangul letters'
}

export function mineSystem(targetLang = 'vi'): string {
  const target = koreanTarget(targetLang)
  const name = koreanTargetName(targetLang)
  if (target === 'vi') {
    return `You translate Korean speech into natural, short, everyday spoken ${name} for a Korean traveller wearing smart glasses. Reply with ONLY the ${name} sentence — no quotes, no label, no notes, never an empty message.`
  }
  return `You translate Korean speech into natural, short, everyday spoken ${name} for a Korean traveller wearing smart glasses. Reply in exactly this format and nothing else: <${name} sentence> ||| <${mineAidRule(targetLang)}>. Keep names, numbers, prices and times exact. Never add commentary, notes, quotes or a label, and never answer with an empty message.`
}

export function mineUserPrompt(text: string): string {
  return `Korean speech:\n${text}`
}

export function buildMineRequest(text: string, targetLang = 'vi', model = GROQ_CHAT_MODEL) {
  const messages: ChatMessage[] = [
    { role: 'system', content: mineSystem(targetLang) },
    { role: 'user', content: mineUserPrompt(text) },
  ]
  return { model, messages, temperature: 0, max_tokens: MAX_CHAT_TOKENS }
}

/** One plain chat call with model fallback; '' when no model answered. */
async function askPlainChat(
  messagesFor: () => ChatMessage[],
  apiKey: string,
  requested: string,
  fetchFn: typeof fetch,
): Promise<string> {
  let current = resolvedModels.get(`${keyId(apiKey)}|chat|${requested}`) ?? requested
  const tried = new Set<string>()
  for (let attempt = 0; attempt < 4; attempt++) {
    tried.add(current)
    let res: Response
    try {
      res = await fetchFn(`${GROQ_BASE}/chat/completions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: current, messages: messagesFor(), temperature: 0, max_tokens: MAX_CHAT_TOKENS }),
      })
    } catch {
      throw new GroqError('인터넷 연결을 확인하세요.', false)
    }
    if (!res.ok) {
      const failure = await readError(res)
      const err = describeGroqError(res.status, failure)
      if (!err.modelMissing) throw err
      const next = await nextChatModel(apiKey, fetchFn, tried)
      if (!next) break
      current = next
      continue
    }
    const json = await res.json().catch(() => ({}))
    const content = (json as { choices?: { message?: { content?: unknown } }[] })?.choices?.[0]?.message?.content
    const out = typeof content === 'string' ? stripThinking(content).trim() : ''
    rememberModel(apiKey, 'chat', requested, current)
    if (out) return out
    const next = await nextUsableChatModel(apiKey, fetchFn, tried)
    if (!next) break
    current = next
  }
  return ''
}

/** Korean text → target sentence (+ reading aid after ` ||| ` for ja/zh/other). */
export async function translateMineChat(
  text: string,
  targetLang = 'vi',
  apiKey: string,
  model = GROQ_CHAT_MODEL,
  fetchFn: typeof fetch = fetch,
): Promise<string> {
  const clean = text.trim()
  if (!clean || !apiKey.trim()) return ''
  return askPlainChat(() => buildMineRequest(clean, targetLang, model).messages, apiKey, model, fetchFn)
}

export function readingAidSystem(targetLang = 'vi'): string {
  const target = koreanTarget(targetLang)
  if (target === 'ja') {
    return 'You give reading aids for Japanese. Reply with ONLY the full hiragana reading of the given Japanese sentence — no kanji, romaji, translation or notes.'
  }
  if (target === 'zh') {
    return 'You give reading aids for Chinese. Reply with ONLY the Hanyu Pinyin of the given Chinese sentence with a tone mark on every syllable, syllables separated by spaces — no hanzi, translation or notes.'
  }
  return `You write pronunciation guides. Reply with ONLY the pronunciation of the given ${koreanTargetName(targetLang)} sentence in Korean Hangul letters — nothing else.`
}

export function buildReadingAidRequest(text: string, targetLang = 'vi', model = GROQ_CHAT_MODEL) {
  const messages: ChatMessage[] = [
    { role: 'system', content: readingAidSystem(targetLang) },
    { role: 'user', content: text },
  ]
  return { model, messages, temperature: 0, max_tokens: MAX_CHAT_TOKENS }
}

/** Just the reading aid for a sentence already translated (kana / pinyin / Hangul). */
export async function readingAidChat(
  text: string,
  targetLang = 'vi',
  apiKey: string,
  model = GROQ_CHAT_MODEL,
  fetchFn: typeof fetch = fetch,
): Promise<string> {
  const clean = text.trim()
  if (!clean || !apiKey.trim()) return ''
  return askPlainChat(() => buildReadingAidRequest(clean, targetLang, model).messages, apiKey, model, fetchFn)
}

/** Cheap key check: lists models instead of sending audio. */
export async function checkApiKey(apiKey: string, fetchFn: typeof fetch = fetch): Promise<string> {
  if (!apiKey.trim()) throw new GroqError('API 키를 입력하세요.', true)
  const ids = await listModelIds(apiKey, fetchFn)
  const chat = rankChatModels(ids)
  const stt = rankSttModels(ids)
  // Remember what this key can use, so the first utterance translates with a
  // model the account really has instead of failing once on a blocked name.
  if (chat[0]) {
    // The settings screen names the best model this key offers, not the one the
    // snapshots borrow, so it is recorded once here.
    suggestedModels.set(keyId(apiKey), chat[0])
    rememberModel(apiKey, 'chat', GROQ_CHAT_MODEL, chat[0])
    // Snapshots stay on the fast model while the key offers it; only when it
    // does not do they borrow the best model instead.
    const fast = chat.includes(GROQ_FAST_CHAT_MODEL) ? GROQ_FAST_CHAT_MODEL : chat[0]
    rememberModel(apiKey, 'chat', GROQ_FAST_CHAT_MODEL, fast)
  }
  if (stt[0]) rememberModel(apiKey, 'stt', GROQ_STT_MODEL, stt[0])
  const parts: string[] = []
  if (stt[0]) parts.push('음성인식')
  if (chat[0]) parts.push(`번역 모델 ${chat[0]}`)
  if (!parts.length) return 'Groq 키는 정상입니다 (쓸 수 있는 모델이 없습니다)'
  return `Groq 키가 정상입니다 · ${parts.join(' + ')}`
}
