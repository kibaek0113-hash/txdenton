// MacroDroid 이어폰 읽기 + 중계 주소 정리.
//
// Even 앱의 WebView 에는 음성 엔진이 없다. 그래서 읽어 주기는 두 갈래다.
//   · 브라우저/일반 웹뷰: tts.ts 의 폰 음성(Web Speech)
//   · Even 앱: 이 웹훅으로 글을 보내고 MacroDroid 가 폰 음성으로 읽는다.
// 보내는 것은 POST **본문**(text/plain, UTF-8)이다. GET ?text= 로 보내면 매크로의
// 변수에 "text=..." 가 통째로 들어와 한 번 실패한 적이 있다(다른 앱들의 1.0.3).
// 정지는 같은 주소로 본문이 __STOP__ 으로 간다.

export const STOP_BODY = '__STOP__'
export const WEBHOOK_CONTENT_TYPE = 'text/plain;charset=UTF-8'

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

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
  if (/^[a-z][a-z0-9+.-]*:/i.test(text)) return ''
  return `https://${text}`
}

/** MacroDroid 트리거 주소는 경로·쿼리를 그대로 둔다(앞뒤 공백만 다듬는다). */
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

export interface PostResult {
  ok: boolean
  message?: string
}

export async function postWebhook(url: unknown, body: string, f: FetchLike = defaultFetch): Promise<PostResult> {
  const target = normalizeWebhookUrl(url)
  if (!target) return { ok: false, message: 'MacroDroid 웹훅 주소를 확인해 주세요.' }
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
    return { ok: false, message: 'MacroDroid 웹훅을 부르지 못했습니다. 주소와 인터넷을 확인하세요.' }
  }
}

/** 지금 기사(제목 + 핵심 3줄)를 이어폰으로 읽게 한다. */
export async function sendSpeechWebhook(url: unknown, text: string, f: FetchLike = defaultFetch): Promise<PostResult> {
  const line = text.trim()
  if (!line) return { ok: false, message: '읽을 내용이 없습니다.' }
  return postWebhook(url, line, f)
}

/** 읽는 중 정지: 폰만 자기 음성을 멈출 수 있어 __STOP__ 을 보낸다. */
export async function sendStopWebhook(url: unknown, f: FetchLike = defaultFetch): Promise<PostResult> {
  return postWebhook(url, STOP_BODY, f)
}
