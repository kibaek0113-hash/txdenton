// @vitest-environment happy-dom
// 📷 1.4.5: the photo is already in the room, and the wearer asks for it.
//
// The Camera app freezes the Even app's WebView while the picture is taken, so
// the tap on the way back is the first code that runs after the photo landed.
// Until 1.4.4 that tap (`extendPhotoWait`) went straight to `armPhotoWait`: two
// more minutes were put on a wait whose photo was already waiting, the lens kept
// saying “(대기 중)”, and only closing and reopening the app brought the photo in.
//
// These tests are that tap, and the phone's new 📷 방금 찍은 사진 확인 button: each
// asks the relay once, first, and explains a photo that is already there instead
// of extending the wait. A wait with nothing in it still buys its two minutes.
//
// A tick that arrives seconds late is also a return (the WebView waking up from
// the camera's freeze), so `isPhotoReturnTick` is checked here too.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Glasses, GlassesInput } from '../src/glasses'
import { SETTINGS_KEY } from '../src/settings'
import { PHOTO_POLL_MS, isPhotoReturnTick } from '../src/photo'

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
  await until(() => relay.polls >= 1 && relay.pollsInFlight === 0, 'the first look at the room')
}

/** One temple tap (or one press of the R1 ring). */
function tap(): void {
  for (const cb of bridge.inputCbs) cb('tap')
}

const checkButton = () => document.querySelector('#photo-check-btn') as HTMLButtonElement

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

describe('one temple tap while the room is open (1.4.5)', () => {
  it('explains the photo that is already there instead of extending the wait', async () => {
    await boot()
    await openPhotoWait()

    // The wearer took the picture and came back: the photo is in the room, and
    // the next tick is 1.5 s away, so a look that answers now is the tap's own.
    relay.hasPhoto = true
    tap()

    const took = await until(() => vision.explainPhoto.mock.calls.length === 1, 'the photo explained', 1200)
    expect(took).toBeLessThan(1000)
    expect(vision.explainPhoto.mock.calls[0][0]).toBe(DATA_URL)
    // No second two minutes: the room was asked first, and it had the photo.
    expect(relay.arms).toHaveLength(1)
    expect(relay.photos).toBe(1)
    // The wait is over: the lens is not counting down any more, the phone says so.
    expect((document.querySelector('#photo-stop-btn') as HTMLElement).hidden).toBe(true)
    expect(checkButton().hidden).toBe(true)
  })

  it('still buys two minutes when nothing has arrived', async () => {
    await boot()
    await openPhotoWait()

    tap()

    await until(() => relay.arms.length === 2, 'the wait being extended')
    expect(vision.explainPhoto).not.toHaveBeenCalled()
    // The lens counts down again from the new deadline, and says why.
    expect(bridge.body).toContain('2분 더 기다립니다')
    expect((document.querySelector('#photo-stop-btn') as HTMLElement).hidden).toBe(false)
  })

  it('finds the photo even when the poll the camera interrupted is still hanging', async () => {
    await boot()
    await openPhotoWait()

    // The camera app came up while a poll was out, and that poll is suspended
    // with the WebView: a plain tick would wait six seconds for it to age out.
    relay.hangPolls = true
    await until(() => relay.pollsInFlight === 1, 'a poll left hanging')
    relay.hangPolls = false
    relay.hasPhoto = true

    const tappedAt = Date.now()
    tap()

    await until(() => vision.explainPhoto.mock.calls.length === 1, 'the photo explained', 3000)
    expect(Date.now() - tappedAt).toBeLessThan(2000)
    expect(vision.explainPhoto.mock.calls[0][0]).toBe(DATA_URL)
  })
})

describe('the phone’s 📷 방금 찍은 사진 확인 (1.4.5)', () => {
  it('is on the photo card only while a wait is open', async () => {
    await boot()
    expect(checkButton().hidden).toBe(true)
    await openPhotoWait()
    expect(checkButton().hidden).toBe(false)
    ;(document.querySelector('#photo-cancel-btn') as HTMLButtonElement).click()
    await until(() => relay.disarms.length === 1, 'the room closing')
    expect(checkButton().hidden).toBe(true)
  })

  it('pulls the photo in with one tap, without extending anything', async () => {
    await boot()
    await openPhotoWait()

    relay.hasPhoto = true
    checkButton().click()

    const took = await until(() => vision.explainPhoto.mock.calls.length === 1, 'the photo explained', 1200)
    expect(took).toBeLessThan(1000)
    expect(vision.explainPhoto.mock.calls[0][0]).toBe(DATA_URL)
    expect(relay.arms).toHaveLength(1)
    expect(relay.photos).toBe(1)
  })

  it('says so, on the card, when the room is still empty', async () => {
    await boot()
    await openPhotoWait()

    checkButton().click()

    await until(
      () => (document.querySelector('#photo-note')?.textContent ?? '').includes('아직 사진이 오지 않았어요'),
      'the note',
    )
    expect(vision.explainPhoto).not.toHaveBeenCalled()
    // Pressing it is not a way to extend: the wait keeps its own deadline.
    expect(relay.arms).toHaveLength(1)
  })
})

describe('a poll tick that comes back late (1.4.5)', () => {
  it('is the WebView waking up from the camera freeze', () => {
    expect(isPhotoReturnTick(0)).toBe(false)
    expect(isPhotoReturnTick(PHOTO_POLL_MS)).toBe(false)
    // A slow tick is still a tick: the clock stepping a moment does not matter.
    expect(isPhotoReturnTick(PHOTO_POLL_MS * 2)).toBe(false)
    // Frozen for the length of a photo: the first tick after it is a return.
    expect(isPhotoReturnTick(4_100)).toBe(true)
    expect(isPhotoReturnTick(30_000)).toBe(true)
    expect(isPhotoReturnTick(Number.NaN)).toBe(false)
  })
})
