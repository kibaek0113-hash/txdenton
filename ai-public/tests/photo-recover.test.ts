// @vitest-environment happy-dom
// 📷 1.2.4: the phone's Camera app can have this WebView killed while the relay
// room is open, and the timer that watched the room dies with it. These tests
// are the return trip — a photo that arrived while nothing was watching is taken
// out and explained, with the question the wearer asked before the app stopped —
// and the two ways out of a wait on the phone (another tab, the fixed 취소 버튼).

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Glasses, GlassesInput } from '../src/glasses'
import { PHOTO_QUESTION_KEY, serializePendingPhotoQuestion } from '../src/photopending'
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

// The vision call is the point: what the photo was explained for is what these
// tests read.
const vision = vi.hoisted(() => ({ explainPhoto: vi.fn() }))
vi.mock('../src/vision', () => ({
  explainPhoto: vision.explainPhoto,
  VisionError: class extends Error {},
  GROQ_VISION_MODEL: 'qwen/qwen3.8-27b',
  GEMINI_VISION_FALLBACK: 'gemini-flash-latest',
  VISION_MAX_TOKENS: 1200,
}))

const TOKEN = 'k3m9x2p7q1w8z5v4'
const DATA_URL = 'data:image/jpeg;base64,AAAA'

/** The relay room, as far as this app can see it. */
const relay = vi.hoisted(() => ({
  hasPhoto: false,
  armed: true,
  arms: [] as string[],
  disarms: [] as string[],
  polls: 0,
  photos: 0,
}))

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

function stubRelay(): void {
  vi.stubGlobal('fetch', async (input: string | URL | Request) => {
    const url = new URL(String(input))
    const action = url.searchParams.get('action')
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
      return json({ ok: true, armed: relay.armed, hasPhoto: relay.hasPhoto, remainingMs: 60000 })
    }
    if (action === 'photo') {
      relay.photos++
      if (!relay.hasPhoto) return json({ ok: true, hasPhoto: false })
      relay.hasPhoto = false
      return json({ ok: true, hasPhoto: true, dataUrl: DATA_URL })
    }
    // Quotes, notifications, news, the relay's location: nothing to say here.
    return json({ ok: true })
  })
}

const html = readFileSync(join(process.cwd(), 'index.html'), 'utf8')
const bodyHtml = html
  .slice(html.indexOf('<body>') + 6, html.indexOf('</body>'))
  .replace(/<script[\s\S]*?<\/script>/g, '')

async function until(check: () => boolean, label: string, ms = 3000): Promise<void> {
  const start = Date.now()
  while (!check()) {
    if (Date.now() - start > ms) throw new Error(`timed out waiting for ${label}`)
    await new Promise((r) => setTimeout(r, 10))
  }
}

/** A fresh page and a fresh module graph, as after Android killed the WebView. */
async function boot(): Promise<void> {
  vi.resetModules()
  document.body.innerHTML = bodyHtml
  bridge.pages = 0
  bridge.texts = {}
  bridge.inputCbs = []
  await import('../src/main')
  await until(() => bridge.pages > 0, 'the glasses page')
}

const askedAt = () => JSON.parse(localStorage.getItem(PHOTO_QUESTION_KEY) || 'null') as {
  question: string
  askedAt: number
} | null

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem(
    SETTINGS_KEY,
    JSON.stringify({ groqKey: 'gsk_test', notifyToken: TOKEN, dashOn: false }),
  )
  relay.hasPhoto = false
  relay.armed = true
  relay.arms = []
  relay.disarms = []
  relay.polls = 0
  relay.photos = 0
  vision.explainPhoto.mockReset()
  vision.explainPhoto.mockImplementation(async () => ({
    headline: '메뉴판에는 쌀국수가 있어요',
    lines: ['Pho Bo 45,000동', 'Pho Ga 40,000동'],
    detail: '베트남 쌀국수 메뉴판이에요.',
    provider: 'gemini' as const,
    model: 'gemini-flash-latest',
  }))
  stubRelay()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('a photo that arrived while the app was stopped (1.2.4)', () => {
  it('is taken out of the room on startup and explained for the saved question', async () => {
    relay.hasPhoto = true
    localStorage.setItem(PHOTO_QUESTION_KEY, serializePendingPhotoQuestion('이게 뭐야', Date.now()))

    await boot()
    await until(() => vision.explainPhoto.mock.calls.length === 1, 'the photo being explained')

    // The photo, and the question asked before Android stopped the app.
    expect(vision.explainPhoto.mock.calls[0][0]).toBe(DATA_URL)
    expect(vision.explainPhoto.mock.calls[0][1]).toBe('이게 뭐야')

    // It was taken out of the room, not left there: one photo, room disarmed,
    // and no second room opened for nobody.
    expect(relay.photos).toBe(1)
    expect(relay.disarms.some((u) => u.includes('action=disarm'))).toBe(true)
    expect(relay.arms).toHaveLength(0)

    // The answer is on the phone, the question in the conversation, and the
    // written question is gone now that it has been answered.
    await until(
      () => (document.querySelector('#answer-title')?.textContent ?? '').includes('쌀국수'),
      'the answer card',
    )
    expect(document.querySelector('#log')?.textContent).toContain('이게 뭐야')
    expect(localStorage.getItem(PHOTO_QUESTION_KEY)).toBeNull()
    // Nothing is left open to cancel.
    expect((document.querySelector('#photo-stop-btn') as HTMLElement).hidden).toBe(true)
  })

  it('is explained without the question once the question is ten minutes old', async () => {
    relay.hasPhoto = true
    localStorage.setItem(
      PHOTO_QUESTION_KEY,
      serializePendingPhotoQuestion('이게 뭐야', Date.now() - 11 * 60 * 1000),
    )

    await boot()
    await until(() => vision.explainPhoto.mock.calls.length === 1, 'the photo being explained')

    expect(vision.explainPhoto.mock.calls[0][0]).toBe(DATA_URL)
    // An old question is not answered silently; the photo still comes out.
    expect(vision.explainPhoto.mock.calls[0][1]).toBe('')
    expect(localStorage.getItem(PHOTO_QUESTION_KEY)).toBeNull()
  })

  it('is looked for on every return to the screen, and found once', async () => {
    relay.hasPhoto = false
    localStorage.setItem(PHOTO_QUESTION_KEY, serializePendingPhotoQuestion('이게 뭐야', Date.now()))

    await boot()
    // The startup look found nothing: the question is still the wearer's.
    await until(() => relay.polls >= 1, 'the startup look')
    expect(vision.explainPhoto).not.toHaveBeenCalled()
    expect(askedAt()?.question).toBe('이게 뭐야')

    // The Camera app took the photo while the app was in the background, then
    // the screen comes back.
    relay.hasPhoto = true
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
    window.dispatchEvent(new Event('focus'))

    await until(() => vision.explainPhoto.mock.calls.length === 1, 'the photo being explained')
    expect(vision.explainPhoto.mock.calls[0][1]).toBe('이게 뭐야')
    expect(relay.photos).toBe(1)
  })
})

describe('getting out of a photo wait on the phone (1.2.4)', () => {
  it('closes the room when another tab is tapped', async () => {
    await boot()
    ;(document.querySelector('#photo-wait-btn') as HTMLButtonElement).click()
    await until(() => relay.arms.length === 1, 'the room opening')
    expect((document.querySelector('#photo-stop-btn') as HTMLElement).hidden).toBe(false)

    // 비서 tab: the room is not where the wearer is going, so it closes.
    ;(document.querySelector('#mode-tabs .tab[data-mode="assistant"]') as HTMLButtonElement).click()
    await until(() => relay.disarms.length >= 1, 'the room closing')
    expect((document.querySelector('#photo-stop-btn') as HTMLElement).hidden).toBe(true)
    expect((document.querySelector('#photo-wait-btn') as HTMLButtonElement).disabled).toBe(false)
    expect(document.querySelector('#photo-note')?.textContent).toBe('대기 꺼짐')
  })

  it('closes the room from the fixed cancel button, wherever the page is scrolled', async () => {
    await boot()
    ;(document.querySelector('#photo-wait-btn') as HTMLButtonElement).click()
    await until(() => relay.arms.length === 1, 'the room opening')

    // The fixed button is the same cancel: it means the same thing from the
    // bottom of the settings as from the photo card at the top.
    ;(document.querySelector('#photo-stop-btn') as HTMLButtonElement).click()
    await until(() => relay.disarms.length >= 1, 'the room closing')
    expect((document.querySelector('#photo-stop-btn') as HTMLElement).hidden).toBe(true)
    expect(document.querySelector('#photo-note')?.textContent).toContain('사진 대기를 껐어요')
  })

  it('takes a photo that is already waiting instead of opening a second room', async () => {
    relay.hasPhoto = false
    await boot()
    // Nothing waiting at startup; the photo lands just before the wearer asks
    // for one (or asks again).
    await until(() => relay.polls >= 1, 'the startup look')
    relay.hasPhoto = true

    ;(document.querySelector('#photo-wait-btn') as HTMLButtonElement).click()
    await until(() => vision.explainPhoto.mock.calls.length === 1, 'the waiting photo explained')

    expect(relay.arms).toHaveLength(0)
    expect(relay.photos).toBe(1)
  })
})
