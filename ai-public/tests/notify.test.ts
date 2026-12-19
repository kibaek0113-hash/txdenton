// 💬 Important notifications: the secret a URL carries, what the relay's answer
// means, and the two or three lines that take the lens for a few seconds.

import { getTextWidth } from '@evenrealities/pretext'
import { describe, expect, it, vi } from 'vitest'
import { bodyGeometry } from '../src/glasses'
import { sanitizeLensText } from '../src/lens'
import {
  DEFAULT_NOTIFY_SEC,
  NOTIFY_POLL_MS,
  NOTIFY_SEC_CHOICES,
  NOTIFY_TOKEN_LENGTH,
  buildNotifyPopup,
  clampNotifySec,
  firstLine,
  generateNotifyToken,
  notifyPollUrl,
  notifySummary,
  notifyUrl,
  parseNotifyResponse,
  pollNotification,
  usableNotifyToken,
} from '../src/notify'

const RELAY = 'https://txdenton.vercel.app/api/relay'
const geo = { ...bodyGeometry(), measure: getTextWidth }

const ITEM = {
  id: 'n-1',
  app: '카카오톡',
  title: '엄마',
  text: '보고 싶다\n밥은 먹었니?',
  at: '2026-12-13T04:20:00.000Z',
}

function jsonResponse(body: unknown, ok = true): Response {
  return { ok, status: ok ? 200 : 500, json: async () => body } as unknown as Response
}

describe('the notification secret', () => {
  it('is long, random and never a word anyone could guess', () => {
    const token = generateNotifyToken()
    expect(token).toHaveLength(NOTIFY_TOKEN_LENGTH)
    expect(token.length).toBeGreaterThanOrEqual(16)
    expect(token).toMatch(/^[a-z2-9]+$/)
    expect(token).not.toBe('damu777')
    // The plan's example password is not even the right shape.
    expect(usableNotifyToken('damu777')).toBe(false)
    expect(usableNotifyToken(token)).toBe(true)
  })

  it('does not repeat itself', () => {
    const tokens = new Set(Array.from({ length: 200 }, () => generateNotifyToken()))
    expect(tokens.size).toBe(200)
  })

  it('is deterministic when the randomness is (so a test can hold it still)', () => {
    const token = generateNotifyToken(() => 0)
    expect(token).toBe('a'.repeat(NOTIFY_TOKEN_LENGTH))
    expect(generateNotifyToken((max) => max - 1)).toBe('9'.repeat(NOTIFY_TOKEN_LENGTH))
  })
})

describe('the URLs MacroDroid and this app use', () => {
  it('points at the relay with the action and the secret', () => {
    const post = new URL(notifyUrl(RELAY, 'abc123def456ghi789'))
    expect(post.searchParams.get('action')).toBe('notify')
    expect(post.searchParams.get('token')).toBe('abc123def456ghi789')
    const poll = new URL(notifyPollUrl(RELAY, 'abc123def456ghi789'))
    expect(poll.searchParams.get('action')).toBe('notify_poll')
    expect(poll.searchParams.get('token')).toBe('abc123def456ghi789')
  })

  it('builds nothing without a relay or a token', () => {
    expect(notifyUrl('', 'tok')).toBe('')
    expect(notifyUrl(RELAY, '')).toBe('')
    expect(notifyPollUrl('nonsense', 'tok')).toBe('')
  })
})

describe('parseNotifyResponse', () => {
  it('reads the relay’s notification', () => {
    expect(parseNotifyResponse({ ok: true, notification: ITEM })).toEqual(ITEM)
    expect(parseNotifyResponse({ ok: true, notification: null })).toBeNull()
  })

  it('falls back to the first line when the title is empty', () => {
    const item = parseNotifyResponse({ ok: true, notification: { ...ITEM, title: '' } })
    expect(item?.title).toBe('보고 싶다')
  })

  it('refuses an error, an empty notification or a broken body', () => {
    expect(parseNotifyResponse({ ok: false, error: 'missing_token' })).toBeNull()
    expect(parseNotifyResponse({ ok: true, notification: { title: '', text: '' } })).toBeNull()
    expect(parseNotifyResponse(null)).toBeNull()
    expect(parseNotifyResponse('nope')).toBeNull()
  })
})

describe('buildNotifyPopup', () => {
  it('shows the app, the title and the first line of the message', () => {
    const popup = buildNotifyPopup(ITEM, geo)
    expect(popup.status).toBe('알림 · 카카오톡')
    const lines = popup.body.split('\n')
    expect(lines[0]).toBe('[알림 · 카카오톡] 엄마')
    expect(lines[1]).toBe('보고 싶다')
    // Only the first line of a long message: the lens is a glance.
    expect(popup.body).not.toContain('밥은 먹었니')
    expect(lines.length).toBeLessThanOrEqual(6)
    for (const line of lines) expect(getTextWidth(line)).toBeLessThanOrEqual(geo.maxWidth)
  })

  it('wraps a long title and drops glyphs the lens cannot draw', () => {
    const popup = buildNotifyPopup(
      {
        ...ITEM,
        app: 'Gmail',
        title: '아주 긴 제목이 와도 안경 폭 안에서 줄을 바꿔 두세 줄로 보여 줍니다 그리고 이어집니다',
        text: '✅ 배송이 도착했어요 🔔',
      },
      geo,
    )
    const lines = popup.body.split('\n')
    expect(lines.length).toBeGreaterThan(1)
    expect(lines.length).toBeLessThanOrEqual(6)
    for (const line of lines) expect(getTextWidth(line)).toBeLessThanOrEqual(geo.maxWidth)
    expect(popup.body).not.toMatch(/[✅🔔]/)
    expect(sanitizeLensText(popup.body)).toBe(popup.body)
  })

  it('never leaves the lens blank, even with only a title', () => {
    const popup = buildNotifyPopup({ ...ITEM, title: '', text: '' }, geo)
    expect(popup.body).toContain('[알림 · 카카오톡]')
    expect(popup.body.trim().length).toBeGreaterThan(0)
  })
})

describe('pollNotification', () => {
  it('returns what the relay has, and nothing when it has nothing', async () => {
    const has = vi.fn(async () => jsonResponse({ ok: true, notification: ITEM })) as unknown as typeof fetch
    expect(await pollNotification(RELAY, 'abc123def456ghi789', has)).toEqual(ITEM)

    const empty = vi.fn(async () => jsonResponse({ ok: true, notification: null })) as unknown as typeof fetch
    expect(await pollNotification(RELAY, 'abc123def456ghi789', empty)).toBeNull()
  })

  it('treats a broken relay as “no news”, never as an error in the eye', async () => {
    const down = vi.fn(async () => jsonResponse({}, false)) as unknown as typeof fetch
    expect(await pollNotification(RELAY, 'abc123def456ghi789', down)).toBeNull()
    const offline = vi.fn(async () => {
      throw new Error('offline')
    }) as unknown as typeof fetch
    expect(await pollNotification(RELAY, 'abc123def456ghi789', offline)).toBeNull()
    expect(await pollNotification('', 'abc123def456ghi789', offline)).toBeNull()
  })

  it('asks gently: every few seconds, and the duration is one of the offered ones', () => {
    expect(NOTIFY_POLL_MS).toBeGreaterThanOrEqual(3000)
    expect(NOTIFY_POLL_MS).toBeLessThanOrEqual(6000)
    expect(NOTIFY_SEC_CHOICES).toContain(DEFAULT_NOTIFY_SEC)
    expect(clampNotifySec(2)).toBe(3)
    expect(clampNotifySec(99)).toBe(30)
    expect(clampNotifySec('soon')).toBe(DEFAULT_NOTIFY_SEC)
    expect(clampNotifySec(8)).toBe(8)
  })
})

describe('the phone’s recent list', () => {
  it('names the app and the title in one line', () => {
    expect(notifySummary(ITEM)).toBe('카카오톡 · 엄마')
    expect(firstLine('\n\n  첫 줄  \n둘째 줄')).toBe('첫 줄')
    expect(firstLine('')).toBe('')
  })
})
