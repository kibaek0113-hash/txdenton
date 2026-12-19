// @vitest-environment happy-dom
// 📷 1.4.2: coming back from the phone's Camera app with a photo wait open.
// Android keeps the document “visible” while another app is in front, so no
// visibilitychange arrives — only `focus`. Until 1.4.2 that focus asked for the
// startup/return look, which refuses to run while the photo timer is watching the
// room, so the photo the wearer had just taken sat there while the lens said
// “(대기 중)”. And the poll that was out when the camera opened could still be
// hanging, holding the lock for six seconds after the return.
//
// These tests are the return trip: `focus` (and `pageshow`) must look at the room
// themselves, and a hung poll must not be allowed to eat the first second.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Glasses, GlassesInput } from '../src/glasses'
import { SETTINGS_KEY } from '../src/settings'

const bridge = vi.hoisted(() => ({
  pages: 0,
  status: '',
  body: '',
  layout: '',
  texts: {} as Record<number, string>,
  inputCbs: [] as ((i: GlassesInput) => void)[],
}))

vi.mock('../src/glasses', async () => {
  const actual = await vi.importActual<typeof import('../src/glasses')>('../src/glasses')
  const fake: Glasses = {
    isReal: true,
    async getItem(key: string) {
      try {
        return localStorage.getItem(key) ?? ''
      } catch {
        return ''
      }
    },
    async setItem(key: string, value: string) {
      try {
        localStorage.setItem(key, value)
      } catch {
        /* ignore */
      }
    },
    async setPage(layout: string, texts: Record<number, string>) {
      bridge.layout = layout
      bridge.texts = texts
      bridge.status = texts[1] ?? ''
      bridge.body = texts[2] ?? texts[5] ?? ''
      bridge.pages++
      return true
    },
    async setText(id: number, _name: string, text: string) {
      bridge.texts = { ...bridge.texts, [id]: text }
      if (id === 1) bridge.status = text
      else if (id === 2) bridge.body = text
    },
    async startMic() {
      return { ok: true, via: 'bridge' }
    },
    async stopMic() {},
    onAudio() {},
    onInput(cb: (i: GlassesInput) => void) {
      bridge.inputCbs.push(cb)
    },
    async exit() {},
  }
  return { ...actual, connectGlasses: async () => fake }
})

vi.mock('../src/web-speech', () => ({
  webSpeechSupported: () => false,
  startWebSpeech: () => null,
}))

vi.mock('../src/tts', async () => {
  const actual = await vi.importActual<typeof import('../src/tts')>('../src/tts')
  return {
    ...actual,
    speechAvailable: () => false,
    speak: () => false,
    stopSpeaking: () => {},
    isSpeaking: () => false,
    testSpeak: () => ({ ok: false, message: '' }),
  }
})

const vision = vi.hoisted(() => ({ explainPhoto: vi.fn() }))
vi.mock('../src/vision', () => ({
  explainPhoto: vision.explainPhoto,
  VisionError: class extends Error {},
  GROQ_VISION_MODEL: 'qwen/qwen3.8-27b',
  GEMINI_VISION_FALLBACK: 'gemini-flash-latest',
  VISION_MAX_TOKENS: 1200,
}))

const TOKEN = 'k3m9x2p7q1w8z5v4'
let bootToken = TOKEN
const DATA_URL = 'data:image/jpeg;base64,AAAA'

/** The relay room, as far as this app can see it. */
const relay = vi.hoisted(() => ({
  hasPhoto: false,
  armed: false,
  /** The token the page under test polls with; an older page's token is not answered. */
  token: '',
  arms: [] as string[],
  disarms: [] as string[],
  /** A poll that never comes back, as when Android suspends the WebView. */
  hangPolls: false,
  polls: 0,
  pollsInFlight: 0,
  photos: 0,
}))

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

function stubRelay(): void {
  vi.stubGlobal('fetch', async (input: string | URL | Request) => {
    const url = new URL(String(input))
    const action = url.searchParams.get('action')
    const token = url.searchParams.get('token') ?? ''
    // A page from an earlier test keeps its own token and its own interval. It
    // is not the app under test any more, so the relay does not answer it.
    if (token && token !== relay.token) {
      return json({ ok: true, armed: false, hasPhoto: false, remainingMs: 0 })
    }
    if (action === 'arm') {
      relay.arms.push(url.toString())
      relay.armed = true
      return json({ ok: true, armed: 1 })
    }
    if (action === 'disarm') {
      relay.disarms.push(url.toString())
      relay.armed = false
      return json({ ok: true })
    }
    if (action === 'poll') {
      relay.polls++
      if (relay.hangPolls) {
        relay.pollsInFlight++
        // The WebView was suspended mid-request: it never answers.
        return new Promise<Response>(() => {})
      }
      return json({ ok: true, armed: relay.armed, hasPhoto: relay.hasPhoto, remainingMs: 60000 })
    }
    if (action === 'photo') {
      relay.photos++
      if (!relay.hasPhoto) return json({ ok: true, hasPhoto: false })
      relay.hasPhoto = false
      return json({ ok: true, hasPhoto: true, dataUrl: DATA_URL })
    }
    return json({ ok: true })
  })
}

const html = readFileSync(join(process.cwd(), 'index.html'), 'utf8')

/** Every interval and timeout a test starts, so the next test starts clean. */
const liveTimers: ['i' | 't', unknown][] = []
let restoreTimers: (() => void) | null = null
let bootCount = 0
const bodyHtml = html
  .slice(html.indexOf('<body>') + 6, html.indexOf('</body>'))
  .replace(/<script[\s\S]*?<\/script>/g, '')

async function until(check: () => boolean, label: string, ms = 3000): Promise<number> {
  const start = Date.now()
  while (!check()) {
    if (Date.now() - start > ms) throw new Error(`timed out waiting for ${label}`)
    await new Promise((r) => setTimeout(r, 10))
  }
  return Date.now() - start
}

async function boot(): Promise<void> {
  vi.resetModules()
  // A fresh install: its own photo token, so a page left over from an earlier
  // test cannot take this test's photo out of the room.
  bootToken = `${TOKEN}${String(++bootCount).padStart(2, '0')}`
  relay.token = bootToken
  localStorage.setItem(
    SETTINGS_KEY,
    JSON.stringify({ groqKey: 'gsk_test', notifyToken: bootToken, dashOn: false }),
  )
  document.body.innerHTML = bodyHtml
  bridge.pages = 0
  bridge.texts = {}
  bridge.inputCbs = []
  await import('../src/main')
  await until(() => bridge.pages > 0, 'the glasses page')
}

/** Opens the photo wait from the phone card, as the wearer does. */
async function openPhotoWait(): Promise<void> {
  ;(document.querySelector('#photo-wait-btn') as HTMLButtonElement).click()
  await until(() => relay.arms.length === 1, 'the room opening')
  // The wait is open: the timer is watching the room now (photoTimer).
  expect((document.querySelector('#photo-stop-btn') as HTMLElement).hidden).toBe(false)
  await until(() => relay.polls >= 1, 'the first look at the room')
}

beforeEach(() => {
  localStorage.clear()
  // A previous test's page keeps its timers and its photo wait: the module graph
  // is reset, the interval it started is not. Everything a test starts is
  // cleared after it, so a stale page cannot answer for the test at hand.
  liveTimers.length = 0
  const realInterval = globalThis.setInterval
  const realTimeout = globalThis.setTimeout
  globalThis.setInterval = ((fn: TimerHandler, ms?: number) => {
    const id = realInterval(fn as () => void, ms)
    liveTimers.push(['i', id])
    return id
  }) as unknown as typeof setInterval
  globalThis.setTimeout = ((fn: TimerHandler, ms?: number) => {
    const id = realTimeout(fn as () => void, ms)
    liveTimers.push(['t', id])
    return id
  }) as unknown as typeof setTimeout
  restoreTimers = () => {
    globalThis.setInterval = realInterval
    globalThis.setTimeout = realTimeout
  }
  localStorage.setItem(
    SETTINGS_KEY,
    JSON.stringify({ groqKey: 'gsk_test', notifyToken: TOKEN, dashOn: false }),
  )
  relay.token = ''
  relay.hasPhoto = false
  relay.armed = false
  relay.arms = []
  relay.disarms = []
  relay.hangPolls = false
  relay.polls = 0
  relay.pollsInFlight = 0
  relay.photos = 0
  vision.explainPhoto.mockReset()
  vision.explainPhoto.mockImplementation(async () => ({
    headline: '메뉴판에는 쌀국수가 있어요',
    lines: ['Pho Bo 45,000동', 'Pho Ga 40,000동'],
    detail: '베트남 쌀국수 메뉴판이에요.',
    provider: 'gemini' as const,
    model: 'gemini-flash-latest',
  }))
  // Android kept saying “visible”: no visibilitychange is coming.
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
  stubRelay()
})

afterEach(() => {
  for (const [kind, id] of liveTimers) {
    if (kind === 'i') clearInterval(id as never)
    else clearTimeout(id as never)
  }
  liveTimers.length = 0
  restoreTimers?.()
  restoreTimers = null
  vi.unstubAllGlobals()
})

describe('coming back from the Camera app with a photo wait open (1.4.2)', () => {
  it('explains the photo on window.focus while the photo timer is watching', async () => {
    await boot()
    await openPhotoWait()
    // Nothing is out at the relay: the next tick is 1.5s away, so a look that
    // answers now can only be the return's own.
    await until(() => relay.pollsInFlight === 0, 'the opening poll')

    const pollsBefore = relay.polls
    relay.hasPhoto = true
    window.dispatchEvent(new Event('focus'))

    const took = await until(() => vision.explainPhoto.mock.calls.length === 1, 'the photo explained', 1200)

    // The return looked at the room itself, took the photo out, and answered it.
    expect(relay.polls).toBeGreaterThan(pollsBefore)
    expect(relay.photos).toBe(1)
    expect(vision.explainPhoto.mock.calls[0][0]).toBe(DATA_URL)
    // Faster than one 1.5s tick: the focus, not the timer, found it.
    expect(took).toBeLessThan(1000)
    expect((document.querySelector('#photo-stop-btn') as HTMLElement).hidden).toBe(true)
  })

  it('does the same for pageshow, which a restored WebView fires instead', async () => {
    await boot()
    await openPhotoWait()
    await until(() => relay.pollsInFlight === 0, 'the opening poll')

    relay.hasPhoto = true
    window.dispatchEvent(new Event('pageshow'))

    await until(() => vision.explainPhoto.mock.calls.length === 1, 'the photo explained', 1200)
    expect(relay.photos).toBe(1)
  })

  it('does not let a poll the camera interrupted hold the first look back for six seconds', async () => {
    await boot()
    await openPhotoWait()
    await until(() => relay.pollsInFlight === 0, 'the opening poll')

    // The camera app comes up while a poll is out, and that poll is suspended
    // with the WebView: it never answers. From here on the timer's own polls
    // are stuck behind it.
    relay.hangPolls = true
    await until(() => relay.pollsInFlight === 1, 'a poll left hanging')

    // The photo is taken, the app comes back, and the relay answers again.
    relay.hangPolls = false
    relay.hasPhoto = true
    const returnedAt = Date.now()
    window.dispatchEvent(new Event('focus'))

    // About a second is the retry — not the poll timer's 1.5s tick (stuck behind
    // the hanging one) and certainly not the old six-second stale lock.
    await until(() => vision.explainPhoto.mock.calls.length === 1, 'the photo explained', 2500)
    expect(Date.now() - returnedAt).toBeLessThan(2500)
    expect(relay.photos).toBe(1)
    expect(vision.explainPhoto.mock.calls[0][0]).toBe(DATA_URL)
  })
})
