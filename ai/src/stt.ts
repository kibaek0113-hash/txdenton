// Speech to text for one recorded question.
//
// Groq Whisper (`whisper-large-v3-turbo`) is the default: it is free, needs no
// card, works from Vietnam, and reads Korean well. A saved Deepgram key is the
// alternative. With neither, the app falls back to the phone's own Web Speech
// recognition (see web-speech.ts), which needs no key at all.
//
// The audio is one WAV clip of PCM s16le mono 16 kHz — the same format the
// glasses hand over — so nothing has to be decoded on the device.

import { SAMPLE_RATE } from './recorder'

export const GROQ_BASE = 'https://api.groq.com/openai/v1'
export const GROQ_STT_MODEL = 'whisper-large-v3-turbo'
export const GROQ_STT_FALLBACK = 'whisper-large-v3'
export const DEEPGRAM_BASE = 'https://api.deepgram.com'
export const DEEPGRAM_STT_MODEL = 'nova-3'
/**
 * The wearer's language, told to both engines. Whisper is no longer left to
 * detect it: on a quiet Bluetooth clip with the language unset it drifts into
 * repeating a phrase it heard earlier ("다낭날씨 찾아줘 … 다낭날씨 찾아줘") or
 * invents one. Pinning Korean keeps it on the language the wearer actually
 * speaks, which is what stopped the repeats in 1.0.2.
 */
export const STT_LANGUAGE = 'ko'
/**
 * Words Whisper should expect from this wearer, as its `prompt` hint. The
 * recording is two or three seconds of Bluetooth audio about everyday life, so
 * the words that come up every day are exactly the ones it mishears most ("단학"
 * for "단낭", a place name, is the classic). The hint is deliberately short: a
 * long prompt invites Whisper to repeat it on a quiet clip, which is what 10.2
 * had to undo.
 *
 * 1.3.1 adds the five tab words. "통역 열어줘" said into the glasses came back as
 * "동역은 토요일에도 운영돼요" — the one word the whole interpreter tab waits for
 * was the one word Whisper had no reason to expect. A plain vocabulary list (and
 * no command phrase, which a quiet clip would echo as a command) is what keeps the
 * hint short while making those five words likely.
 *
 * 1.4.1 adds the player words. "음악 멈춰" heard as "으막 멈춰" misses the very
 * command that was meant, and the four player signals leave for MacroDroid on
 * their own. 곡 and 일시정지 are not listed: both are ordinary Korean Whisper
 * already knows, and the hint has to stay short enough that a quiet clip cannot
 * echo it back as a sentence.
 *
 * 1.4.3 takes the trip's words (다낭·쌀국수·미케비치) out of the default and puts the
 * everyday Korean ones in — weather, schedule, news, bus and subway, directions,
 * food, stocks and the exchange rate — because the wearer is no longer on that
 * trip. The five tab words and the player words stay exactly as they were.
 */
export const STT_PROMPT =
  '날씨, 일정, 뉴스, 버스, 지하철, 길찾기, 주식, 환율, 통역, 번역, 사진, 소리, 비서, 음악, 노래, 재생, 멈춰'
/** A 20-second clip uploads in a moment; this only stops a dead connection. */
export const STT_TIMEOUT_MS = 30000

export class SttError extends Error {
  constructor(
    message: string,
    /** Retrying the same request will not help (wrong key, nothing recorded). */
    readonly fatal = false,
    /** The account cannot use this model name; another may work. */
    readonly modelMissing = false,
  ) {
    super(message)
  }
}

/** Wraps PCM s16le mono 16 kHz in a WAV header. */
export function toWav(pcm: Int16Array): Uint8Array {
  const dataLen = pcm.length * 2
  const buf = new ArrayBuffer(44 + dataLen)
  const v = new DataView(buf)
  const str = (off: number, s: string) => [...s].forEach((c, i) => v.setUint8(off + i, c.charCodeAt(0)))
  str(0, 'RIFF')
  v.setUint32(4, 36 + dataLen, true)
  str(8, 'WAVE')
  str(12, 'fmt ')
  v.setUint32(16, 16, true)
  v.setUint16(20, 1, true) // PCM
  v.setUint16(22, 1, true) // mono
  v.setUint32(24, SAMPLE_RATE, true)
  v.setUint32(28, SAMPLE_RATE * 2, true)
  v.setUint16(32, 2, true)
  v.setUint16(34, 16, true)
  str(36, 'data')
  v.setUint32(40, dataLen, true)
  new Int16Array(buf, 44).set(pcm)
  return new Uint8Array(buf)
}

/** Seconds of audio in a PCM buffer, for the "too short" check. */
export function pcmSeconds(pcm: Int16Array): number {
  return pcm.length / SAMPLE_RATE
}

// ── Groq ────────────────────────────────────────────────────────────────────

/** Speech models this app would like, best first. */
const PREFERRED_STT_MODELS = [GROQ_STT_MODEL, GROQ_STT_FALLBACK]
/** English-only distil models would mishear Korean, so they are never picked. */
const ENGLISH_ONLY = /distil/i
const SPEECH_MODEL = /whisper/i

export function rankSttModels(ids: string[]): string[] {
  const usable = ids.filter((id) => !!id && SPEECH_MODEL.test(id) && !ENGLISH_ONLY.test(id))
  const preferred = PREFERRED_STT_MODELS.filter((m) => usable.includes(m))
  const rest = usable.filter((m) => !PREFERRED_STT_MODELS.includes(m)).sort()
  return [...preferred, ...rest]
}

export function buildGroqForm(
  wav: Uint8Array,
  model = GROQ_STT_MODEL,
  /** An empty string passes no language, leaving Whisper to detect it. */
  language: string | undefined = STT_LANGUAGE,
  /** An empty string sends no vocabulary hint. */
  prompt: string | undefined = STT_PROMPT,
): FormData {
  const form = new FormData()
  form.append('file', new Blob([wav as unknown as BlobPart], { type: 'audio/wav' }), 'question.wav')
  form.append('model', model)
  form.append('response_format', 'json')
  form.append('temperature', '0')
  if (language) form.append('language', language)
  if (prompt) form.append('prompt', prompt)
  return form
}

export function parseGroqTranscript(json: unknown): string {
  const text = (json as { text?: unknown })?.text
  return typeof text === 'string' ? text.normalize('NFC').trim() : ''
}

export function describeGroqSttError(status: number, message: string): SttError {
  if (status === 404 || /model_not_found|does not exist|do not have access|no access to (this |the )?model|decommissioned|invalid model/i.test(message)) {
    return new SttError('이 음성인식 모델을 쓸 수 없어요. 쓸 수 있는 모델로 다시 해 볼게요.', false, true)
  }
  if (status === 401 || status === 403 || /invalid api key|unauthorized/i.test(message)) {
    return new SttError('Groq 키가 올바르지 않아요. 설정에서 키를 확인해 주세요.', true)
  }
  if (status === 413) return new SttError('녹음이 너무 길어요. 질문을 조금 짧게 해 주세요.', false)
  if (status === 429) return new SttError('Groq 무료 사용량 한도에 걸렸어요. 조금 뒤에 다시 물어봐 주세요.', false)
  return new SttError(`음성인식 오류 ${status}: ${message || '알 수 없는 오류'}`, false)
}

async function timedFetch(
  fetchFn: typeof fetch,
  url: string,
  init: RequestInit,
  ms = STT_TIMEOUT_MS,
): Promise<Response> {
  const controller = typeof AbortController === 'function' ? new AbortController() : undefined
  const timer = controller ? setTimeout(() => controller.abort(), ms) : undefined
  try {
    return await fetchFn(url, controller ? { ...init, signal: controller.signal } : init)
  } catch (e) {
    const aborted = (e as { name?: string })?.name === 'AbortError'
    throw new SttError(aborted ? '음성인식 응답이 너무 늦어요. 다시 말해 주세요.' : '인터넷 연결을 확인해 주세요.', false)
  } finally {
    if (timer) clearTimeout(timer)
  }
}

async function readError(res: Response): Promise<string> {
  const json = (await res.json().catch(() => ({}))) as { error?: { message?: unknown } }
  const msg = json?.error?.message
  return typeof msg === 'string' && msg ? msg : res.statusText
}

export async function listGroqModels(apiKey: string, fetchFn: typeof fetch = fetch): Promise<string[]> {
  const res = await timedFetch(fetchFn, `${GROQ_BASE}/models`, {
    headers: { Authorization: `Bearer ${apiKey}` },
  })
  if (!res.ok) throw describeGroqSttError(res.status, await readError(res))
  const json = (await res.json().catch(() => ({}))) as { data?: { id?: string }[] }
  return Array.isArray(json.data) ? json.data.map((m) => m.id ?? '').filter(Boolean) : []
}

/** The best speech model this key offers, or '' when it offers none. */
export async function discoverSttModel(apiKey: string, fetchFn: typeof fetch = fetch): Promise<string> {
  try {
    return rankSttModels(await listGroqModels(apiKey, fetchFn))[0] ?? ''
  } catch {
    return ''
  }
}

async function groqOnce(
  wav: Uint8Array,
  apiKey: string,
  model: string,
  fetchFn: typeof fetch,
): Promise<string> {
  const res = await timedFetch(fetchFn, `${GROQ_BASE}/audio/transcriptions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}` },
    body: buildGroqForm(wav, model),
  })
  if (!res.ok) throw describeGroqSttError(res.status, await readError(res))
  return parseGroqTranscript(await res.json().catch(() => ({})))
}

export async function transcribeGroq(
  wav: Uint8Array,
  apiKey: string,
  model = GROQ_STT_MODEL,
  fetchFn: typeof fetch = fetch,
): Promise<string> {
  try {
    return await groqOnce(wav, apiKey, model, fetchFn)
  } catch (e) {
    if (!(e instanceof SttError) || !e.modelMissing) throw e
    const next = await discoverSttModel(apiKey, fetchFn)
    if (!next || next === model) throw e
    return groqOnce(wav, apiKey, next, fetchFn)
  }
}

// ── Deepgram ────────────────────────────────────────────────────────────────

export const DEEPGRAM_LISTEN_URL = `${DEEPGRAM_BASE}/v1/listen`
export const DEEPGRAM_PROJECTS_URL = `${DEEPGRAM_BASE}/v1/projects`

/** Query for one pre-recorded Korean question, punctuated with numbers as digits. */
export function deepgramUrl(model = DEEPGRAM_STT_MODEL): string {
  const q = new URLSearchParams({
    model,
    language: STT_LANGUAGE,
    smart_format: 'true',
    punctuate: 'true',
    filler_words: 'false',
  })
  return `${DEEPGRAM_LISTEN_URL}?${q.toString()}`
}

export function parseDeepgramTranscript(json: unknown): string {
  const alt = (
    json as {
      results?: { channels?: { alternatives?: { transcript?: unknown }[] }[] }
    }
  )?.results?.channels?.[0]?.alternatives?.[0]
  const t = alt?.transcript
  return typeof t === 'string' ? t.normalize('NFC').trim() : ''
}

export function describeDeepgramError(status: number, message: string): SttError {
  if (status === 401 || status === 403) {
    return new SttError('Deepgram 키가 올바르지 않아요. 설정에서 키를 확인해 주세요.', true)
  }
  if (status === 429) return new SttError('Deepgram 사용량 한도에 걸렸어요. 조금 뒤에 다시 물어봐 주세요.', false)
  if (status === 400) {
    return new SttError('Deepgram이 이 녹음을 읽지 못했어요. 다시 한 번 말해 주세요.', false)
  }
  return new SttError(`Deepgram 오류 ${status}: ${message || '알 수 없는 오류'}`, false)
}

export async function transcribeDeepgram(
  wav: Uint8Array,
  apiKey: string,
  model = DEEPGRAM_STT_MODEL,
  fetchFn: typeof fetch = fetch,
): Promise<string> {
  const res = await timedFetch(fetchFn, deepgramUrl(model), {
    method: 'POST',
    headers: { Authorization: `Token ${apiKey}`, 'Content-Type': 'audio/wav' },
    body: wav as unknown as BodyInit,
  })
  if (!res.ok) throw describeDeepgramError(res.status, await readError(res))
  return parseDeepgramTranscript(await res.json().catch(() => ({})))
}

/** Cheap Deepgram key check for the settings screen. */
export async function checkDeepgramKey(apiKey: string, fetchFn: typeof fetch = fetch): Promise<string> {
  const key = apiKey.trim()
  if (!key) throw new SttError('키를 입력해 주세요.', true)
  const res = await timedFetch(fetchFn, DEEPGRAM_PROJECTS_URL, {
    headers: { Authorization: `Token ${key}` },
  })
  if (!res.ok) throw describeDeepgramError(res.status, await readError(res))
  const json = (await res.json().catch(() => ({}))) as { projects?: unknown[] }
  const n = Array.isArray(json.projects) ? json.projects.length : 0
  return n ? `Deepgram 키가 정상이에요 · 프로젝트 ${n}개` : 'Deepgram 키가 정상이에요'
}

// ── Shared rules ────────────────────────────────────────────────────────────

const NO_SPEECH = /^[\[(]?(blank_?audio|silence|music|no speech|inaudible|음악|무음|박수)[\])]?$/i

/** A repeat shorter than this is a word the wearer may have said twice. */
const REPEAT_MIN_CHARS = 4
/** Only the end of a long-enough sentence is checked. */
const REPEAT_MIN_TEXT = 12

/** Letters only, so "어때?" and "어때" count as the same phrase. */
function phraseCore(s: string): string {
  return s.replace(/[\s.,!?~…"'“”‘’()\[\]]/g, '')
}

/** Drops a phrase Whisper repeated straight onto itself at the end of the text. */
function collapseTailRepeat(s: string): string {
  // k may reach past half the text: the space between the two copies sits
  // inside the later copy ("…찾아줘 다낭 날씨 찾아줘"), so the aligned pair is
  // often one character longer than half.
  const max = Math.min(60, s.length - REPEAT_MIN_CHARS)
  for (let k = max; k >= REPEAT_MIN_CHARS; k--) {
    const tail = s.slice(-k)
    const before = s.slice(-2 * k, -k)
    const core = phraseCore(tail)
    if (core.length < REPEAT_MIN_CHARS || core !== phraseCore(before)) continue
    return s.slice(0, -k).replace(/[\s.,!?~…]+$/, '')
  }
  return s
}

/**
 * Whisper's loop hallucination on near-silence: it says the last phrase again
 * and again ("다낭날씨 찾아줘 다낭날씨 찾아줘 다낭날씨 찾아줘"). The repeated tail
 * is dropped, while a sentence that merely repeats a short word ("네 네",
 * "조금만 조금만") is left exactly as it was said.
 */
export function stripTailRepetition(text: string): string {
  let s = text.replace(/\s+/g, ' ').trim()
  if (s.length < REPEAT_MIN_TEXT) return s
  for (let guard = 0; guard < 8; guard++) {
    const next = collapseTailRepeat(s)
    if (next === s) break
    s = next
  }
  return s.trim()
}

/**
 * Whisper answers a silent clip with an empty string or a bracketed sound tag.
 * Those are not a question, so the app asks the wearer to try again instead of
 * sending "[BLANK_AUDIO]" to the model.
 */
export function usableTranscript(text: string): string {
  const clean = text
    .replace(/\s+/g, ' ')
    .replace(/^[\s.,!?~…]+|[\s.,!?~…]+$/g, '')
    .trim()
  if (!clean) return ''
  if (NO_SPEECH.test(clean)) return ''
  // Whisper's hallucinated sign-offs on near-silence.
  if (/^(시청해 ?주셔서 감사합니다|구독|thank you for watching|thanks for watching)\.?$/i.test(clean)) return ''
  return stripTailRepetition(clean)
}

export const NO_SPEECH_MESSAGE = '잘 못 들었어요. 한 번만 다시 말해 주세요.'
