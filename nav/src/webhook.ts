// MacroDroid 트리거로 이어폰에 말을 걸는 길.
//
// Even 앱의 안드로이드 WebView 는 window.speechSynthesis 를 막아 두어서, 앱
// 안에서는 스스로 말할 수 없다. 폰은 주머니 속에서도 목소리를 낼 수 있고,
// MacroDroid 가 그 목소리다: 앱이 자기 트리거 주소로 문장을 POST 하면 매크로가
// 본문을 읽는다. 본문은 문장 하나뿐이고(text/plain — preflight 없음),
// __STOP__ 이면 매크로가 읽던 소리를 멈춘다.

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

export const STOP_BODY = '__STOP__'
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

/** MacroDroid 트리거 URL 은 경로에 토큰이 있어 그대로 둔다(앞뒤 공백만 턴다). */
export function normalizeWebhookUrl(raw: unknown): string {
  const text = typeof raw === 'string' ? raw.trim() : ''
  if (!text) return ''
  if (/^[a-z][a-z0-9+.-]*:/i.test(text) && !/^https?:/i.test(text)) return ''
  const candidate = /^https?:/i.test(text) ? text : `https://${text}`
  try {
    const u = new URL(candidate)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return ''
    if (!hostIsPlausible(u.hostname)) return ''
    return candidate
  } catch {
    return ''
  }
}

export function hasSpeechWebhook(url: unknown): boolean {
  return !!normalizeWebhookUrl(url)
}

export interface WebhookAnswer {
  ok: boolean
  message?: string
}

/** 문장 하나를 트리거로 보낸다. */
export async function postWebhook(
  url: unknown,
  body: string,
  f: FetchLike = defaultFetch,
): Promise<WebhookAnswer> {
  const target = normalizeWebhookUrl(url)
  if (!target) return { ok: false, message: 'MacroDroid 웹훅 주소를 확인해 주세요.' }
  if (!String(body ?? '').trim()) return { ok: false, message: '읽을 문장이 없어요.' }
  try {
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

/** 읽던 소리를 멈추게 한다. */
export async function sendStopWebhook(url: unknown, f: FetchLike = defaultFetch): Promise<WebhookAnswer> {
  return postWebhook(url, STOP_BODY, f)
}

/**
 * 턴 안내 한 줄을 이어폰으로. 안경 화면에 있는 기호(`>>>`)는 읽지 않고 말로
 * 바꾼다: ">>>" → "오른쪽".
 */
export function speechText(line: string): string {
  return String(line ?? '')
    .replace(/>>>/g, '오른쪽')
    .replace(/<<</g, '왼쪽')
    .replace(/\^\^\^/g, '직진')
    .replace(/\(U\)/g, '유턴')
    .replace(/\(O\)/g, '로터리')
    .replace(/\*+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** 턴 안내를 이어폰으로 보낸다(보낼 문장이 없으면 조용히 넘어간다). */
export async function sendSpeech(
  url: unknown,
  line: string,
  f: FetchLike = defaultFetch,
): Promise<WebhookAnswer> {
  const text = speechText(line)
  if (!text) return { ok: false, message: '읽을 문장이 없어요.' }
  return postWebhook(url, text, f)
}
