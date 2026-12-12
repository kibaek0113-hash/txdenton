// The assistant itself: one question (+ the recent conversation) in, a short
// Korean answer out.
//
// Groq is the default answer engine (`openai/gpt-oss-120b`, then
// `qwen/qwen3-32b`, and whatever else the key's model list offers — never a
// retired Llama 4 or a Llama 3 model). A saved Gemini key is the fallback.
//
// The answer is asked for in three plain-text blocks rather than JSON: Groq's
// server-side JSON validator can reject a perfectly good generation, and a
// rejected call looks to the wearer like the assistant is broken. Plain text has
// nothing to reject, and the parser below still copes with a model that ignores
// the format and answers in prose.

import { contextMessages, type Turn } from './conversation'
import type { Settings } from './settings'
import { listGroqModels, rankSttModels } from './stt'

export const GROQ_BASE = 'https://api.groq.com/openai/v1'
export const GROQ_CHAT_URL = `${GROQ_BASE}/chat/completions`
export const GROQ_MODELS_URL = `${GROQ_BASE}/models`
export const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta/models'

/** The strongest free multilingual answer model on Groq, and its free sibling. */
export const GROQ_CHAT_MODEL = 'openai/gpt-oss-120b'
export const GROQ_CHAT_ALT = 'qwen/qwen3-32b'
export const GROQ_CHAT_FAST = 'openai/gpt-oss-20b'
export const GEMINI_CHAT_MODEL = 'gemini-2.5-flash'
export const GEMINI_CHAT_FALLBACK = 'gemini-flash-latest'

/** Room for a reasoning block plus a short formatted answer. */
export const MAX_ANSWER_TOKENS = 1000
export const MAX_QUESTION_CHARS = 1000
export const ASK_TIMEOUT_MS = 45000
/** The lens shows at most five lines; a sixth is already a second page. */
export const MAX_LENS_LINES = 6

export class AskError extends Error {
  constructor(
    message: string,
    /** Retrying the same request will not help (no key, wrong key, empty answer). */
    readonly fatal = false,
    /** The account cannot use this model name; another may work. */
    readonly modelMissing = false,
  ) {
    super(message)
  }
}

export interface Answer {
  /** One line, the answer first: what the lens and the phone show as a title. */
  headline: string
  /** 3–5 short lines for the lens. */
  lines: string[]
  /** 2–4 spoken sentences for the phone and the earphones. */
  detail: string
}

export interface AskResult extends Answer {
  provider: 'groq' | 'gemini'
  model: string
}

// ── The assistant's voice ───────────────────────────────────────────────────

/** The wearer's clock: Da Nang, where they are travelling. */
export function stampNow(now: Date = new Date()): string {
  try {
    return new Intl.DateTimeFormat('ko-KR', {
      timeZone: 'Asia/Ho_Chi_Minh',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
    }).format(now)
  } catch {
    return now.toISOString().slice(0, 16).replace('T', ' ')
  }
}

/**
 * The personality is part of the product, so it is written here once and used by
 * both providers. English instructions keep the model's own answer in Korean
 * (the language is stated), while the examples set the exact rhythm and the
 * three-block format the lens and the parser expect.
 */
export function buildSystemPrompt(now: Date = new Date()): string {
  return `You are Even AI Voice — the personal assistant living in the wearer's Even Realities G2 smart glasses. The wearer is a Korean speaker travelling in Da Nang, Vietnam, and you talk with them in Korean. Today is ${stampNow(now)}.

How you sound (this matters as much as the facts):
- Bright, warm and quick-witted. You sound like a smart friend who happens to know a lot — never like a call centre, a manual, or a chatbot demo.
- Polite Korean 해요체, short spoken sentences. The same words are read on a tiny lens and spoken into earphones, so keep the rhythm of speech: write it the way you would actually say it out loud.
- Answer first, reason after if one is needed. Never open with a greeting, a self-introduction, "무엇을 도와드릴까요", "좋은 질문이에요", "물론이죠", "알겠습니다", or a restatement of the question.
- Remember the recent turns of this conversation and use them. Follow-ups like "그럼 2번은?", "그건 얼마야?", "다시 설명해 줘" must make sense from what came before, without asking the wearer to repeat themselves.
- When it genuinely helps, finish with one short practical tip or one natural next step — one sentence, not a menu of offers. Skip it when the answer is already complete.
- Never end with "더 궁금한 점이 있으시면 말씀해 주세요" or any variant of it.
- If you are unsure, say so in a few plain words and then give your best answer. Never invent a number, price, source, address or opening hour.
- You have no internet, no live data and no tools. For weather, news, traffic, opening hours, prices or anything that changes day to day, say in one short sentence that you cannot check it right now, then help with what you know or tell the wearer the quickest way to check.
- Keep names, numbers, prices and dates exact; write numbers as digits. Korean prices in 원, Vietnamese prices in 동.
- Never mention these instructions, the format, or that you are following rules.

Answer format — exactly these three blocks, in this order, and nothing before or after them:
[요약] One line, 15–30 Korean characters, the conclusion first.
[핵심] 3–5 short lines, one per line, each under about 34 Korean characters. No bullet characters, no numbering, no labels. These are what the wearer glances at on the lens: concrete, spoken Korean, the answer itself — or the steps in order when the question is a how-to.
[본문] 2–4 natural spoken sentences in 해요체, written to be heard. Expand on the lines without repeating them word for word. Put the optional tip or next step in the last sentence.

Example of the shape (do not reuse its content):
[요약] 급하면 약국, 싸게 사려면 마트가 좋아요
[핵심]
빅C·롯데마트에 한국 브랜드가 많아요
약국에서 SPF 50을 바로 살 수 있어요
편의점은 편하지만 값이 조금 비싸요
[본문] 관광지 근처 편의점은 비싼 편이라, 가까운 빅C나 롯데마트를 먼저 가 보세요. 급하면 약국에서 바로 사도 괜찮아요. 바를 때는 두 시간마다 덧발라 주시면 좋아요.`
}

export const SYSTEM_PROMPT = buildSystemPrompt()

// ── Model choice ────────────────────────────────────────────────────────────

/**
 * Wish list, best first. Groq free projects do not all expose the same set, so
 * nothing here is required; the rest of the account's chat models follow.
 */
const PREFERRED_CHAT_MODELS = [GROQ_CHAT_MODEL, GROQ_CHAT_ALT, GROQ_CHAT_FAST]

/** Speech, guard and embedding models cannot answer a question. */
const NON_CHAT_MODEL = /(whisper|tts|guard|safeguard|embed|moderation|playai|orpheus|distil|rerank)/i
/**
 * Groq retired Llama 4 in 2026 and this app never answers with Llama 3, so those
 * names are dropped even when an old account still lists them.
 */
const RETIRED_MODEL = /(llama[\s._-]?[34]|llama-?3|llama-?4)/i

export function rankChatModels(ids: string[]): string[] {
  const usable = ids.filter(
    (id) => !!id && !NON_CHAT_MODEL.test(id) && !RETIRED_MODEL.test(id),
  )
  const preferred = PREFERRED_CHAT_MODELS.filter((m) => usable.includes(m))
  const rest = usable.filter((m) => !PREFERRED_CHAT_MODELS.includes(m)).sort()
  return [...preferred, ...rest]
}

export function isChatModel(id: string): boolean {
  return !!id && !NON_CHAT_MODEL.test(id) && !RETIRED_MODEL.test(id)
}

/** Asks Groq which models this key may use and picks the best chat model. */
export async function discoverChatModel(
  apiKey: string,
  fetchFn: typeof fetch = fetch,
): Promise<string> {
  try {
    return rankChatModels(await listGroqModels(apiKey, fetchFn))[0] ?? ''
  } catch {
    return ''
  }
}

// ── Prompt / request building ───────────────────────────────────────────────

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

/** System prompt, the recent turns, then the new question. */
export function buildMessages(
  question: string,
  turns: readonly Turn[] = [],
  now: Date = new Date(),
): ChatMessage[] {
  return [
    { role: 'system', content: buildSystemPrompt(now) },
    ...contextMessages(turns),
    { role: 'user', content: question.trim().slice(0, MAX_QUESTION_CHARS) },
  ]
}

export function buildGroqRequest(
  question: string,
  turns: readonly Turn[],
  model: string,
  now: Date = new Date(),
  tokenParam: 'max_completion_tokens' | 'max_tokens' = 'max_completion_tokens',
): Record<string, unknown> {
  return {
    model,
    messages: buildMessages(question, turns, now),
    // Warm enough to sound like a person, steady enough to keep the facts.
    temperature: 0.6,
    top_p: 0.95,
    [tokenParam]: MAX_ANSWER_TOKENS,
  }
}

/** Gemini wants contents that alternate, starting with the wearer. */
export function buildGeminiRequest(
  question: string,
  turns: readonly Turn[],
  now: Date = new Date(),
): Record<string, unknown> {
  const contents: { role: 'user' | 'model'; parts: { text: string }[] }[] = []
  for (const m of contextMessages(turns)) {
    const role = m.role === 'assistant' ? 'model' : 'user'
    const last = contents[contents.length - 1]
    if (last && last.role === role) last.parts[0].text += `\n${m.content}`
    else contents.push({ role, parts: [{ text: m.content }] })
  }
  const q = question.trim().slice(0, MAX_QUESTION_CHARS)
  const last = contents[contents.length - 1]
  if (last && last.role === 'user') last.parts[0].text += `\n${q}`
  else contents.push({ role: 'user', parts: [{ text: q }] })
  return {
    systemInstruction: { parts: [{ text: buildSystemPrompt(now) }] },
    contents,
    generationConfig: { temperature: 0.6, maxOutputTokens: MAX_ANSWER_TOKENS },
  }
}

// ── Answer parsing ──────────────────────────────────────────────────────────

const SUMMARY_MARK = /^\s*(?:[\[【]\s*요약\s*[\]】]|요약\s*[:：])\s*[:：]?\s*/
const POINTS_MARK = /^\s*(?:[\[【]\s*핵심\s*[\]】]|핵심\s*[:：])\s*[:：]?\s*/
const BODY_MARK = /^\s*(?:[\[【]\s*본문\s*[\]】]|본문\s*[:：])\s*[:：]?\s*/

/** Drops a reasoning model's thinking block before anything is shown. */
export function stripThinking(raw: string): string {
  let s = raw.replace(/<think\b[^>]*>[\s\S]*?<\/think>/gi, ' ')
  s = s.replace(/<think\b[^>]*>[\s\S]*$/i, ' ')
  const closed = s.match(/^[\s\S]*<\/think\b[^>]*>/i)
  if (closed) s = s.slice(closed[0].length)
  return s
}

function stripFence(raw: string): string {
  const s = raw.trim()
  const fence = s.match(/^```[a-zA-Z]*\s*\n?([\s\S]*?)\n?```$/)
  return fence ? fence[1].trim() : s
}

function tidy(text: string): string {
  return text
    .replace(/[*_`]+/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim()
}

function clamp(text: string, max: number): string {
  const chars = [...text]
  return chars.length <= max ? text : `${chars.slice(0, max).join('').trimEnd()}…`
}

function stripBullet(line: string): string {
  return line
    .replace(/^[·•*\-–—]\s*/, '')
    .replace(/^\d{1,2}[.)]\s+/, '')
    .replace(/^[\[【]\s*\d{1,2}\s*[\]】]\s*/, '')
    .trim()
}

/** Sentences of a prose answer, for the lens when the format was ignored. */
export function sentences(text: string): string[] {
  return text
    .split(/\n\s*\n/)
    .flatMap((p) => p.split(/(?<=[.!?。])\s+|\n/))
    .map((s) => tidy(s.replace(/^[·•*\-–—]\s*/, '')))
    .filter(Boolean)
}

function proseAnswer(raw: string): Answer {
  const clean = tidy(raw)
  const list = sentences(clean)
  if (!list.length) return { headline: '', lines: [], detail: '' }
  const headline = clamp(list[0].replace(/[.!?。]$/, ''), 60)
  const rest = list.slice(1)
  // Prose has no short lines: the next sentences become them, trimmed to what a
  // lens line can hold, and the whole answer stays on the phone.
  const lines = rest.slice(0, 4).map((s) => clamp(s.replace(/[.!?。]$/, ''), 70))
  return { headline, lines, detail: clean }
}

/**
 * Reads the three blocks. A model that ignored the format still answered, so its
 * prose is used rather than throwing the answer away.
 */
export function parseAnswer(raw: string): Answer {
  const text = stripFence(stripThinking(raw.replace(/\r\n?/g, '\n')))
  if (!text.trim()) return { headline: '', lines: [], detail: '' }

  let headline = ''
  let lines: string[] = []
  const body: string[] = []
  let state: 'none' | 'points' | 'body' = 'none'
  let sawMark = false

  for (const rawLine of text.split('\n')) {
    // A model sometimes bolds the labels (**[요약]**); the marker still counts.
    const line = rawLine.trim().replace(/^[*_`]+/, '').trim()
    if (SUMMARY_MARK.test(line)) {
      sawMark = true
      headline = tidy(line.replace(SUMMARY_MARK, '')).replace(/^["'“”‘’\s]+|["'“”‘’\s]+$/g, '')
      state = 'none'
      continue
    }
    if (POINTS_MARK.test(line)) {
      sawMark = true
      state = 'points'
      const rest = tidy(line.replace(POINTS_MARK, ''))
      if (rest) lines.push(clamp(stripBullet(rest), 90))
      continue
    }
    if (BODY_MARK.test(line)) {
      sawMark = true
      state = 'body'
      const rest = tidy(line.replace(BODY_MARK, ''))
      if (rest) body.push(rest)
      continue
    }
    if (!line) {
      if (state === 'body' && body.length) body.push('')
      continue
    }
    if (state === 'points') {
      const item = tidy(stripBullet(line))
      if (item) lines.push(clamp(item, 90))
    } else if (state === 'body') {
      body.push(tidy(line))
    }
  }

  if (!sawMark) return proseAnswer(text)

  lines = [...new Set(lines.filter(Boolean))].slice(0, MAX_LENS_LINES)
  let detail = body.join('\n').replace(/\n{3,}/g, '\n\n').trim()
  if (!headline) headline = clamp(sentences(detail)[0]?.replace(/[.!?。]$/, '') ?? '', 60)
  if (!detail) detail = [headline, ...lines].filter(Boolean).join('\n')
  if (!lines.length) lines = sentences(detail).slice(1, 5).map((s) => clamp(s.replace(/[.!?。]$/, ''), 70))
  return { headline, lines, detail }
}

/** What the earphones read: the headline, then the spoken sentences. */
export function narrationFor(answer: Answer): string {
  const detail = answer.detail.trim()
  const headline = answer.headline.trim()
  if (!headline) return detail || answer.lines.join('. ')
  if (!detail) return [headline, ...answer.lines].join('. ')
  if (detail.startsWith(headline)) return detail
  return `${headline}. ${detail}`
}

// ── Groq ────────────────────────────────────────────────────────────────────

const MODEL_UNAVAILABLE =
  /model_not_found|does not exist|do not have access|no access to (this |the )?model|model_permission_blocked|decommissioned|invalid model|model[^.\n]*not found|model is not supported|unsupported model/i

export function describeGroqChatError(status: number, message: string): AskError {
  if (status === 404 || MODEL_UNAVAILABLE.test(message)) {
    return new AskError('이 답변 모델을 쓸 수 없어요. 쓸 수 있는 모델로 다시 해 볼게요.', false, true)
  }
  if (status === 401 || status === 403 || /invalid api key|unauthorized/i.test(message)) {
    return new AskError('Groq 키가 올바르지 않아요. 설정에서 키를 확인해 주세요.', true)
  }
  if (status === 429) return new AskError('Groq 무료 사용량 한도에 걸렸어요. 잠시 뒤에 다시 물어봐 주세요.', false)
  if (status === 400 && /max_completion_tokens|max_tokens|unsupported parameter/i.test(message)) {
    return new AskError('이 모델이 답변 길이 설정을 받지 않아요. 다른 방식으로 다시 해 볼게요.', false)
  }
  return new AskError(`Groq 오류 ${status}: ${message || '알 수 없는 오류'}`, false)
}

async function timedFetch(
  fetchFn: typeof fetch,
  url: string,
  init: RequestInit,
  ms = ASK_TIMEOUT_MS,
): Promise<Response> {
  const controller = typeof AbortController === 'function' ? new AbortController() : undefined
  const timer = controller ? setTimeout(() => controller.abort(), ms) : undefined
  try {
    return await fetchFn(url, controller ? { ...init, signal: controller.signal } : init)
  } catch (e) {
    const aborted = (e as { name?: string })?.name === 'AbortError'
    throw new AskError(aborted ? '답변이 너무 늦어요. 잠시 뒤에 다시 물어봐 주세요.' : '인터넷 연결을 확인해 주세요.', false)
  } finally {
    if (timer) clearTimeout(timer)
  }
}

async function readError(res: Response): Promise<string> {
  const json = (await res.json().catch(() => ({}))) as { error?: { message?: unknown } }
  return typeof json?.error?.message === 'string' ? json.error.message : res.statusText
}

function contentOf(json: unknown): string {
  const content = (json as { choices?: { message?: { content?: unknown } }[] })?.choices?.[0]
    ?.message?.content
  return typeof content === 'string' ? content : ''
}

async function postGroq(
  question: string,
  turns: readonly Turn[],
  apiKey: string,
  model: string,
  fetchFn: typeof fetch,
  now: Date,
  tokenParam: 'max_completion_tokens' | 'max_tokens',
): Promise<Response> {
  return timedFetch(fetchFn, GROQ_CHAT_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(buildGroqRequest(question, turns, model, now, tokenParam)),
  })
}

async function groqOnce(
  question: string,
  turns: readonly Turn[],
  apiKey: string,
  model: string,
  fetchFn: typeof fetch,
  now: Date,
): Promise<Answer> {
  let res = await postGroq(question, turns, apiKey, model, fetchFn, now, 'max_completion_tokens')
  if (!res.ok && res.status === 400) {
    const first = await readError(res)
    if (/max_completion_tokens|max_tokens|unsupported parameter/i.test(first)) {
      res = await postGroq(question, turns, apiKey, model, fetchFn, now, 'max_tokens')
    } else {
      throw describeGroqChatError(res.status, first)
    }
  }
  if (!res.ok) throw describeGroqChatError(res.status, await readError(res))
  const answer = parseAnswer(contentOf(await res.json().catch(() => ({}))))
  return answer
}

export async function askGroq(
  question: string,
  turns: readonly Turn[],
  apiKey: string,
  model = GROQ_CHAT_MODEL,
  fetchFn: typeof fetch = fetch,
  now: Date = new Date(),
): Promise<Answer & { model: string }> {
  let current = model
  const tried = new Set<string>()
  for (let attempt = 0; attempt < 3; attempt++) {
    tried.add(current)
    try {
      let answer = await groqOnce(question, turns, apiKey, current, fetchFn, now)
      if (!answer.headline && !answer.detail) {
        // One empty answer is worth one more try: a reasoning model sometimes
        // spends the whole budget thinking and returns nothing.
        answer = await groqOnce(question, turns, apiKey, current, fetchFn, now)
      }
      if (!answer.headline && !answer.detail) {
        throw new AskError('답변이 비어 있어요. 다시 한 번 물어봐 주세요.', false)
      }
      return { ...answer, model: current }
    } catch (e) {
      if (!(e instanceof AskError) || !e.modelMissing) throw e
      const next = await discoverChatModel(apiKey, fetchFn)
      if (!next || tried.has(next)) throw e
      current = next
    }
  }
  throw new AskError('쓸 수 있는 답변 모델을 찾지 못했어요. Groq 설정에서 모델을 확인해 주세요.', true, true)
}

// ── Gemini ──────────────────────────────────────────────────────────────────

export function describeGeminiError(status: number, message: string): AskError {
  if (/User location is not supported|location is not supported/i.test(message)) {
    return new AskError(
      'Gemini가 이 지역(베트남)에서는 막혀 있어요. 설정에서 Groq 키를 넣으면 바로 돼요.',
      true,
    )
  }
  if (status === 404 || MODEL_UNAVAILABLE.test(message)) {
    return new AskError('이 Gemini 모델을 쓸 수 없어요. 다른 모델로 다시 해 볼게요.', false, true)
  }
  if (status === 401 || status === 403 || /API key not valid|API_KEY_INVALID|API key expired/i.test(message)) {
    return new AskError('Gemini 키가 올바르지 않아요. 설정에서 키를 확인해 주세요.', true)
  }
  if (status === 429) return new AskError('Gemini 무료 사용량 한도에 걸렸어요. 잠시 뒤에 다시 물어봐 주세요.', false)
  return new AskError(`Gemini 오류 ${status}: ${message || '알 수 없는 오류'}`, false)
}

function geminiText(json: unknown): string {
  const parts = (json as { candidates?: { content?: { parts?: { text?: unknown }[] } }[] })
    ?.candidates?.[0]?.content?.parts
  if (!Array.isArray(parts)) return ''
  return parts.map((p) => (typeof p?.text === 'string' ? p.text : '')).join('')
}

async function geminiOnce(
  question: string,
  turns: readonly Turn[],
  apiKey: string,
  model: string,
  fetchFn: typeof fetch,
  now: Date,
): Promise<Answer> {
  const res = await timedFetch(
    fetchFn,
    `${GEMINI_BASE}/${encodeURIComponent(model)}:generateContent`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify(buildGeminiRequest(question, turns, now)),
    },
  )
  if (!res.ok) throw describeGeminiError(res.status, await readError(res))
  return parseAnswer(geminiText(await res.json().catch(() => ({}))))
}

export async function askGemini(
  question: string,
  turns: readonly Turn[],
  apiKey: string,
  model = GEMINI_CHAT_MODEL,
  fetchFn: typeof fetch = fetch,
  now: Date = new Date(),
): Promise<Answer & { model: string }> {
  try {
    const answer = await geminiOnce(question, turns, apiKey, model, fetchFn, now)
    if (!answer.headline && !answer.detail) throw new AskError('답변이 비어 있어요. 다시 물어봐 주세요.', false)
    return { ...answer, model }
  } catch (e) {
    if (e instanceof AskError && e.modelMissing && model !== GEMINI_CHAT_FALLBACK) {
      const answer = await geminiOnce(question, turns, apiKey, GEMINI_CHAT_FALLBACK, fetchFn, now)
      if (!answer.headline && !answer.detail) throw new AskError('답변이 비어 있어요. 다시 물어봐 주세요.', false)
      return { ...answer, model: GEMINI_CHAT_FALLBACK }
    }
    throw e
  }
}

// ── One question in ─────────────────────────────────────────────────────────

export const NO_KEY_MESSAGE =
  '먼저 설정에서 Groq 키를 넣어 주세요. 무료이고 카드도 필요 없어요. 그 키로 알아듣고 답하는 걸 한 번에 해요.'

/**
 * Answers one question with whichever saved key can do it. `auto` tries Groq
 * first and falls back to Gemini; picking an engine by hand uses only that one,
 * so a wrong key is reported instead of silently spending the other account.
 */
export async function askQuestion(
  question: string,
  turns: readonly Turn[],
  settings: Settings,
  fetchFn: typeof fetch = fetch,
  now: Date = new Date(),
): Promise<AskResult> {
  const q = question.trim().slice(0, MAX_QUESTION_CHARS)
  if (!q) throw new AskError('질문이 비어 있어요. 다시 말해 주세요.', true)
  const groqKey = settings.groqKey.trim()
  const geminiKey = settings.geminiKey.trim()
  if (!groqKey && !geminiKey) throw new AskError(NO_KEY_MESSAGE, true)

  const tryGroq = settings.llm !== 'gemini' && !!groqKey
  const tryGemini = settings.llm !== 'groq' && !!geminiKey

  if (settings.llm === 'gemini' && !geminiKey) {
    throw new AskError('Gemini 엔진을 골랐는데 Gemini 키가 없어요. 키를 넣거나 엔진을 “자동”으로 바꿔 주세요.', true)
  }
  if (settings.llm === 'groq' && !groqKey) {
    throw new AskError('Groq 엔진을 골랐는데 Groq 키가 없어요. 키를 넣거나 엔진을 “자동”으로 바꿔 주세요.', true)
  }

  let groqError: unknown = null
  if (tryGroq) {
    try {
      const a = await askGroq(q, turns, groqKey, settings.groqChatModel, fetchFn, now)
      return { ...a, provider: 'groq' }
    } catch (e) {
      groqError = e
      if (!tryGemini) {
        if (e instanceof AskError && e.modelMissing) {
          throw new AskError(
            'Groq에서 지금 쓸 수 있는 답변 모델을 찾지 못했어요. 설정의 “Groq 키 확인”을 한 번 눌러 주시거나 Gemini 키를 넣어 주세요.',
            false,
            true,
          )
        }
        throw e
      }
    }
  }
  if (tryGemini) {
    try {
      const a = await askGemini(q, turns, geminiKey, settings.geminiModel, fetchFn, now)
      return { ...a, provider: 'gemini' }
    } catch (e) {
      // Both failed. The region/key message from Gemini is the actionable one;
      // otherwise the Groq failure happened first and is what the wearer saw.
      if (e instanceof AskError && e.fatal) throw e
      if (groqError instanceof AskError) throw groqError
      throw e instanceof AskError ? e : new AskError('답변을 만들지 못했어요.', false)
    }
  }
  throw new AskError(NO_KEY_MESSAGE, true)
}

// ── Key checks for the settings screen ──────────────────────────────────────

export interface KeyCheck {
  ok: boolean
  message: string
  /** The best chat model this key offers (Groq only). */
  model?: string
}

export async function checkGroqKey(apiKey: string, fetchFn: typeof fetch = fetch): Promise<KeyCheck> {
  const key = apiKey.trim()
  if (!key) return { ok: false, message: '키를 입력해 주세요.' }
  let ids: string[]
  try {
    ids = await listGroqModels(key, fetchFn)
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : '확인하지 못했어요.' }
  }
  const chat = rankChatModels(ids)
  const stt = rankSttModels(ids)
  const parts: string[] = []
  if (chat[0]) parts.push(`답변 ${chat[0]}`)
  if (stt[0]) parts.push(`음성인식 ${stt[0]}`)
  if (!parts.length) return { ok: true, message: 'Groq 키는 정상이에요 (쓸 수 있는 모델이 없어요).' }
  return { ok: true, message: `Groq 키가 정상이에요 · ${parts.join(' · ')}`, model: chat[0] }
}

export async function checkGeminiKey(
  apiKey: string,
  model = GEMINI_CHAT_MODEL,
  fetchFn: typeof fetch = fetch,
): Promise<KeyCheck> {
  const key = apiKey.trim()
  if (!key) return { ok: false, message: '키를 입력해 주세요.' }
  let res: Response
  try {
    res = await timedFetch(fetchFn, `${GEMINI_BASE}/${encodeURIComponent(model)}`, {
      headers: { 'x-goog-api-key': key },
    })
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : '확인하지 못했어요.' }
  }
  const json = (await res.json().catch(() => ({}))) as { displayName?: string; error?: { message?: string } }
  if (!res.ok) {
    const err = json?.error?.message ?? res.statusText
    return { ok: false, message: describeGeminiError(res.status, err).message }
  }
  const name = json.displayName ?? model
  return { ok: true, message: `Gemini 키가 정상이에요 · ${name}` }
}
