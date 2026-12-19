// @vitest-environment happy-dom
// 1.0.6: a double tap toggles the answer on the lens (and is still 정지 while the
// answer is in the earphone), and the lens empties itself after the wearer's time.
// 1.0.8: the answer goes to the lens as one overflowing body, so Even G2 scrolls
// it natively on a temple swipe; the app only restarts the countdown then.
// The phone's answer card, the log and `lastAnswer` must survive all of it — only
// the lens is emptied.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Glasses, GlassesInput } from '../src/glasses'

const bridge = vi.hoisted(() => ({
  status: '',
  body: '',
  left: '',
  right: '',
  layout: '',
  texts: {} as Record<number, string>,
  pages: 0,
  /** How many times the body was written: a swipe must not repaint it. */
  bodyWrites: 0,
  audioCbs: [] as ((pcm: Uint8Array) => void)[],
  inputCbs: [] as ((i: GlassesInput) => void)[],
  listCbs: [] as ((sel: { index: number; name: string; event: 'tap' | 'doubleTap' }) => void)[],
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
      bridge.left = texts[3] ?? ''
      bridge.right = texts[4] ?? ''
      bridge.pages++
      bridge.bodyWrites++
      return true
    },
    async setText(id: number, _name: string, text: string) {
      bridge.texts = { ...bridge.texts, [id]: text }
      if (id === 1) bridge.status = text
      else if (id === 2) {
        bridge.body = text
        bridge.bodyWrites++
      } else if (id === 3) bridge.left = text
      else if (id === 4) bridge.right = text
    },
    async startMic() {
      return { ok: true, via: 'bridge' }
    },
    async stopMic() {},
    onAudio(cb: (pcm: Uint8Array) => void) {
      bridge.audioCbs.push(cb)
    },
    onInput(cb: (i: GlassesInput) => void) {
      bridge.inputCbs.push(cb)
    },
    onList(cb: (sel: { index: number; name: string; event: 'tap' | 'doubleTap' }) => void) {
      bridge.listCbs.push(cb)
    },
    async exit() {},
  }
  return { ...actual, connectGlasses: async () => fake }
})

vi.mock('../src/web-speech', () => ({
  webSpeechSupported: () => false,
  startWebSpeech: () => null,
}))

/** The lens lines the fake answer engine returns; a test can make it long. */
const answer = vi.hoisted(() => ({
  lines: ['낮에는 27도예요', '저녁엔 22도예요', '얇은 긴팔이 좋아요'],
}))

vi.mock('../src/ask', async () => {
  const actual = await vi.importActual<typeof import('../src/ask')>('../src/ask')
  const askQuestion = vi.fn(async () => ({
    headline: '다낭은 지금 선선해요',
    lines: answer.lines,
    detail: '다낭은 지금 선선해요. 얇은 긴팔을 챙기면 좋아요.',
    provider: 'groq' as const,
    model: 'openai/gpt-oss-120b',
  }))
  return { ...actual, askQuestion }
})

/** A speech engine that says it is reading until something stops it. */
const voice = vi.hoisted(() => ({ speaking: false, stops: 0, speaks: 0 }))

vi.mock('../src/tts', async () => {
  const actual = await vi.importActual<typeof import('../src/tts')>('../src/tts')
  return {
    ...actual,
    speechAvailable: () => true,
    speak: () => {
      voice.speaks += 1
      voice.speaking = true
      return true
    },
    stopSpeaking: () => {
      voice.stops += 1
      voice.speaking = false
    },
    isSpeaking: () => voice.speaking,
    testSpeak: () => ({ ok: true, message: '' }),
  }
})

const html = readFileSync(join(process.cwd(), 'index.html'), 'utf8')
const bodyHtml = html
  .slice(html.indexOf('<body>') + 6, html.indexOf('</body>'))
  .replace(/<script[\s\S]*?<\/script>/g, '')

const phase = () => document.querySelector('#mic-btn')?.getAttribute('data-phase')
const answerCard = () => document.querySelector('#answer-card') as HTMLElement
const lensBody = () => bridge.body

async function boot(settings: Record<string, unknown> = {}): Promise<void> {
  document.body.innerHTML = bodyHtml
  localStorage.clear()
  localStorage.setItem(
    'even-ai-voice.settings.v1',
    JSON.stringify({ groqKey: 'gsk_test', dashOn: false, ...settings }),
  )
  await import('../src/main')
}

/** Lets the answer chain finish (a few microtask turns). */
async function settle(turns = 6): Promise<void> {
  for (let i = 0; i < turns; i++) await vi.advanceTimersByTimeAsync(1)
}

function askTyped(text: string): void {
  const input = document.querySelector('#ask-input') as HTMLInputElement
  input.value = text
  document
    .querySelector('#ask-form')
    ?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
}

function tap(input: GlassesInput): void {
  bridge.inputCbs.forEach((cb) => cb(input))
}

/** A tap on the native list row the firmware highlight is on (listEvent CLICK). */
function listTap(index: number): void {
  bridge.listCbs.forEach((cb) => cb({ index, name: '', event: 'tap' }))
}

describe('the lens answer toggle and auto-clear', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.resetModules()
    bridge.status = ''
    bridge.body = ''
    bridge.left = ''
    bridge.right = ''
    bridge.layout = ''
    bridge.texts = {}
    bridge.pages = 0
    bridge.bodyWrites = 0
    bridge.audioCbs = []
    bridge.inputCbs = []
    bridge.listCbs = []
    answer.lines = ['낮에는 27도예요', '저녁엔 22도예요', '얇은 긴팔이 좋아요']
    voice.speaking = false
    voice.stops = 0
    voice.speaks = 0
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('empties the lens after 30 seconds and keeps the answer on the phone', async () => {
    await boot({ ttsOn: false })
    await settle()
    askTyped('다낭 날씨 어때?')
    await settle()

    expect(phase()).toBe('answer')
    expect(lensBody()).toContain('· 낮에는 27도예요')
    expect(answerCard().hidden).toBe(false)

    // Half a minute is the default: still up just before it.
    await vi.advanceTimersByTimeAsync(29_000)
    expect(lensBody()).toContain('낮에는 27도')

    await vi.advanceTimersByTimeAsync(1_500)
    expect(phase()).toBe('idle')
    // The native list menu is back on the lens (menu layout).
    expect(bridge.layout).toBe('menu')
    expect(lensBody()).toContain('1. AI 비서')
    expect(lensBody()).not.toContain('27도')
    // The answer itself is untouched: the card, the log and lastAnswer stay.
    expect(answerCard().hidden).toBe(false)
    expect(document.querySelector('#answer-title')?.textContent).toBe('다낭은 지금 선선해요')
    expect(document.querySelectorAll('#log .turn')).toHaveLength(2)
    expect(document.querySelector('#ask-note')?.textContent).toContain('폰에 그대로')
    expect(document.querySelector('#answer-note')?.textContent).toContain('안경 화면은 비웠어요')

    // With the answer put away the lens is the native ▶ home menu again, and a
    // double tap there closes the glasses page (the answer stays on the phone).
    expect(lensBody()).toContain('1. AI 비서')
    expect(document.querySelector('#answer-title')?.textContent).toBe('다낭은 지금 선선해요')
    tap('doubleTap')
    await settle()
    expect(phase()).toBe('idle')
    expect(lensBody()).toContain('1. AI 비서')
    expect(document.querySelector('#answer-title')?.textContent).toBe('다낭은 지금 선선해요')
  })

  it('puts the answer away on one double tap; the next double tap closes the page at home', async () => {
    await boot({ ttsOn: false })
    await settle()
    askTyped('다낭 날씨 어때?')
    await settle()
    expect(phase()).toBe('answer')

    tap('doubleTap')
    await settle()
    expect(phase()).toBe('idle')
    // The lens goes back to the ▶ home menu; the answer stays on the phone.
    expect(lensBody()).toContain('1. AI 비서')
    expect(lensBody()).toContain('5. 실시간 뉴스 · 통역')
    expect(bridge.layout).toBe('menu')
    expect(bridge.status.startsWith('[비서] 공항 뉴스 통역 사진 소리')).toBe(true)
    // A deliberate gesture needs no explaining note.
    expect(document.querySelector('#ask-note')?.textContent).not.toContain('비웠어요')
    expect(answerCard().hidden).toBe(false)

    // At the home menu a double tap closes the glasses page; nothing reopens the answer.
    tap('doubleTap')
    await settle()
    expect(phase()).toBe('idle')
    expect(lensBody()).toContain('1. AI 비서')
  })

  it('still stops the voice with two taps while the answer is being read', async () => {
    await boot({ ttsOn: true })
    await settle()
    askTyped('다낭 날씨 어때?')
    await settle()

    expect(voice.speaks).toBe(1)
    expect(voice.speaking).toBe(true)
    expect(phase()).toBe('answer')

    const stopsBefore = voice.stops
    tap('doubleTap')
    await settle()
    // 정지 first: the lens keeps the answer the wearer is looking at.
    expect(voice.stops).toBe(stopsBefore + 1)
    expect(voice.speaking).toBe(false)
    expect(phase()).toBe('answer')
    expect(lensBody()).toContain('낮에는 27도')

    // With nothing being read, the next double tap toggles the lens.
    tap('doubleTap')
    await settle()
    expect(phase()).toBe('idle')
    expect(lensBody()).toContain('1. AI 비서')
  })

  it('keeps the whole answer within seven lens lines so the firmware never scrolls it', async () => {
    answer.lines = Array.from({ length: 12 }, (_, i) => `줄 ${i + 1}이에요`)
    await boot({ ttsOn: false })
    await settle()
    askTyped('목록 알려줘')
    await settle()
    expect(phase()).toBe('answer')

    // One piece, not one-screen pages: title, short lines and the spoken part,
    // kept within seven lines so the page fits the lens and the firmware has
    // nothing to scroll away.
    const body = lensBody()
    expect(body.split('\n').length).toBeLessThanOrEqual(7)
    expect(body).toContain('다낭은 지금 선선해요')
    expect(body).toContain('· 줄 1이에요')
    expect(body.endsWith('…')).toBe(true)
    expect(body.length).toBeLessThanOrEqual(950)
    expect(bridge.status).toContain('답변')
    expect(bridge.status).not.toContain('1/')

    // A swipe does not repaint a page that already fits: nothing is redrawn, and
    // the countdown to an empty lens starts over.
    const writes = bridge.bodyWrites
    tap('scrollDown')
    await settle()
    tap('scrollUp')
    await settle()
    expect(bridge.bodyWrites).toBe(writes)
    expect(lensBody()).toBe(body)
    expect(phase()).toBe('answer')

    await vi.advanceTimersByTimeAsync(20_000)
    tap('scrollDown')
    await settle()
    await vi.advanceTimersByTimeAsync(20_000)
    expect(phase()).toBe('answer')
    await vi.advanceTimersByTimeAsync(11_000)
    expect(phase()).toBe('idle')
  })

  it('opens the row a native list tap names, and a swipe leaves the list to the firmware', async () => {
    await boot({ ttsOn: false })
    await settle()
    expect(lensBody()).toContain('1. AI 비서')
    expect(bridge.layout).toBe('menu')

    // The swipe is the firmware's highlight move: the app gets no event and does
    // not repaint the menu.
    const writes = bridge.bodyWrites
    tap('scrollDown')
    await settle()
    expect(bridge.bodyWrites).toBe(writes)
    expect(phase()).toBe('idle')
    expect(bridge.layout).toBe('menu')

    // One tap on row 2 (2. 내 공항): listEvent CLICK + currentSelectItemIndex 1.
    listTap(1)
    await settle()
    expect(phase()).toBe('idle')
    expect(bridge.layout).toBe('page')
    expect(lensBody()).toContain('인천공항 ICN [1/4]')

    // Two taps go back up to the home menu (a rebuilt list starts on row 1).
    tap('doubleTap')
    await settle()
    expect(bridge.layout).toBe('menu')
    expect(lensBody()).toContain('1. AI 비서')
  })

  it('leaves the lens alone when the wearer chooses 끄기', async () => {
    await boot({ ttsOn: false, autoClearSec: 0 })
    await settle()
    askTyped('다낭 날씨 어때?')
    await settle()
    await vi.advanceTimersByTimeAsync(180_000)
    expect(phase()).toBe('answer')
    expect(lensBody()).toContain('낮에는 27도')
  })

  it('empties the lens at once from 🧹 지금 안경 비우기', async () => {
    await boot({ ttsOn: false })
    await settle()
    askTyped('다낭 날씨 어때?')
    await settle()
    expect(phase()).toBe('answer')

    document.querySelector<HTMLButtonElement>('#clear-lens-btn')?.click()
    await settle()
    expect(phase()).toBe('idle')
    expect(bridge.layout).toBe('menu')
    expect(lensBody()).toContain('1. AI 비서')
    expect(answerCard().hidden).toBe(false)

    // With no answer yet the button leaves the ▶ home menu in place.
    document.querySelector<HTMLButtonElement>('#clear-btn')?.click()
    await settle()
    expect(lensBody()).toContain('1. AI 비서')
    document.querySelector<HTMLButtonElement>('#clear-lens-btn')?.click()
    await settle()
    expect(lensBody()).toContain('1. AI 비서')
  })
})
