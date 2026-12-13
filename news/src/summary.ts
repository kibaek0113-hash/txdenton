// (선택) 클릭한 기사를 3줄로 줄여 주는 AI. 키가 없으면 이 파일은 아무 일도
// 하지 않고, 앱은 RSS 가 준 관련 헤드라인으로 그대로 돈다.
//
// 키를 넣었을 때 하는 일은 "요약"이지 "기사 쓰기"가 아니다. 근거는 제목과
// 관련 헤드라인뿐이고, 프롬프트가 사실을 더하지 말라고 못 박는다. 구글 뉴스
// RSS 에는 본문이 없으므로, 없는 내용을 지어내는 쪽이 차라리 요약을 안 하는
// 것보다 나쁘다.

import type { NewsItem } from './rss'

export type AiProvider = 'groq' | 'gemini'

export const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions'
/** 무료로 쓰는 빠른 모델. 계정이 이 이름을 거절하면 아래 대체 이름을 쓴다. */
export const GROQ_SUMMARY_MODEL = 'openai/gpt-oss-20b'
export const GROQ_SUMMARY_ALT = 'qwen/qwen3-32b'
export const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta/models'
export const GEMINI_SUMMARY_MODEL = 'gemini-2.5-flash'
export const GEMINI_SUMMARY_FALLBACK = 'gemini-flash-latest'

export const SUMMARY_TIMEOUT_MS = 20000
/** 한 줄은 안경에서 한 줄로 읽히도록 짧게. */
export const MAX_LINE_CHARS = 60
export const LINES_WANTED = 3

export const SYSTEM_PROMPT = [
  '너는 한국 뉴스 편집자다. 주어진 제목과 관련 헤드라인만 근거로, 이 기사의 핵심을 3줄로 정리한다.',
  '규칙:',
  '- 주어진 글에 없는 사실·숫자·인용을 절대 더하지 않는다.',
  '- 각 줄은 40자 안쪽의 평범한 한국어 문장으로 쓴다(헤드라인 말투 금지).',
  '- 번호, 불릿, 따옴표, 머리말 없이 3줄만 답한다.',
  '- 재료가 부족하면 있는 것만 3줄 안에서 정리한다.',
].join('\n')

export function summaryUserPrompt(item: NewsItem, related: string[] = []): string {
  const lines = [
    `제목: ${item.title}`,
    item.source ? `매체: ${item.source}` : '',
    related.length ? `관련 헤드라인:\n${related.map((r) => `- ${r}`).join('\n')}` : '관련 헤드라인: 없음',
  ].filter(Boolean)
  return lines.join('\n')
}

/**
 * 모델의 답 → 3줄. 번호·불릿·따옴표를 떼고, 빈 줄을 버리고, 너무 긴 줄은 자른다.
 * 문장이 3개보다 적으면 있는 만큼만 돌려준다(빈 줄로 채우지 않는다).
 */
export function parseSummary(text: string, max = LINES_WANTED): string[] {
  const out: string[] = []
  for (const raw of String(text ?? '').split(/\n+/)) {
    let line = raw.trim()
    if (!line) continue
    line = line.replace(/^[-•·*]\s*/, '').replace(/^\d+[.)]\s*/, '').replace(/^["'“”]\s*/, '').trim()
    line = line.replace(/\s+/g, ' ')
    if (!line) continue
    if (line.length > MAX_LINE_CHARS) {
      // '…' 자리까지 합쳐 MAX_LINE_CHARS 를 넘지 않게 한 글자 비워 둔다.
      const cut = line.slice(0, MAX_LINE_CHARS - 1)
      const at = cut.lastIndexOf(' ')
      line = `${(at > MAX_LINE_CHARS / 2 ? cut.slice(0, at) : cut).trimEnd()}…`
    }
    out.push(line)
    if (out.length >= max) break
  }
  return out
}

export interface SummaryResult {
  ok: boolean
  lines: string[]
  provider: AiProvider | null
  message?: string
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

function defaultFetch(input: string, init?: RequestInit): Promise<Response> {
  const f = (globalThis as { fetch?: typeof fetch }).fetch
  if (!f) return Promise.reject(new Error('fetch is not available here'))
  return f(input, init)
}

function geminiText(json: unknown): string {
  const parts = (json as { candidates?: { content?: { parts?: { text?: unknown }[] } }[] })?.candidates?.[0]
    ?.content?.parts
  if (!Array.isArray(parts)) return ''
  return parts.map((p) => (typeof p?.text === 'string' ? p.text : '')).join('')
}

async function askGroq(
  prompt: { system: string; user: string },
  key: string,
  model: string,
  f: FetchLike,
): Promise<SummaryResult> {
  const res = await f(GROQ_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model,
      temperature: 0.2,
      max_tokens: 300,
      messages: [
        { role: 'system', content: prompt.system },
        { role: 'user', content: prompt.user },
      ],
    }),
    signal: AbortSignal.timeout(SUMMARY_TIMEOUT_MS),
  })
  const data = (await res.json().catch(() => null)) as
    | { choices?: { message?: { content?: string } }[]; error?: { message?: string } }
    | null
  if (!res.ok) {
    const detail = data?.error?.message || ''
    if (res.status === 401 || res.status === 403) {
      return { ok: false, lines: [], provider: 'groq', message: 'Groq 키가 올바르지 않습니다.' }
    }
    if (res.status === 429) {
      return { ok: false, lines: [], provider: 'groq', message: 'Groq 무료 한도에 걸렸습니다. 잠시 뒤 다시.' }
    }
    if (res.status === 404 || /model/i.test(detail)) {
      return { ok: false, lines: [], provider: 'groq', message: `이 Groq 모델을 쓸 수 없습니다: ${detail || model}` }
    }
    return { ok: false, lines: [], provider: 'groq', message: `Groq 오류 ${res.status}: ${detail || '알 수 없음'}` }
  }
  const lines = parseSummary(data?.choices?.[0]?.message?.content ?? '')
  if (!lines.length) return { ok: false, lines: [], provider: 'groq', message: '요약이 비어 있습니다.' }
  return { ok: true, lines, provider: 'groq' }
}

async function askGemini(
  prompt: { system: string; user: string },
  key: string,
  model: string,
  f: FetchLike,
): Promise<SummaryResult> {
  const url = `${GEMINI_BASE}/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`
  const res = await f(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: prompt.system }] },
      contents: [{ role: 'user', parts: [{ text: prompt.user }] }],
      generationConfig: { temperature: 0.2, maxOutputTokens: 300 },
    }),
    signal: AbortSignal.timeout(SUMMARY_TIMEOUT_MS),
  })
  const data = (await res.json().catch(() => null)) as { error?: { message?: string } } | null
  if (!res.ok) {
    const detail = data?.error?.message || ''
    if (/User location is not supported/i.test(detail)) {
      return { ok: false, lines: [], provider: 'gemini', message: 'Gemini가 이 지역에서는 막혀 있습니다. Groq 키를 쓰세요.' }
    }
    if (res.status === 400 && /API key not valid|API_KEY_INVALID/i.test(detail)) {
      return { ok: false, lines: [], provider: 'gemini', message: 'Gemini 키가 올바르지 않습니다.' }
    }
    if (res.status === 429) {
      return { ok: false, lines: [], provider: 'gemini', message: 'Gemini 무료 한도에 걸렸습니다. 잠시 뒤 다시.' }
    }
    if (res.status === 404) {
      return { ok: false, lines: [], provider: 'gemini', message: `이 Gemini 모델을 쓸 수 없습니다: ${model}` }
    }
    return { ok: false, lines: [], provider: 'gemini', message: `Gemini 오류 ${res.status}: ${detail || '알 수 없음'}` }
  }
  const lines = parseSummary(geminiText(data))
  if (!lines.length) return { ok: false, lines: [], provider: 'gemini', message: '요약이 비어 있습니다.' }
  return { ok: true, lines, provider: 'gemini' }
}

export interface AiSettings {
  provider: AiProvider | null
  groqKey: string
  groqModel: string
  geminiKey: string
  geminiModel: string
}

/**
 * 기사 하나를 3줄로. 키가 없거나 모델이 실패하면 ok:false 를 돌려주고, 부르는
 * 쪽은 RSS 의 관련 헤드라인을 그대로 쓴다(요약이 없다고 기사가 안 보이면 안 된다).
 */
export async function summarize(
  item: NewsItem,
  ai: AiSettings,
  related: string[],
  opts: { fetchFn?: FetchLike } = {},
): Promise<SummaryResult> {
  const provider = ai.provider
  if (!provider) return { ok: false, lines: [], provider: null, message: 'AI 키가 없습니다.' }
  const f = opts.fetchFn ?? defaultFetch
  const prompt = { system: SYSTEM_PROMPT, user: summaryUserPrompt(item, related) }
  try {
    if (provider === 'groq') {
      const first = await askGroq(prompt, ai.groqKey, ai.groqModel, f)
      if (first.ok) return first
      // 모델 이름이 틀렸을 때만 대체 이름으로 한 번 더.
      if (/모델을 쓸 수 없습니다/.test(first.message ?? '') && ai.groqModel !== GROQ_SUMMARY_ALT) {
        return askGroq(prompt, ai.groqKey, GROQ_SUMMARY_ALT, f)
      }
      return first
    }
    const first = await askGemini(prompt, ai.geminiKey, ai.geminiModel, f)
    if (first.ok) return first
    if (/모델을 쓸 수 없습니다/.test(first.message ?? '') && ai.geminiModel !== GEMINI_SUMMARY_FALLBACK) {
      return askGemini(prompt, ai.geminiKey, GEMINI_SUMMARY_FALLBACK, f)
    }
    return first
  } catch (err) {
    const message = err instanceof Error && err.name === 'TimeoutError' ? '요약이 늦어 그만두었습니다.' : '요약을 만들지 못했습니다.'
    return { ok: false, lines: [], provider, message }
  }
}

export interface KeyCheck {
  ok: boolean
  message: string
  model?: string
}

/** “키 확인” 버튼: 그 키로 실제로 한 번 물어본다. */
export async function checkKey(
  provider: AiProvider,
  key: string,
  model: string,
  opts: { fetchFn?: FetchLike } = {},
): Promise<KeyCheck> {
  const trimmed = key.trim()
  if (!trimmed) return { ok: false, message: '키를 입력하세요.' }
  const f = opts.fetchFn ?? defaultFetch
  const prompt = { system: SYSTEM_PROMPT, user: '제목: 키 확인\n관련 헤드라인: 없음' }
  try {
    const result = provider === 'groq' ? await askGroq(prompt, trimmed, model, f) : await askGemini(prompt, trimmed, model, f)
    if (result.ok) return { ok: true, message: `확인됨 · ${provider === 'groq' ? 'Groq' : 'Gemini'} · ${model}`, model }
    return { ok: false, message: result.message ?? '확인하지 못했습니다.' }
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : '확인하지 못했습니다.' }
  }
}
