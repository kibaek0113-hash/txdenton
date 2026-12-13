// Turns one photo into a docent answer: a title, 3–6 lens lines, a full text for
// the phone and a spoken narration.
//
// 1.0.6 asks Gemini's vision first — it reads Korean and Vietnamese signs, menus
// and labels far more accurately than Groq's Qwen — and falls back to the Groq
// key the wearer already has on a 429, a region block or a retired model. The
// order is the wearer's to choose (Gemini 먼저 / Groq 먼저). Both hosts are in
// app.json's network whitelist; the key never leaves the device, it is only sent
// to the provider it belongs to.

import { promptFor, type GuideMode } from './modes'
import type { Settings } from './settings'

export const GROQ_VISION_MODEL = 'qwen/qwen3.8-27b'
export const GEMINI_VISION_MODEL = 'gemini-2.5-flash'
export const GEMINI_VISION_FALLBACK = 'gemini-flash-latest'
export const GROQ_CHAT_URL = 'https://api.groq.com/openai/v1/chat/completions'
export const GROQ_MODELS_URL = 'https://api.groq.com/openai/v1/models'
export const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta/models'
export const VISION_MAX_TOKENS = 1600

/** How many lens lines an answer may carry (extra pages are the wearer's tap). */
export const MAX_SUMMARY_LINES = 6
/** A single summary line longer than this is cut: it would fill the lens alone. */
export const MAX_SUMMARY_CHARS = 90
export const MAX_TITLE_CHARS = 60
export const MAX_DETAIL_CHARS = 4000
export const MAX_NARRATION_CHARS = 1000

export type GuideProvider = 'groq' | 'gemini'

export const GUIDE_KINDS = [
  'artwork',
  'monument',
  'building',
  'product',
  'menu',
  'document',
  'problem',
  'other',
] as const

export type GuideKind = (typeof GUIDE_KINDS)[number]

export interface GuideResult {
  /** Headline for the lens and the phone ("모나리자 · 레오나르도 다 빈치"). */
  title: string
  /** 3–6 short lines for the lens. */
  summary: string[]
  /** Full explanation for the phone screen. */
  detail: string
  /** What the earphones read out. Never empty. */
  narration: string
  kind: GuideKind
  provider: GuideProvider
}

export class GuideError extends Error {
  constructor(
    message: string,
    /** Retrying the same request will not help (no key, wrong key, nothing to explain). */
    readonly fatal = false,
    /** The account cannot use this model name; another vision model may work. */
    readonly modelMissing = false,
  ) {
    super(message)
  }
}

function tidyLines(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.replace(/[ \t]{2,}/g, ' ').trim())
    .filter(Boolean)
    .join('\n')
    .trim()
}

function tidyOneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

/** Cuts at a character boundary so a lens line never ends mid-syllable. */
function clamp(text: string, max: number): string {
  const chars = [...text]
  if (chars.length <= max) return text
  return chars.slice(0, max).join('').trimEnd()
}

function kindOf(value: unknown): GuideKind {
  return typeof value === 'string' && (GUIDE_KINDS as readonly string[]).includes(value)
    ? (value as GuideKind)
    : 'other'
}

/** A model may hand the list back as an array or as newline/dash separated text. */
function summaryLines(value: unknown): string[] {
  const raw: string[] = []
  if (Array.isArray(value)) {
    for (const item of value) {
      if (typeof item === 'string') raw.push(...item.split('\n'))
      else if (item && typeof item === 'object') {
        const o = item as { text?: unknown; line?: unknown }
        if (typeof o.text === 'string') raw.push(o.text)
        else if (typeof o.line === 'string') raw.push(o.line)
      }
    }
  } else if (typeof value === 'string') {
    raw.push(...value.split('\n'))
  }
  const out: string[] = []
  for (const line of raw) {
    const clean = tidyOneLine(line.replace(/^[\s·•*\-–—]+/, ''))
    if (!clean) continue
    // The same line twice would waste a whole lens line.
    if (out.includes(clean)) continue
    out.push(clamp(clean, MAX_SUMMARY_CHARS))
    if (out.length >= MAX_SUMMARY_LINES) break
  }
  return out
}

/** Field names an answer may use; an object with none of them is not the answer. */
const ANSWER_KEYS = [
  'title',
  'headline',
  'name',
  'subject',
  'summary',
  'bullets',
  'points',
  'steps',
  'detail',
  'explanation',
  'description',
  'body',
  'narration',
  'speech',
  'spoken',
]

/** Pulls the JSON object out of an answer, fenced or not, thinking or not. */
function jsonObject(raw: string): Record<string, unknown> | null {
  const text = raw.trim().replace(/```(?:json)?/gi, '')
  const end = text.lastIndexOf('}')
  if (end < 0) return null
  // A model that thinks first may write braces in its reasoning, so try every
  // opening brace from the last one backwards and keep the object that parses.
  const starts: number[] = []
  for (let i = text.indexOf('{'); i >= 0 && i < end; i = text.indexOf('{', i + 1)) starts.push(i)
  let loose: Record<string, unknown> | null = null
  for (const start of starts.reverse()) {
    let parsed: Record<string, unknown>
    try {
      const o = JSON.parse(text.slice(start, end + 1)) as unknown
      if (!o || typeof o !== 'object' || Array.isArray(o)) continue
      parsed = o as Record<string, unknown>
    } catch {
      continue
    }
    const keys = Object.keys(parsed)
    if (keys.some((k) => ANSWER_KEYS.includes(k))) return parsed
    loose ??= parsed
  }
  return loose
}

interface RawAnswer {
  title: string
  summary: string[]
  detail: string
  narration: string
  kind: GuideKind
}

/**
 * Turns a model answer into the fields the app uses. A model that ignored the
 * JSON rule still explained the photo, so its prose becomes the detail (and the
 * first sentence the lens title) instead of being thrown away.
 */
export function parseAnswer(raw: string): RawAnswer {
  const o = jsonObject(raw)
  if (!o) {
    const prose = tidyLines(raw.replace(/```/g, ''))
    const firstLine = prose.split('\n')[0] ?? ''
    return {
      title: clamp(tidyOneLine(firstLine.replace(/^#+\s*/, '')), MAX_TITLE_CHARS),
      summary: [],
      detail: clamp(prose, MAX_DETAIL_CHARS),
      narration: '',
      kind: 'other',
    }
  }
  const titleRaw = [o.title, o.headline, o.name, o.subject].find((v) => typeof v === 'string') as
    | string
    | undefined
  const detailRaw = [o.detail, o.explanation, o.description, o.body].find(
    (v) => typeof v === 'string',
  ) as string | undefined
  const narrationRaw = [o.narration, o.speech, o.spoken].find((v) => typeof v === 'string') as
    | string
    | undefined
  return {
    title: clamp(tidyOneLine(titleRaw ?? ''), MAX_TITLE_CHARS),
    summary: summaryLines(o.summary ?? o.bullets ?? o.points ?? o.steps),
    detail: clamp(tidyLines(detailRaw ?? ''), MAX_DETAIL_CHARS),
    narration: clamp(tidyOneLine(narrationRaw ?? ''), MAX_NARRATION_CHARS),
    kind: kindOf(o.kind ?? o.type ?? o.category),
  }
}

/** Fills the gaps so the lens, the phone and the voice always have something. */
export function normalizeAnswer(raw: RawAnswer, provider: GuideProvider): GuideResult {
  const summary = raw.summary.length ? raw.summary : []
  const title = raw.title || summary[0] || raw.detail.split('\n')[0]?.slice(0, MAX_TITLE_CHARS) || ''
  const detail = raw.detail || [title, ...summary].filter(Boolean).join('\n')
  // Without a narration the wearer would hear nothing: read the title, the
  // lines and the first paragraph, which is the closest thing to a docent's talk.
  const narration =
    clamp(tidyOneLine(raw.narration), MAX_NARRATION_CHARS) ||
    clamp(
      tidyOneLine(
        [title, ...summary, detail.split(/\n\s*\n/)[0] ?? '']
          .map((t) => t.replace(/^[\s·•*\-–—]+/, '').trim())
          .filter(Boolean)
          .join('. '),
      ),
      MAX_NARRATION_CHARS,
    )
  return { title, summary, detail, narration, kind: raw.kind, provider }
}

/** True when the model found nothing worth explaining in the photo. */
export function isEmptyAnswer(r: GuideResult): boolean {
  return !r.title.trim() && !r.summary.length && !r.detail.trim()
}

export function buildGroqVisionRequest(
  dataUrl: string,
  prompt: string,
  model = GROQ_VISION_MODEL,
): Record<string, unknown> {
  return {
    model,
    temperature: 0.2,
    // The current Groq vision model documents max_completion_tokens; the older
    // max_tokens name is on its way out.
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

export function dataUrlParts(dataUrl: string): { mimeType: string; data: string } {
  const m = /^data:([^;,]+);base64,(.+)$/s.exec(dataUrl.trim())
  if (!m) throw new GuideError('사진을 읽지 못했습니다. 다시 선택해 주세요.', false)
  return { mimeType: m[1], data: m[2] }
}

export function buildGeminiVisionRequest(
  dataUrl: string,
  prompt: string,
): Record<string, unknown> {
  const { mimeType, data } = dataUrlParts(dataUrl)
  return {
    contents: [
      {
        role: 'user',
        parts: [{ inlineData: { mimeType, data } }, { text: prompt }],
      },
    ],
    generationConfig: {
      temperature: 0.2,
      maxOutputTokens: VISION_MAX_TOKENS,
      responseMimeType: 'application/json',
      responseSchema: {
        type: 'OBJECT',
        properties: {
          title: { type: 'STRING' },
          summary: { type: 'ARRAY', items: { type: 'STRING' } },
          detail: { type: 'STRING' },
          narration: { type: 'STRING' },
          kind: { type: 'STRING' },
        },
        required: ['title', 'summary', 'detail', 'narration', 'kind'],
      },
    },
  }
}

export function parseGroqVision(json: unknown): RawAnswer {
  const content = (json as { choices?: { message?: { content?: unknown } }[] })?.choices?.[0]
    ?.message?.content
  return parseAnswer(typeof content === 'string' ? content : '')
}

export function parseGeminiVision(json: unknown): RawAnswer {
  const text = (json as { candidates?: { content?: { parts?: { text?: string }[] } }[] })
    ?.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '')
    .join('')
  return parseAnswer(typeof text === 'string' ? text : '')
}

const MODEL_UNAVAILABLE =
  /model_not_found|does not exist|do not have access|no access to (this |the )?model|model_permission_blocked|decommissioned|invalid model|model[^.\n]*not found|model is not supported|unsupported model/i

/**
 * Groq retired Llama 4 vision in 2026, so a hard-coded "second model" is a
 * liability: when the primary is refused we ask the account what it has and
 * pick a vision-capable model from that list. Ordered by preference; the first
 * family the account offers wins.
 */
export const VISION_MODEL_HINTS: RegExp[] = [
  /qwen3\.8/i,
  /qwen3?-?vl|qwen.*vision/i,
  /llama-4-maverick/i,
  /llama-4-scout|llama-4/i,
  /muse-spark/i,
  /pixtral/i,
  /llava/i,
  /vision/i,
]

/** Model ids that never read an image, however they are named. */
const NOT_VISION = /whisper|tts|guard|embed|playai|moderation|rerank/i

/** Chooses the best vision model out of an account's model list. */
export function pickVisionModel(ids: string[]): string | null {
  const usable = ids.filter((id) => typeof id === 'string' && id.trim() && !NOT_VISION.test(id))
  for (const hint of VISION_MODEL_HINTS) {
    const hit = usable.find((id) => hint.test(id))
    if (hit) return hit
  }
  return null
}

/** Asks Groq which models this key may use and picks a vision one, if any. */
export async function discoverVisionModel(
  apiKey: string,
  fetchFn: typeof fetch = fetch,
): Promise<string | null> {
  try {
    const res = await fetchFn(GROQ_MODELS_URL, { headers: { Authorization: `Bearer ${apiKey}` } })
    if (!res.ok) return null
    const json = (await res.json().catch(() => ({}))) as { data?: { id?: string }[] }
    const ids = (json.data ?? []).map((m) => m.id ?? '').filter(Boolean)
    return pickVisionModel(ids)
  } catch {
    return null
  }
}

function describeGroqError(status: number, message: string): GuideError {
  const missing = status === 404 || MODEL_UNAVAILABLE.test(message)
  if (missing) {
    return new GuideError('이 해설 모델을 쓸 수 없습니다. 다른 모델로 다시 시도합니다.', false, true)
  }
  if (status === 401 || status === 403 || /invalid api key|unauthorized/i.test(message)) {
    return new GuideError('Groq API 키가 올바르지 않습니다. 설정에서 키를 확인하세요.', true)
  }
  if (status === 413) return new GuideError('사진이 너무 큽니다. 조금 더 작게 찍어 보세요.', false)
  if (status === 429) {
    return new GuideError('Groq 무료 사용량 한도에 걸렸습니다. 잠시 뒤 다시 시도해 주세요.', false)
  }
  if (status === 400 && /image|media|content/i.test(message)) {
    return new GuideError('이 사진을 읽지 못했습니다. 사진을 다시 찍어 주세요.', false)
  }
  return new GuideError(`Groq 해설 오류 ${status}: ${message || '알 수 없는 오류'}`, false)
}

function describeGeminiError(status: number, message: string): GuideError {
  if (/User location is not supported|location is not supported/i.test(message)) {
    return new GuideError(
      'Gemini가 이 지역(베트남)에서는 막혀 있습니다. 설정에서 Groq 키를 넣고 다시 시도해 주세요.',
      true,
    )
  }
  if (status === 404 || MODEL_UNAVAILABLE.test(message)) {
    return new GuideError('이 해설 모델을 쓸 수 없습니다. 다른 모델로 다시 시도합니다.', false, true)
  }
  if (status === 401 || status === 403 || /API key not valid|API_KEY_INVALID|API key expired/i.test(message)) {
    return new GuideError('Gemini API 키가 올바르지 않습니다. 설정에서 키를 확인하세요.', true)
  }
  if (status === 429) {
    return new GuideError('Gemini 무료 사용량 한도에 걸렸습니다. 잠시 뒤 다시 시도해 주세요.', false)
  }
  return new GuideError(`Gemini 해설 오류 ${status}: ${message || '알 수 없는 오류'}`, false)
}

async function groqOnce(
  dataUrl: string,
  apiKey: string,
  prompt: string,
  model: string,
  fetchFn: typeof fetch,
): Promise<RawAnswer> {
  let res: Response
  try {
    res = await fetchFn(GROQ_CHAT_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(buildGroqVisionRequest(dataUrl, prompt, model)),
    })
  } catch {
    throw new GuideError('인터넷 연결을 확인하세요.', false)
  }
  const json = (await res.json().catch(() => ({}))) as { error?: { message?: string } }
  if (!res.ok) throw describeGroqError(res.status, json?.error?.message ?? res.statusText)
  return parseGroqVision(json)
}

async function geminiOnce(
  dataUrl: string,
  apiKey: string,
  prompt: string,
  model: string,
  fetchFn: typeof fetch,
): Promise<RawAnswer> {
  let res: Response
  try {
    res = await fetchFn(`${GEMINI_BASE}/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify(buildGeminiVisionRequest(dataUrl, prompt)),
    })
  } catch {
    throw new GuideError('인터넷 연결을 확인하세요.', false)
  }
  const json = (await res.json().catch(() => ({}))) as { error?: { message?: string } }
  if (!res.ok) throw describeGeminiError(res.status, json?.error?.message ?? res.statusText)
  return parseGeminiVision(json)
}

/**
 * Groq first: the primary vision model, then whatever vision model this account
 * actually offers, otherwise a modelMissing error so the caller can fall back to
 * Gemini. Nothing here sends a model name Groq has retired.
 */
export async function groqGuide(
  dataUrl: string,
  apiKey: string,
  prompt: string,
  fetchFn: typeof fetch = fetch,
  model = GROQ_VISION_MODEL,
): Promise<GuideResult> {
  try {
    return normalizeAnswer(await groqOnce(dataUrl, apiKey, prompt, model, fetchFn), 'groq')
  } catch (e) {
    if (!(e instanceof GuideError) || !e.modelMissing) throw e
    const discovered = await discoverVisionModel(apiKey, fetchFn)
    if (discovered && discovered !== model) {
      return normalizeAnswer(
        await groqOnce(dataUrl, apiKey, prompt, discovered, fetchFn),
        'groq',
      )
    }
    throw e
  }
}

/** Gemini vision with the same model fallback. */
export async function geminiGuide(
  dataUrl: string,
  apiKey: string,
  prompt: string,
  fetchFn: typeof fetch = fetch,
  model = GEMINI_VISION_MODEL,
): Promise<GuideResult> {
  try {
    return normalizeAnswer(await geminiOnce(dataUrl, apiKey, prompt, model, fetchFn), 'gemini')
  } catch (e) {
    if (e instanceof GuideError && e.modelMissing && model !== GEMINI_VISION_FALLBACK) {
      return normalizeAnswer(
        await geminiOnce(dataUrl, apiKey, prompt, GEMINI_VISION_FALLBACK, fetchFn),
        'gemini',
      )
    }
    throw e
  }
}

export const NO_KEY_MESSAGE =
  '해설을 만들려면 Groq 또는 Gemini 키가 필요합니다. 아래 “설정 · API 키”에서 무료 키를 넣어 주세요.'

/**
 * Which engines `auto` tries, in order (1.0.6). Gemini first by default: it
 * reads Korean and Vietnamese signs, menus and labels much more accurately than
 * the Groq vision model, so 간판·메뉴판 photos come back with the right words.
 * Groq answers when Gemini is rate-limited (429), blocked in Vietnam or out of
 * models — which is most of why 1.0.5 asked Groq first.
 */
export function visionOrder(settings: Settings): GuideProvider[] {
  if (settings.engine === 'gemini') return ['gemini']
  if (settings.engine === 'groq') return ['groq']
  return settings.priority === 'groq' ? ['groq', 'gemini'] : ['gemini', 'groq']
}

/** One engine's answer for this photo, with the content check applied. */
async function explainWith(
  provider: GuideProvider,
  dataUrl: string,
  key: string,
  prompt: string,
  settings: Settings,
  fetchFn: typeof fetch,
): Promise<GuideResult> {
  return withContent(
    provider === 'groq'
      ? await groqGuide(dataUrl, key, prompt, fetchFn, settings.groqModel)
      : await geminiGuide(dataUrl, key, prompt, fetchFn, settings.geminiModel),
  )
}

/**
 * Explains one photo with whichever saved key can do it. `auto` asks the engine
 * chosen as “먼저” (Gemini by default, 1.0.6) and falls back to the other on any
 * failure — a quota limit, a region block, a retired model. Picking an engine by
 * hand uses only that one (so a wrong key is reported instead of silently
 * spending the other account).
 */
export async function explainPhoto(
  dataUrl: string,
  settings: Settings,
  fetchFn: typeof fetch = fetch,
  mode: GuideMode = settings.mode,
): Promise<GuideResult> {
  if (!/^data:image\//i.test(dataUrl.trim())) {
    throw new GuideError('사진을 읽지 못했습니다. 다시 선택해 주세요.', false)
  }
  const groqKey = settings.groqKey.trim()
  const geminiKey = settings.geminiKey.trim()
  if (!groqKey && !geminiKey) throw new GuideError(NO_KEY_MESSAGE, true)

  const prompt = promptFor(mode)
  const runs = visionOrder(settings)
    .map((provider) => ({ provider, key: provider === 'groq' ? groqKey : geminiKey }))
    .filter((run) => !!run.key)

  // The chosen engine has no key while the other one does: say that instead of
  // quietly spending the other account.
  if (!runs.length) {
    throw new GuideError(
      settings.engine === 'groq'
        ? '설정에서 Groq 엔진을 골랐는데 Groq 키가 없습니다. Groq 키를 넣거나 엔진을 “자동”으로 바꿔 주세요.'
        : '설정에서 Gemini 엔진을 골랐는데 Gemini 키가 없습니다. Gemini 키를 넣거나 엔진을 “자동”으로 바꿔 주세요.',
      true,
    )
  }

  const failures: { provider: GuideProvider; error: unknown }[] = []
  for (const run of runs) {
    try {
      return await explainWith(run.provider, dataUrl, run.key, prompt, settings, fetchFn)
    } catch (e) {
      failures.push({ provider: run.provider, error: e })
    }
  }

  // Every route failed. A wrong key is the one thing the wearer can act on; then
  // the first engine's own error (the one they chose to ask first).
  const fatal = failures.find((f) => f.error instanceof GuideError && f.error.fatal)
  const chosen = fatal?.error ?? failures[0]?.error
  // Groq with no vision model left and nowhere to fall back to deserves a hint
  // that names both fixes.
  if (
    runs.length === 1 &&
    runs[0].provider === 'groq' &&
    chosen instanceof GuideError &&
    chosen.modelMissing
  ) {
    throw new GuideError(
      'Groq에서 쓸 수 있는 사진 해설 모델을 찾지 못했습니다. 설정에서 Groq 모델을 “키 확인”으로 다시 잡거나 Gemini 키를 넣어 주세요.',
      false,
      true,
    )
  }
  throw chosen instanceof GuideError ? chosen : new GuideError('해설을 만들지 못했습니다.', false)
}

function withContent(r: GuideResult): GuideResult {
  if (isEmptyAnswer(r)) {
    throw new GuideError(
      '사진에서 해설할 대상을 찾지 못했습니다. 대상이 화면 가운데 크게 보이도록 다시 찍어 보세요.',
      false,
    )
  }
  return r
}

export type KeyCheck =
  | { ok: true; message: string; model?: string }
  | { ok: false; message: string }

/** The “키 확인” button: asks the provider whether the key works at all. */
export async function checkKey(
  provider: GuideProvider,
  apiKey: string,
  fetchFn: typeof fetch = fetch,
): Promise<KeyCheck> {
  const key = apiKey.trim()
  if (!key) return { ok: false, message: '키를 입력하세요.' }
  let res: Response
  try {
    res = await fetchFn(
      provider === 'groq' ? GROQ_MODELS_URL : GEMINI_BASE,
      provider === 'groq'
        ? { headers: { Authorization: `Bearer ${key}` } }
        : { headers: { 'x-goog-api-key': key } },
    )
  } catch {
    return { ok: false, message: '인터넷 연결을 확인하세요.' }
  }
  const json = (await res.json().catch(() => ({}))) as {
    error?: { message?: string }
    data?: { id?: string }[]
    models?: { name?: string }[]
  }
  if (!res.ok) {
    const err = json?.error?.message ?? res.statusText
    if (res.status === 401 || res.status === 403 || /invalid|unauthorized|API key/i.test(err)) {
      return { ok: false, message: '키가 올바르지 않습니다.' }
    }
    return { ok: false, message: `확인 실패 (${res.status}) ${err}`.trim() }
  }
  if (provider === 'groq') {
    const ids = (json.data ?? []).map((m) => m.id ?? '').filter(Boolean)
    const best = pickVisionModel(ids)
    return {
      ok: true,
      message: best
        ? `Groq 키 정상 · 사진 해설 모델 사용 가능 (${best})`
        : `Groq 키는 정상이지만 사진 해설 모델이 목록에 없습니다. 그래도 시도해 볼 수 있습니다.`,
      model: best ?? undefined,
    }
  }
  const names = (json.models ?? []).map((m) => (m.name ?? '').replace(/^models\//, ''))
  return {
    ok: true,
    message: names.includes(GEMINI_VISION_MODEL)
      ? `Gemini 키 정상 · ${GEMINI_VISION_MODEL} 사용 가능`
      : 'Gemini 키는 정상입니다. 베트남에서는 지역 차단으로 실패할 수 있습니다.',
  }
}
