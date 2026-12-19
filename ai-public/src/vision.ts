// 📷 What the camera saw, explained (1.2.0).
//
// The photo comes from the relay (a MacroDroid shot) or the phone's album, is
// shrunk by photo.ts, and lands here with the question the wearer asked just
// before it ("이거 뭐야", "이 메뉴판 봐줘", "번역해줘"). The answer is written in the
// same three blocks as every other answer, so the lens, the phone card and the
// earphones all take it without a second code path.
//
// Gemini reads Korean and Vietnamese signs, menus and labels far better than the
// Groq vision model, so `auto` asks Gemini first and keeps Groq for the 429s and
// the region block — the same order the guide app settled on.

import {
  GEMINI_BASE,
  GEMINI_CHAT_LITE,
  GEMINI_CHAT_MODEL,
  parseAnswer,
  type Answer,
} from './ask'
import type { Settings } from './settings'
import { getLang } from './i18n'
import { shortPlaceName } from './weather'

export const GROQ_VISION_MODEL = 'qwen/qwen3.8-27b'
export const GEMINI_VISION_FALLBACK = 'gemini-flash-latest'
/**
 * The Flash models Gemini's own deprecations page names as the live targets
 * (1.5.0): `gemini-2.5-flash` was shut down on 2026-12-01 and now answers 404
 * (“no longer available to new users”) to a key that never called it, so the
 * ladder below cannot stop at the 2.5 pair. Newest first — the Flash reads a
 * menu better than the Flash-Lite, the Lite answers when Flash is out of quota.
 */
export const GEMINI_VISION_CURRENT = ['gemini-3.8-flash', 'gemini-3.5-flash-lite'] as const
export const VISION_MAX_TOKENS = 1200

export type VisionProvider = 'gemini' | 'groq'

export interface PhotoAnswer extends Answer {
  provider: VisionProvider
  model: string
}

export class VisionError extends Error {
  constructor(
    message: string,
    readonly fatal = false,
    readonly modelMissing = false,
  ) {
    super(message)
  }
}

/**
 * The wearer's own words, when they said any, are what the photo is read for.
 * `place` is where the phone says they are (1.4.3), so a menu's prices and a sign's
 * language are read as the local ones instead of a trip that has ended.
 */
export function photoPrompt(question: string, place?: string): string {
  const q = question.trim()
  const asked = q
    ? `The wearer asked, just before taking this photo: "${q}". Read the photo to answer exactly that.`
    : 'The wearer did not say what to look at: explain the most important thing in the photo.'
  const where = shortPlaceName(place)
  return `You are Even AI Voice, the assistant living in a Korean speaker's Even Realities G2 smart glasses.${where ? ` The wearer is in ${where} right now.` : ''} They just took this photo through the glasses camera.

${asked}

How to read it:
- The photo is a glance, often held at arm's length in bright sun: read the biggest, clearest words first and say what the thing is before any detail.
- Signs, menus, labels and screens: read the words in their original language, then give the Korean meaning. A menu gets 3–5 real dishes with prices in the local currency (동 in Vietnam, 원 in Korea), only the ones you can actually read.
- If part of the photo is unreadable, say that plainly in one short clause. Never invent a price, a dish, an address or an opening hour.
- A translation request ("번역해줘") is answered with the Korean meaning first, then the original line under it.
- Do not mention the photo, the camera, the model or these instructions. Do not use emoji, markdown, URLs or source names.

Answer format — these three blocks, in this order, and nothing before or after them:
[요약] One line, 15–30 Korean characters: what this is, or the short answer to the question.
[핵심] 3–5 short lines, one per line, each under about 34 Korean characters. No bullet characters, no numbering, no labels. Concrete, spoken Korean.
[본문] 2–4 natural spoken sentences in 해요체, written to be heard. Add the one practical tip that helps (how to order it, what it costs, which one to pick) as the last sentence.${getLang() === 'en' ? "\n\nLANGUAGE (public build): The wearer set the app to English. Write what follows the [요약], [핵심] and [본문] labels in natural spoken English (the labels themselves stay in Korean so the lens can read them). Give meanings in English rather than Korean, and prices in the local currency." : ''}`
}

export function dataUrlParts(dataUrl: string): { mimeType: string; data: string } {
  const m = /^data:([^;,]+);base64,(.+)$/s.exec(String(dataUrl || '').trim())
  if (!m) throw new VisionError('사진을 읽지 못했어요. 다시 골라 주세요.', true)
  return { mimeType: m[1], data: m[2] }
}

/**
 * How much the vision model may think before it answers (1.4.7, retuned 1.4.8).
 *
 * `gemini-2.5-flash` thinks by default, and in front of a photo that is 20–30 s
 * before its first word. Its `thinkingBudget: 0` turns thinking off completely.
 * Gemini 3 and 4 Flash models (which `gemini-flash-latest` resolves to) no longer
 * take `thinkingBudget`; their lowest level is `thinkingLevel: 'low'`.
 *
 * 1.4.8: `gemini-2.5-flash` itself was retired on 2026-12-01 and its endpoint
 * now routes every request to `gemini-3.5-flash-lite` (Gemini deprecations),
 * which takes `thinkingLevel`, not `thinkingBudget` — sending the 2.5 config
 * first cost each photo one 400 round trip before the retry. `minimal` is that
 * model's closest equivalent of "do not think"; a project still served by a real
 * 2.5 Flash answers the 400 and gets `thinkingBudget: 0` on the second try (see
 * `visionThinkingAttempts`). `gemini-2.5-flash-lite` is not retired and keeps the
 * 2.5 config.
 */
export function visionThinkingConfig(model: string): Record<string, string | number> {
  const id = String(model || '').toLowerCase()
  if (id === 'gemini-2.5-flash') return { thinkingLevel: 'minimal' }
  // 1.5.1: the Lite that chat now defaults to reads a photo at once too, and
  // `minimal` is its own default level rather than a downgrade of its thinking.
  if (id === 'gemini-3.5-flash-lite') return { thinkingLevel: 'minimal' }
  if (id.includes('gemini-2.5') && !id.includes('pro')) return { thinkingBudget: 0 }
  if (/gemini-[34](\b|[.\-])|gemini-flash-(latest|lite-latest)/.test(id)) return { thinkingLevel: 'low' }
  return {}
}

/**
 * The thinking configs to try for one model, in order: its own, the other
 * family's (an alias may move between Gemini versions), then none at all. A
 * model that refuses the config with a 400 is retried with the next one.
 */
export function visionThinkingAttempts(model: string): (Record<string, string | number> | null)[] {
  const primary = visionThinkingConfig(model)
  if (!Object.keys(primary).length) return [null]
  const alt: Record<string, string | number> =
    'thinkingBudget' in primary ? { thinkingLevel: 'low' } : { thinkingBudget: 0 }
  return [primary, alt, null]
}

export function buildGeminiVisionRequest(
  dataUrl: string,
  prompt: string,
  model = GEMINI_CHAT_MODEL,
  thinking: Record<string, string | number> | null = visionThinkingConfig(model),
): Record<string, unknown> {
  const { mimeType, data } = dataUrlParts(dataUrl)
  const generationConfig: Record<string, unknown> = { temperature: 0.25, maxOutputTokens: VISION_MAX_TOKENS }
  if (thinking && Object.keys(thinking).length) generationConfig.thinkingConfig = thinking
  return {
    contents: [{ role: 'user', parts: [{ inlineData: { mimeType, data } }, { text: prompt }] }],
    generationConfig,
  }
}

export function buildGroqVisionRequest(dataUrl: string, prompt: string, model = GROQ_VISION_MODEL): Record<string, unknown> {
  return {
    model,
    temperature: 0.25,
    max_completion_tokens: VISION_MAX_TOKENS,
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: prompt },
          { type: 'image_url', image_url: { url: dataUrl } },
        ],
      },
    ],
  }
}

const MODEL_UNAVAILABLE =
  /model_not_found|does not exist|do not have access|no access to (this |the )?model|model_permission_blocked|decommissioned|invalid model|model[^.\n]*not found|model is not supported|unsupported model|no longer available|not found for api version|not supported for generatecontent/i

/** Model ids that never read an image, however they are named. */
const NOT_VISION = /whisper|tts|guard|embed|playai|moderation|rerank|compound/i
/**
 * Groq's vision-capable families, best first (1.5.0). Llama 4 was retired in
 * 2026 (Maverick 03-09, Scout 07-17), so Qwen 3.8 leads; the rest are kept so an
 * account that still lists an older vision model is not left without one.
 */
const VISION_HINTS: RegExp[] = [
  /qwen3\.8/i,
  /qwen3?-?vl|qwen.*(vision|vl)/i,
  /llama-4-maverick/i,
  /llama-4-scout|llama-4/i,
  /muse-spark/i,
  /pixtral/i,
  /llava/i,
  /vision/i,
]

/** Chooses the best vision model out of an account's model list, if any. */
export function pickVisionModel(ids: string[]): string | null {
  const usable = ids.filter((id) => typeof id === 'string' && id.trim() && !NOT_VISION.test(id))
  for (const hint of VISION_HINTS) {
    const hit = usable.find((id) => hint.test(id))
    if (hit) return hit
  }
  return null
}

/** One entry of Gemini's `models.list` answer. */
export interface GeminiModelInfo {
  name?: string
  supportedGenerationMethods?: string[]
}

/** Gemini ids that never read a photo, however they are named. */
const NOT_GEMINI_VISION =
  /embedding|imagen|image|tts|audio|live|veo|lyria|robotics|computer[- ]?use|omni|guard|learnlm/i

/** `gemini-3.8-flash` → 3.8, an alias without a number → 0. */
function geminiVersion(id: string): number {
  const m = /^gemini-(\d+(?:\.\d+)?)/i.exec(id)
  return m ? Number(m[1]) : 0
}

/**
 * Chooses Gemini's best photo model out of the account's own list (1.5.0): a
 * Flash that takes `generateContent`, the highest version first, a stable name
 * over a preview of the same version. Returns null when the list holds none, so
 * the caller keeps its own answer instead of calling a model that may not exist.
 */
export function pickGeminiVisionModel(models: readonly GeminiModelInfo[]): string | null {
  const usable = models
    .map((m) => ({
      id: String(m?.name ?? '').replace(/^models\//, '').trim(),
      methods: Array.isArray(m?.supportedGenerationMethods) ? m.supportedGenerationMethods : [],
    }))
    .filter((m) => !!m.id && !NOT_GEMINI_VISION.test(m.id))
    // A list without the field (an older API) is still worth reading.
    .filter((m) => !m.methods.length || m.methods.includes('generateContent'))
  if (!usable.length) return null
  const flash = usable.filter((m) => /flash/i.test(m.id))
  const pool = flash.length ? flash : usable
  return pool
    .slice()
    .sort((a, b) => {
      const byVersion = geminiVersion(b.id) - geminiVersion(a.id)
      if (byVersion) return byVersion
      const pa = /preview|exp/i.test(a.id)
      const pb = /preview|exp/i.test(b.id)
      if (pa !== pb) return pa ? 1 : -1
      return a.id.localeCompare(b.id)
    })[0].id
}

function describeError(provider: VisionProvider, status: number, message: string): VisionError {
  if (/User location is not supported|location is not supported/i.test(message)) {
    return new VisionError('Gemini가 이 지역(베트남)에서는 막혀 있어요. Groq으로 해 볼게요.', false)
  }
  if (status === 404 || MODEL_UNAVAILABLE.test(message)) {
    return new VisionError('이 사진 해설 모델을 쓸 수 없어요. 다른 모델로 다시 해 볼게요.', false, true)
  }
  if (status === 401 || status === 403) {
    return new VisionError(
      provider === 'gemini' ? 'Gemini 키가 올바르지 않아요. 설정에서 확인해 주세요.' : 'Groq 키가 올바르지 않아요. 설정에서 확인해 주세요.',
      true,
    )
  }
  if (status === 413) return new VisionError('사진이 너무 커요. 조금 더 가까이서 다시 찍어 주세요.', false)
  if (status === 429) return new VisionError('무료 사용량 한도에 걸렸어요. 잠시 뒤 다시 시도해 주세요.', false)
  if (status === 400 && /image|media|content/i.test(message)) {
    return new VisionError('이 사진을 읽지 못했어요. 다시 찍어 주세요.', false)
  }
  return new VisionError(`사진 해설 오류 ${status}: ${message || '알 수 없는 오류'}`, false)
}

function readError(json: unknown, fallback: string): string {
  const message = (json as { error?: { message?: unknown } })?.error?.message
  return typeof message === 'string' && message ? message : fallback
}

function geminiText(json: unknown): string {
  const parts = (json as { candidates?: { content?: { parts?: { text?: unknown }[] } }[] })?.candidates?.[0]?.content
    ?.parts
  if (!Array.isArray(parts)) return ''
  return parts.map((p) => (typeof p?.text === 'string' ? p.text : '')).join('')
}

function groqText(json: unknown): string {
  const content = (json as { choices?: { message?: { content?: unknown } }[] })?.choices?.[0]?.message?.content
  return typeof content === 'string' ? content : ''
}

/** A 400 that names thinking: the model does not take this thinking config. */
const THINKING_REFUSED = /thinking/i

async function geminiOnce(
  dataUrl: string,
  prompt: string,
  key: string,
  model: string,
  fetchFn: typeof fetch,
): Promise<Answer & { model: string }> {
  let res: Response | null = null
  let json: unknown = {}
  try {
    // 1.4.7: the first attempt asks the model not to think before answering;
    // a model that refuses that config is asked again without it instead of
    // failing the photo.
    for (const thinking of visionThinkingAttempts(model)) {
      res = await fetchFn(`${GEMINI_BASE}/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify(buildGeminiVisionRequest(dataUrl, prompt, model, thinking)),
      })
      json = await res.json().catch(() => ({}))
      if (res.ok) break
      if (res.status !== 400 || !THINKING_REFUSED.test(readError(json, res.statusText))) break
    }
  } catch {
    throw new VisionError('인터넷 연결을 확인해 주세요.', false)
  }
  if (!res) throw new VisionError('인터넷 연결을 확인해 주세요.', false)
  if (!res.ok) throw describeError('gemini', res.status, readError(json, res.statusText))
  const answer = parseAnswer(geminiText(json))
  if (!answer.headline && !answer.detail) throw new VisionError('사진에서 해설할 것을 찾지 못했어요.', false)
  return { ...answer, model }
}

async function groqOnce(
  dataUrl: string,
  prompt: string,
  key: string,
  model: string,
  fetchFn: typeof fetch,
): Promise<Answer & { model: string }> {
  let res: Response
  try {
    res = await fetchFn('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(buildGroqVisionRequest(dataUrl, prompt, model)),
    })
  } catch {
    throw new VisionError('인터넷 연결을 확인해 주세요.', false)
  }
  const json = await res.json().catch(() => ({}))
  if (!res.ok) throw describeError('groq', res.status, readError(json, res.statusText))
  const answer = parseAnswer(groqText(json))
  if (!answer.headline && !answer.detail) throw new VisionError('사진에서 해설할 것을 찾지 못했어요.', false)
  return { ...answer, model }
}

/** Asks Groq which models this key may use and picks a vision one, if any. */
async function discoverGroqVision(key: string, fetchFn: typeof fetch): Promise<string | null> {
  try {
    const res = await fetchFn('https://api.groq.com/openai/v1/models', { headers: { Authorization: `Bearer ${key}` } })
    if (!res.ok) return null
    const json = (await res.json().catch(() => ({}))) as { data?: { id?: string }[] }
    return pickVisionModel((json.data ?? []).map((m) => m.id ?? '').filter(Boolean))
  } catch {
    return null
  }
}

/**
 * Asks Gemini which models this key may use and picks a photo one, if any
 * (1.5.0). The answer is what the account actually has, so a name this app does
 * not know — a new Flash, a renamed Lite — is found without a release.
 */
export async function discoverGeminiVision(
  key: string,
  fetchFn: typeof fetch = fetch,
): Promise<string | null> {
  try {
    const res = await fetchFn(`${GEMINI_BASE}?pageSize=1000`, { headers: { 'x-goog-api-key': key } })
    if (!res.ok) return null
    const json = (await res.json().catch(() => ({}))) as { models?: GeminiModelInfo[] }
    return pickGeminiVisionModel(json.models ?? [])
  } catch {
    return null
  }
}

/**
 * The model a photo already answered with (1.5.0). A retired name costs only
 * the first photo of a session: the model that did answer is tried first from
 * then on, so the next photo is one request instead of four 404s.
 */
let learnedGeminiVision = ''
let learnedGroqVision = ''

/** For a test that runs more than one session in one process. */
export function resetVisionModelCache(): void {
  learnedGeminiVision = ''
  learnedGroqVision = ''
}

/**
 * The Gemini names to try for one photo, in order: the model that already
 * answered, the wearer's setting, the `-latest` alias, the current Flash pair,
 * then the Lite names and the 2.5 Lite that an existing project may still call.
 * Duplicates are dropped, so a setting that names a fallback does not spend it
 * twice.
 *
 * 1.5.1: everyday chat now defaults to the Lite, and the saved setting it shares
 * with photos carries that name over. A Lite name is kept for the end of the
 * ladder anyway — a menu held at arm's length is read better by the Flash — so a
 * photo starts on Flash even when chat is set to the Lite.
 */
export function geminiVisionModels(settings: Pick<Settings, 'geminiModel'>): string[] {
  const chosen = String(settings?.geminiModel ?? '').trim()
  const names = [learnedGeminiVision, chosen, GEMINI_VISION_FALLBACK, ...GEMINI_VISION_CURRENT, GEMINI_CHAT_LITE]
  const lite = (m: string) => /lite/i.test(m)
  const ladder = [...names.filter((m) => !!m && !lite(m)), ...names.filter((m) => !!m && lite(m))]
  return ladder.filter((m, i) => !!m && ladder.indexOf(m) === i)
}

/** The Groq names to try for one photo: the one that answered, then the default. */
export function groqVisionModels(): string[] {
  const ladder = [learnedGroqVision, GROQ_VISION_MODEL]
  return ladder.filter((m, i) => !!m && ladder.indexOf(m) === i)
}

/** The engines `auto` tries, in order: Gemini first for its reading, then Groq. */
export function visionOrder(settings: Settings): VisionProvider[] {
  if (settings.llm === 'gemini') return ['gemini']
  if (settings.llm === 'groq') return ['groq']
  return ['gemini', 'groq']
}

export const NO_PHOTO_KEY =
  '사진 해설에는 Groq 또는 Gemini 키가 필요해요. 설정에서 무료 키를 넣어 주세요.'

/** Every Gemini name was refused and the account lists no other photo model (1.5.0). */
export const NO_GEMINI_PHOTO_MODEL =
  'Gemini에서 지금 쓸 수 있는 사진 모델이 없어요. 설정에서 모델을 바꾸거나 Groq 키를 넣어 주세요.'

/**
 * Explains one photo for the question that came with it. A provider chosen by
 * hand is used alone (so a wrong key is reported instead of spending the other
 * account); `auto` falls back on any failure.
 *
 * 1.5.0: one refused model name no longer ends the photo. Each engine walks its
 * own ladder of names and, when every one of them is refused as missing, asks
 * the account which photo model it actually offers.
 */
export async function explainPhoto(
  dataUrl: string,
  question: string,
  settings: Settings,
  fetchFn: typeof fetch = fetch,
  place = '',
): Promise<PhotoAnswer> {
  if (!/^data:image\//i.test(String(dataUrl || '').trim())) {
    throw new VisionError('사진을 읽지 못했어요. 다시 골라 주세요.', true)
  }
  const geminiKey = settings.geminiKey.trim()
  const groqKey = settings.groqKey.trim()
  if (!geminiKey && !groqKey) throw new VisionError(NO_PHOTO_KEY, true)
  const prompt = photoPrompt(question, place)
  const failures: { provider: VisionProvider; error: unknown }[] = []

  for (const provider of visionOrder(settings)) {
    const key = provider === 'gemini' ? geminiKey : groqKey
    if (!key) continue
    try {
      if (provider === 'gemini') {
        const models = geminiVisionModels(settings)
        for (const model of models) {
          try {
            const a = await geminiOnce(dataUrl, prompt, key, model, fetchFn)
            // A name further down the ladder is the one this account still has.
            if (model !== models[0]) learnedGeminiVision = model
            return { ...a, provider: 'gemini' }
          } catch (e) {
            if (!(e instanceof VisionError) || !e.modelMissing) throw e
          }
        }
        // Every known name is gone: read the account's own list and use the
        // newest Flash it offers. A 404 on that one too falls through to the
        // next engine, which is all one more retired name can cost.
        const discovered = await discoverGeminiVision(key, fetchFn)
        if (!discovered || models.includes(discovered)) {
          throw new VisionError(NO_GEMINI_PHOTO_MODEL, false, true)
        }
        const a = await geminiOnce(dataUrl, prompt, key, discovered, fetchFn)
        learnedGeminiVision = discovered
        return { ...a, provider: 'gemini' }
      }
      const groqModels = groqVisionModels()
      let missing: VisionError | null = null
      for (const model of groqModels) {
        try {
          const a = await groqOnce(dataUrl, prompt, key, model, fetchFn)
          if (model !== groqModels[0]) learnedGroqVision = model
          return { ...a, provider: 'groq' }
        } catch (e) {
          if (!(e instanceof VisionError) || !e.modelMissing) throw e
          missing = e
        }
      }
      const discovered = await discoverGroqVision(key, fetchFn)
      if (!discovered || groqModels.includes(discovered)) {
        throw missing ?? new VisionError('Groq에서 쓸 수 있는 사진 모델을 찾지 못했어요.', false, true)
      }
      const a = await groqOnce(dataUrl, prompt, key, discovered, fetchFn)
      learnedGroqVision = discovered
      return { ...a, provider: 'groq' }
    } catch (e) {
      failures.push({ provider, error: e })
    }
  }

  const fatal = failures.find((f) => f.error instanceof VisionError && f.error.fatal)
  const chosen = fatal?.error ?? failures[0]?.error
  throw chosen instanceof VisionError ? chosen : new VisionError('사진을 해설하지 못했어요.', false)
}
