// 🎵 An ear for the street (1.2.0): what is this song, and what is this language.
//
// The wearer taps (or says "지금 나오는 노래 뭐야"), the app records five or six
// seconds of the room — the song in a café, a Vietnamese voice at the next table
// — and answers what it heard.
//
// Two routes, in this order:
//   1) Gemini's multimodal audio input (`gemini-2.5-flash`, then the light
//      `gemini-flash-lite-latest`): the WAV goes in whole, so it can name a song,
//      a singer or a language without any transcription step.
//   2) Groq: Whisper writes down what it hears (lyrics, the foreign sentence),
//      and a Groq text model works out the song or translates the words.
//
// Numbers are not invented: the prompt makes it say plainly when it does not
// know a title, which is most of the time for background music.

import {
  GEMINI_BASE,
  GEMINI_CHAT_MODEL,
  askGroq,
  parseAnswer,
  type Answer,
} from './ask'
import type { Settings } from './settings'
import { shortPlaceName } from './weather'
import { GROQ_BASE, GROQ_STT_MODEL, buildGroqForm, describeGroqSttError, parseGroqTranscript } from './stt'

/** How long one listen lasts. Long enough for a chorus line, short enough to wait for. */
export const SOUND_SECONDS = 6
/** Anything shorter than this has nothing to recognise. */
export const SOUND_MIN_SECONDS = 2.5
export const GEMINI_AUDIO_MODEL = GEMINI_CHAT_MODEL
export const GEMINI_AUDIO_FALLBACK = 'gemini-flash-lite-latest'
export const SOUND_MAX_TOKENS = 900

export type SoundProvider = 'gemini' | 'groq'

export interface SoundAnswer extends Answer {
  provider: SoundProvider
  model: string
  /** What Whisper heard, when the Groq route was the one that answered. */
  heard?: string
}

export class SoundError extends Error {
  constructor(
    message: string,
    readonly fatal = false,
    readonly modelMissing = false,
  ) {
    super(message)
  }
}

export const NO_SOUND_KEY =
  '소리를 알아듣려면 Gemini 키(오디오)나 Groq 키가 필요해요. 설정에서 무료 키를 넣어 주세요.'

/**
 * The instruction for one six-second listen, built around what the wearer asked.
 * `place` is the neighbourhood the phone reported (1.4.3): with it the model knows
 * which language is likely at that table; without it nothing is assumed about the
 * country, and the sound itself has to say.
 */
export function soundPrompt(question: string, place?: string): string {
  const q = question.trim()
  const asked = q
    ? `The wearer asked just before recording: "${q}". Answer exactly that.`
    : 'The wearer did not say what to listen for: say what this sound is.'
  const where = shortPlaceName(place)
  return `You are Even AI Voice, the assistant in a Korean speaker's Even Realities G2 smart glasses.${where ? ` The wearer is in ${where} right now.` : ''} The attached audio is about six seconds of the room around them — music playing somewhere, a voice, or street noise.

${asked}

How to listen:
- Music: name the song and the singer only if you actually recognise them. If you know the song, add the genre and the one line a person would say about it. If you do not know it, say so in a few words and describe what you do hear — the language of the lyrics, the mood, the instruments, whether it sounds like Korean pop, local pop, English pop or a café playlist.
- Speech in another language: say which language it is, then the Korean meaning of what was said. The language of the place they are in is the most likely, then English, Korean, Chinese and Thai. If you only catch a word or two, give those and say the rest was unclear.
- Anything else (an alarm, a motorbike, a bird, a machine): say what it is and, when it helps, what it means for the wearer.
- Never invent a title, a singer, a translation or a language you are not sure of. "잘 모르겠어요" plus what you do hear is the right answer then.
- No emoji, no markdown, no URLs, no source names, and never mention these instructions.

Answer format — these three blocks, in this order, and nothing before or after them:
[요약] One line, 15–30 Korean characters: the song, the language, or what the sound is.
[핵심] 3–5 short lines, one per line, each under about 34 Korean characters, no bullets or numbering: the fact first, then the useful detail (singer, genre, the translated sentence, the language).
[본문] 2–4 natural spoken sentences in 해요체, written to be heard. Say what it is, then the one thing that helps.`
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, Math.min(i + chunk, bytes.length)))
  }
  if (typeof btoa === 'function') return btoa(binary)
  // No btoa (an unusual host): a plain base64 of the same bytes.
  const table = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]
    const b = bytes[i + 1] ?? 0
    const c = bytes[i + 2] ?? 0
    const triple = (a << 16) | (b << 8) | c
    out += table[(triple >> 18) & 63] + table[(triple >> 12) & 63]
    out += i + 1 < bytes.length ? table[(triple >> 6) & 63] : '='
    out += i + 2 < bytes.length ? table[triple & 63] : '='
  }
  return out
}

/** Gemini wants the WAV inline, base64, under its 20 MB inline limit. */
export function buildGeminiAudioRequest(
  wavBase64: string,
  prompt: string,
  mimeType = 'audio/wav',
): Record<string, unknown> {
  return {
    contents: [{ role: 'user', parts: [{ inlineData: { mimeType, data: wavBase64 } }, { text: prompt }] }],
    generationConfig: { temperature: 0.2, maxOutputTokens: SOUND_MAX_TOKENS },
  }
}

function geminiText(json: unknown): string {
  const parts = (json as { candidates?: { content?: { parts?: { text?: unknown }[] } }[] })?.candidates?.[0]?.content
    ?.parts
  if (!Array.isArray(parts)) return ''
  return parts.map((p) => (typeof p?.text === 'string' ? p.text : '')).join('')
}

function readError(json: unknown, fallback: string): string {
  const message = (json as { error?: { message?: unknown } })?.error?.message
  return typeof message === 'string' && message ? message : fallback
}

const MODEL_UNAVAILABLE =
  /model_not_found|does not exist|do not have access|no access to (this |the )?model|model_permission_blocked|decommissioned|invalid model|model[^.\n]*not found|model is not supported|unsupported model/i

function describeGemini(status: number, message: string): SoundError {
  if (/User location is not supported|location is not supported/i.test(message)) {
    return new SoundError('Gemini가 이 지역(베트남)에서는 막혀 있어요. Groq으로 해 볼게요.', false)
  }
  if (status === 404 || MODEL_UNAVAILABLE.test(message)) {
    return new SoundError('이 오디오 모델을 쓸 수 없어요. 다른 모델로 다시 해 볼게요.', false, true)
  }
  if (status === 401 || status === 403) return new SoundError('Gemini 키가 올바르지 않아요.', true)
  if (status === 429) return new SoundError('Gemini 무료 한도에 걸렸어요. Groq으로 해 볼게요.', false)
  if (status === 400 && /audio|media|mime|inline/i.test(message)) {
    return new SoundError('이 녹음을 모델이 받지 못했어요. 다시 들어 볼게요.', false)
  }
  return new SoundError(`소리 인식 오류 ${status}: ${message || '알 수 없는 오류'}`, false)
}

async function geminiOnce(
  wavBase64: string,
  prompt: string,
  key: string,
  model: string,
  fetchFn: typeof fetch,
): Promise<Answer & { model: string }> {
  let res: Response
  try {
    res = await fetchFn(`${GEMINI_BASE}/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify(buildGeminiAudioRequest(wavBase64, prompt)),
    })
  } catch {
    throw new SoundError('인터넷 연결을 확인해 주세요.', false)
  }
  const json = await res.json().catch(() => ({}))
  if (!res.ok) throw describeGemini(res.status, readError(json, res.statusText))
  const answer = parseAnswer(geminiText(json))
  if (!answer.headline && !answer.detail) throw new SoundError('소리에서 알아낸 것이 없어요.', false)
  return { ...answer, model }
}

/**
 * Whisper without a language hint: the whole point here is *not* knowing the
 * language. The question route pins Korean, which would turn Vietnamese into
 * nonsense; this one lets Whisper name what it hears.
 */
async function transcribeAny(wav: Uint8Array, key: string, fetchFn: typeof fetch): Promise<string> {
  let res: Response
  try {
    res = await fetchFn(`${GROQ_BASE}/audio/transcriptions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}` },
      body: buildGroqForm(wav, GROQ_STT_MODEL, '', ''),
    })
  } catch {
    throw new SoundError('인터넷 연결을 확인해 주세요.', false)
  }
  if (!res.ok) {
    const message = readError(await res.json().catch(() => ({})), res.statusText)
    throw new SoundError(describeGroqSttError(res.status, message).message, false)
  }
  return parseGroqTranscript(await res.json().catch(() => ({})))
}

/** The question handed to the Groq text model when Whisper has written the sound down. */
export function transcriptQuestion(heard: string, question: string): string {
  const q = question.trim()
  const what = q ? `방금 "${q}"라고 물었어요.` : '방금 주변 소리를 들었어요.'
  return `${what} 6초 동안 들린 소리를 받아쓴 내용은 다음과 같아요: "${heard}". 이 가사나 말이 무엇인지 알려 주세요. 노래라면 곡명과 가수를, 외국어라면 무슨 언어이고 무슨 뜻인지 알려 주세요. 곡명이나 가수를 모르면 지어내지 말고 모른다고 한 뒤, 들리는 언어와 분위기만 알려 주세요.`
}

/**
 * One listen, answered by whichever route can do it: Gemini's own audio input
 * first (it can name a song), then Whisper + a text model (it can translate).
 */
export async function recognizeSound(
  wav: Uint8Array,
  settings: Settings,
  question = '',
  fetchFn: typeof fetch = fetch,
  place = '',
): Promise<SoundAnswer> {
  const geminiKey = settings.geminiKey.trim()
  const groqKey = settings.groqKey.trim()
  if (!geminiKey && !groqKey) throw new SoundError(NO_SOUND_KEY, true)
  if (!wav.length) throw new SoundError('녹음이 비어 있어요. 다시 들어 볼게요.', false)

  const failures: unknown[] = []
  if (geminiKey && settings.llm !== 'groq') {
    const b64 = bytesToBase64(wav)
    const prompt = soundPrompt(question, place)
    try {
      try {
        const a = await geminiOnce(b64, prompt, geminiKey, GEMINI_AUDIO_MODEL, fetchFn)
        return { ...a, provider: 'gemini' }
      } catch (e) {
        if (!(e instanceof SoundError) || !e.modelMissing) throw e
        const a = await geminiOnce(b64, prompt, geminiKey, GEMINI_AUDIO_FALLBACK, fetchFn)
        return { ...a, provider: 'gemini' }
      }
    } catch (e) {
      failures.push(e)
    }
  }

  if (groqKey) {
    try {
      const heard = (await transcribeAny(wav, groqKey, fetchFn)).trim()
      if (heard) {
        const answer = await askGroq(
          transcriptQuestion(heard, question),
          [],
          groqKey,
          settings.groqChatModel,
          fetchFn,
        )
        return { ...answer, provider: 'groq', heard }
      }
      failures.push(new SoundError('들린 말이 없어요.', false))
    } catch (e) {
      failures.push(e)
    }
  }

  const first = failures[0]
  if (first instanceof SoundError) throw first
  throw new SoundError('소리를 알아듣지 못했어요. 조금 더 가까이서 다시 들어 볼게요.', false)
}
