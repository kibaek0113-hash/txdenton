// 💬 Important notifications, from the phone's automation to the wearer's eye.
//
// MacroDroid POSTs a line to the relay (`?action=notify&token=…`), this app asks
// for it (`?action=notify_poll&token=…`) while it is on screen, and what arrives
// is drawn over the idle dashboard for a few seconds before the dashboard comes
// back. The secret lives in the token: whoever has it can put a line in the
// wearer's lens, so it is generated here, long and random, and never a word.

import { sanitizeLensText, wrap } from './lens'
import type { DashboardGeometry } from './stocks'

export interface NotifyItem {
  id: string
  /** The posting app's name, as the wearer knows it ("카카오톡"). */
  app: string
  title: string
  text: string
  /** ISO timestamp from the relay. */
  at: string
}

/** 24 characters of a 32-letter alphabet: far past guessing, still copyable. */
export const NOTIFY_TOKEN_LENGTH = 24
const ALPHABET = 'abcdefghijkmnopqrstuvwxyz23456789'

/** How often a visible app asks the relay. One KV read, no Yahoo, no model. */
export const NOTIFY_POLL_MS = 4500
export const WATCH_TIMEOUT_MS = 8000

/** Seconds a notification stays in the lens before the dashboard returns. */
export const DEFAULT_NOTIFY_SEC = 5
export const NOTIFY_SEC_CHOICES = [5, 8, 12]

export function clampNotifySec(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(n)) return DEFAULT_NOTIFY_SEC
  return Math.min(30, Math.max(3, Math.round(n)))
}

function defaultRand(max: number): number {
  const c = typeof globalThis.crypto !== 'undefined' ? globalThis.crypto : undefined
  if (c && typeof c.getRandomValues === 'function') {
    const buf = new Uint32Array(1)
    c.getRandomValues(buf)
    return buf[0] % max
  }
  // No secure source (an old WebView): fall back, and be longer to compensate.
  return Math.floor(Math.random() * max)
}

/**
 * The secret this device's notifications arrive under. Never a word anyone
 * knows (the plan's `damu777` is exactly what this must not be): 24 characters
 * picked at random from a 32-letter alphabet.
 */
export function generateNotifyToken(rand: (max: number) => number = defaultRand): string {
  const out: string[] = []
  for (let i = 0; i < NOTIFY_TOKEN_LENGTH; i++) out.push(ALPHABET[rand(ALPHABET.length)])
  return out.join('')
}

/** True when the token is long enough to be a secret rather than a guess. */
export function usableNotifyToken(token: string | null | undefined): boolean {
  const t = String(token || '').trim()
  return t.length >= 16 && t.length <= 200 && /^[A-Za-z0-9_-]+$/.test(t)
}

/** The URL the user pastes into MacroDroid (add &title= / &text= / &app=). */
export function notifyUrl(relayUrl: string, token: string): string {
  const base = String(relayUrl || '').trim()
  if (!base || !token) return ''
  try {
    const url = new URL(base)
    url.searchParams.set('action', 'notify')
    url.searchParams.set('token', token)
    return url.toString()
  } catch {
    return ''
  }
}

/** The URL this app polls. */
export function notifyPollUrl(relayUrl: string, token: string): string {
  const base = String(relayUrl || '').trim()
  if (!base || !token) return ''
  try {
    const url = new URL(base)
    url.searchParams.set('action', 'notify_poll')
    url.searchParams.set('token', token)
    return url.toString()
  } catch {
    return ''
  }
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

/** The first line that has something in it. */
export function firstLine(value: string | null | undefined): string {
  for (const line of String(value || '').split(/\r?\n/)) {
    const trimmed = line.trim()
    if (trimmed) return trimmed
  }
  return ''
}

/** The relay's answer, or null when there is nothing to show. */
export function parseNotifyResponse(json: unknown): NotifyItem | null {
  if (!json || typeof json !== 'object' || Array.isArray(json)) return null
  const body = json as Record<string, unknown>
  if (body.ok !== true) return null
  const raw = body.notification
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const n = raw as Record<string, unknown>
  const title = text(n.title)
  const content = text(n.text)
  if (!title && !content) return null
  const id = text(n.id) || `${text(n.at)}|${title}`
  return {
    id,
    app: text(n.app) || '알림',
    title: title || firstLine(content),
    text: content,
    at: text(n.at) || new Date().toISOString(),
  }
}

function timeoutSignal(ms: number): AbortSignal | undefined {
  try {
    if (typeof AbortController !== 'function') return undefined
    const controller = new AbortController()
    setTimeout(() => controller.abort(), ms)
    return controller.signal
  } catch {
    return undefined
  }
}

/**
 * One gentle ask. Any failure means "nothing new" — a relay that is down must
 * never put an error in the wearer's eye while they are just standing there.
 */
export async function pollNotification(
  relayUrl: string,
  token: string,
  fetchImpl: typeof fetch = fetch,
): Promise<NotifyItem | null> {
  const url = notifyPollUrl(relayUrl, token)
  if (!url) return null
  try {
    const res = await fetchImpl(url, {
      headers: { Accept: 'application/json' },
      signal: timeoutSignal(WATCH_TIMEOUT_MS),
    })
    if (!res.ok) return null
    return parseNotifyResponse(await res.json())
  } catch {
    return null
  }
}

export interface NotifyPopup {
  status: string
  body: string
}

/**
 * What the lens shows for a moment: `[알림 · 카카오톡] 엄마` and the first line
 * of the message under it, wrapped to the lens. Six lines at most — the lens
 * shows nine, and a notification should not fill the eye.
 */
export function buildNotifyPopup(
  item: NotifyItem,
  geo: DashboardGeometry,
  maxLines = 6,
): NotifyPopup {
  const app = (item.app || '알림').trim() || '알림'
  const title = item.title.trim()
  const body = firstLine(item.text)
  const head = san(`[알림 · ${app}] ${title || body || '새 알림'}`)
  const lines = wrap(head, geo.maxWidth, geo.measure).slice(0, 3)
  // The message's own first line, unless the title already is that line.
  if (body && body !== title) {
    const rest = wrap(san(body), geo.maxWidth, geo.measure).slice(0, Math.max(1, maxLines - lines.length))
    lines.push(...rest)
  }
  return {
    status: san(`알림 · ${app}`),
    body: lines.length ? lines.slice(0, maxLines).join('\n') : '새 알림이 왔어요',
  }
}

function san(value: string): string {
  return sanitizeLensText(value)
}

/** One line for the phone's recent-notifications card. */
export function notifySummary(item: NotifyItem): string {
  const title = item.title || firstLine(item.text)
  return `${item.app || '알림'} · ${title}`
}
