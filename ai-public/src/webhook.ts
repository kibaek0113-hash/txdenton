// The MacroDroid trigger that speaks through the phone's own voice.
//
// Why it exists: the Even app's Android WebView blocks `window.speechSynthesis`,
// so inside the app this screen cannot speak the answer itself. A phone in a
// pocket still has a voice, and MacroDroid can reach it: the app posts the line
// to the wearer's own trigger URL, and their macro reads the body with TTS.
//
// The body is the line, nothing else. 1.0.2-era guide builds sent the text as a
// query parameter (`?text=…`), which MacroDroid's webhook trigger handed to the
// macro as `"Text"` / `"text=…"` through `{webhook_query_params}` instead of the
// narration. `text/plain` is CORS-safelisted, so a POST with the line as its
// body stays a simple request (no preflight) and the macro's
// “문자열 변수에 본문 저장” receives the clean UTF-8 text.

import { SPEECH_MAX_CHARS, speechText } from './spoken'

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

/** The body that asks MacroDroid to stop the line it is reading. */
export const STOP_BODY = '__STOP__'

/** The type the line is sent as (CORS-safelisted, so no preflight). */
export const WEBHOOK_CONTENT_TYPE = 'text/plain;charset=UTF-8'

function defaultFetch(input: string, init?: RequestInit): Promise<Response> {
  const f = (globalThis as { fetch?: typeof fetch }).fetch
  if (!f) return Promise.reject(new Error('fetch is not available here'))
  return f(input, init)
}

function hostIsPlausible(hostname: string): boolean {
  if (!hostname) return false
  if (hostname === 'localhost') return true
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(hostname)) return true
  return hostname.includes('.')
}

function withScheme(text: string): string {
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) return text
  // "javascript:alert(1)" must not become "https://javascript:alert(1)".
  if (/^[a-z][a-z0-9+.-]*:/i.test(text)) return ''
  return `https://${text}`
}

/**
 * A MacroDroid trigger URL keeps its own path and query (only trimmed): the
 * trigger token lives in the path. Returns '' when it cannot be a trigger.
 */
export function normalizeWebhookUrl(raw: unknown): string {
  const text = typeof raw === 'string' ? raw.trim() : ''
  if (!text) return ''
  const candidate = withScheme(text)
  if (!candidate) return ''
  try {
    const u = new URL(candidate)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return ''
    if (!hostIsPlausible(u.hostname)) return ''
    return candidate
  } catch {
    return ''
  }
}

export interface WebhookAnswer {
  ok: boolean
  message?: string
  /** The line that was posted, when the answer was cleaned for speech first. */
  spoken?: string
}

/** True when a trigger address is saved, so MacroDroid can read for this app. */
export function hasSpeechWebhook(url: unknown): boolean {
  return !!normalizeWebhookUrl(url)
}

/** Posts one body to the trigger. */
export async function postWebhook(
  url: unknown,
  body: string,
  f: FetchLike = defaultFetch,
): Promise<WebhookAnswer> {
  const target = normalizeWebhookUrl(url)
  if (!target) return { ok: false, message: 'MacroDroid 웹훅 주소를 확인해 주세요.' }
  try {
    // no-cors: the macro only needs the hit. Reading a cross-origin answer is
    // blocked in the WebView and nothing here uses it.
    await f(target, {
      method: 'POST',
      mode: 'no-cors',
      cache: 'no-store',
      headers: { 'Content-Type': WEBHOOK_CONTENT_TYPE },
      body,
    })
    return { ok: true }
  } catch {
    return { ok: false, message: 'MacroDroid 웹훅을 부르지 못했어요. 주소와 인터넷을 확인해 주세요.' }
  }
}

/**
 * Hands one answer to MacroDroid as the POST body.
 *
 * 1.4.1: the answer is read, not displayed, so it goes out as speech: markdown,
 * links, emoji and a tail past a couple of sentences are dropped (spoken.ts).
 * `maxChars` is for a caller whose line must be read whole (a translated
 * sentence), which passes `SPEECH_MAX_WHOLE`. The signals (`__STOP__`,
 * `__MEDIA_*`, `__CAMERA__`) never pass through here — every one of them is
 * posted as it is by `postWebhook`.
 */
export async function sendSpeechWebhook(
  url: unknown,
  text: string,
  f: FetchLike = defaultFetch,
  opts: { maxChars?: number } = {},
): Promise<WebhookAnswer> {
  const line = speechText(text, opts.maxChars ?? SPEECH_MAX_CHARS)
  if (!line) return { ok: false, message: '읽을 답변이 없어요.' }
  const answer = await postWebhook(url, line, f)
  return answer.ok ? { ...answer, spoken: line } : answer
}

/** Cuts a line MacroDroid is already reading. */
export async function sendStopWebhook(
  url: unknown,
  f: FetchLike = defaultFetch,
): Promise<WebhookAnswer> {
  return postWebhook(url, STOP_BODY, f)
}
