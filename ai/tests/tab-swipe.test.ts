// @vitest-environment happy-dom
// 1.3.1: the temple's swipe switches tabs on the idle lens. The wearer asked for
// it in their own words — "그리고 첫화면에서 말로 통역안열고 탭기능으로 할수없나?
// 다른기능도" → "스와이프해서" — because opening 🌐 통역 out loud is exactly what
// failed: Whisper heard "통역 열어줘" as "동역은 토요일에도 운영돼요".
//
// What is pinned here: the swipe walks the bar (`>사진<`) without switching
// anything, one tap runs the tab the bar points at, two taps let it go, and a lens
// with something to scroll (an answer, the headline list) keeps the swipe for
// itself. The fake bridge stands in for the glasses and the stub fetch for every
// service, so the real wiring is what is under test.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Glasses, GlassesInput } from '../src/glasses'

const bridge = vi.hoisted(() => ({
  status: '',
  body: '',
  history: [] as string[],
  layout: '',
  texts: {} as Record<number, string>,
  pages: 0,
  /** Every body write: a swipe that only scrolls must not repaint the lens. */
  bodyWrites: 0,
  mic: '',
  micStarts: 0,
  audioCbs: [] as ((pcm: Uint8Array) => void)[],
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
      bridge.body = texts[2] ?? ''
      bridge.history.push(bridge.body)
      bridge.pages++
      bridge.bodyWrites++
      return true
    },
    async setText(id: number, _name: string, text: string) {
      bridge.texts = { ...bridge.texts, [id]: text }
      if (id === 1) bridge.status = text
      else if (id === 2) {
        bridge.body = text
        bridge.history.push(text)
        bridge.bodyWrites++
      }
    },
    async startMic(source: string) {
      bridge.mic = source
      bridge.micStarts++
      return { ok: true, via: 'bridge' }
    },
    async stopMic() {},
    onAudio(cb: (pcm: Uint8Array) => void) {
      bridge.audioCbs.push(cb)
    },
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

vi.mock('../src/ask', async () => {
  const actual = await vi.importActual<typeof import('../src/ask')>('../src/ask')
  return {
    ...actual,
    askQuestion: vi.fn(async (question: string) => ({
      headline: `${question}에 대한 답이에요`,
      lines: ['첫째 줄', '둘째 줄'],
      detail: '자세한 설명이에요.',
      provider: 'groq' as const,
      model: 'openai/gpt-oss-120b',
    })),
  }
})

const TOKEN = 'k3m9x2p7q1w8z5v4'

const NEWS_ITEMS = [
  { title: '삼성전자 실적 신고가', source: '연합뉴스', link: 'https://n/1', related: ['반도체 수출 증가'] },
  { title: '환율 1,320원대', source: '한국경제', link: 'https://n/2' },
  { title: '다낭 관광객 증가', source: 'VnExpress', link: 'https://n/3' },
  { title: '코스피 사상 최고치', source: '머니투데이', link: 'https://n/4' },
  { title: 'AI 반도체 수출 확대', source: '전자신문', link: 'https://n/5' },
]

function body(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), { status, headers: { 'Content-Type': 'application/json' } })
}

const calls: string[] = []
const room = { armed: false }

async function fakeFetch(input: string | URL | Request): Promise<Response> {
  const url = String(input)
  calls.push(url)
  if (url.includes('action=arm')) {
    room.armed = true
    return body({ ok: true, armed: 1 })
  }
  if (url.includes('action=disarm')) {
    room.armed = false
    return body({ ok: true, armed: 0 })
  }
  if (url.includes('action=poll')) {
    // Nobody stands behind the camera in this test: the room stays empty.
    return body({ ok: true, armed: room.armed, hasPhoto: false, remainingMs: 110000 })
  }
  if (url.includes('action=news')) return body({ ok: true, items: NEWS_ITEMS })
  if (url.includes('action=quote')) {
    return body({ ok: true, quotes: [], fx: { usdKrw: 1325, vnd100Krw: 5.09 }, updatedAt: new Date().toISOString() })
  }
  return body({ ok: false, message: 'unexpected' }, 404)
}

const html = readFileSync(join(process.cwd(), 'index.html'), 'utf8')
const bodyHtml = html
  .slice(html.indexOf('<body>') + 6, html.indexOf('</body>'))
  .replace(/<script[\s\S]*?<\/script>/g, '')

async function until(check: () => boolean, label: string, ms = 4000): Promise<void> {
  const start = Date.now()
  while (!check()) {
    if (Date.now() - start > ms) throw new Error(`timed out waiting for ${label}`)
    await new Promise((r) => setTimeout(r, 10))
  }
}

const tap = () => bridge.inputCbs.forEach((cb) => cb('tap'))
const doubleTap = () => bridge.inputCbs.forEach((cb) => cb('doubleTap'))
/** A temple swipe: `scrollDown` is the next tab, `scrollUp` the previous one. */
const swipeDown = () => bridge.inputCbs.forEach((cb) => cb('scrollDown'))
const swipeUp = () => bridge.inputCbs.forEach((cb) => cb('scrollUp'))
const tab = (mode: string) => document.querySelector<HTMLButtonElement>(`#mode-tabs .tab[data-mode="${mode}"]`)
const selected = (mode: string) => tab(mode)?.getAttribute('aria-selected') === 'true'
const bodyLines = () => bridge.body.split('\n').length
const askTyped = (text: string) => {
  const input = document.querySelector('#ask-input') as HTMLInputElement
  input.value = text
  document.querySelector('#ask-form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
}
const settle = (ms = 40) => new Promise((r) => setTimeout(r, ms))

async function boot(settings: Record<string, unknown> = {}): Promise<void> {
  vi.resetModules()
  document.body.innerHTML = bodyHtml
  bridge.status = ''
  bridge.body = ''
  bridge.history = []
  bridge.layout = ''
  bridge.texts = {}
  bridge.pages = 0
  bridge.bodyWrites = 0
  bridge.mic = ''
  bridge.micStarts = 0
  bridge.audioCbs = []
  bridge.inputCbs = []
  calls.length = 0
  room.armed = false
  localStorage.clear()
  localStorage.setItem(
    'even-ai-voice.settings.v1',
    JSON.stringify({
      groqKey: 'gsk_test',
      geminiKey: 'AIza_test',
      // The plain invitation is the home screen here; the dashboard has its own
      // tests, and the bar is what this file is about.
      dashMode: 'off',
      notifyToken: TOKEN,
      ...settings,
    }),
  )
  await import('../src/main')
  await until(() => bridge.pages >= 1, 'the first page')
}

describe('walking the tab bar with a temple swipe (1.3.1)', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(fakeFetch))
  })

  it('walks the bar without switching anything, and a lap home lets the choice go', async () => {
    await boot()
    expect(bridge.status).toBe('[비서] 사진 통역 뉴스 소리')

    swipeDown()
    await until(() => bridge.status.includes('>사진<'), 'the photo tab to be pointed at')
    // The open tab is still 비서: the bar points at 사진 beside it.
    expect(bridge.status).toBe('[비서] >사진< 통역 뉴스 소리 · 쓸기: 탭 고르기')
    // That tab's own invitation, and the words for what one tap runs — nothing has
    // been fetched and no room was opened just by walking past it.
    expect(bridge.body).toContain('무엇이든 찍어 보세요')
    expect(bridge.body).toContain('톡: 사진 대기 · 두 번 톡: 취소')
    // Under the last visible line sits blank overflow with a single `·`: Even G2
    // sends no scroll event for text that fits its box (the 1.0.6 lesson), and the
    // swipe only reaches the app through that overflow. It stays out of sight.
    const lines = bridge.body.split('\n')
    expect(lines.length).toBeGreaterThan(9)
    expect(lines.slice(9).join('').trim()).toBe('·')
    expect(calls.some((u) => u.includes('action=arm'))).toBe(false)
    // The phone says what the wearer just did on the glasses.
    expect(document.querySelector('#ask-note')?.textContent).toContain('사진')

    // Every tab in the row, in the order it is drawn.
    swipeDown()
    await until(() => bridge.status.includes('>통역<'), 'the interpreter')
    expect(bridge.body).toContain('상대가 말하면')
    expect(bridge.body).toContain('톡: 통역 시작')
    expect(selected('assistant')).toBe(true)

    swipeDown()
    await until(() => bridge.status.includes('>뉴스<'), 'the news tab')
    swipeDown()
    await until(() => bridge.status.includes('>소리<'), 'the ear')
    expect(bridge.body).toContain('톡: 6초 듣기')

    // One more step lands on the tab that is already open: that is not a choice.
    swipeDown()
    await until(() => !bridge.status.includes('>'), 'the choice to be released')
    expect(bridge.status).toBe('[비서] 사진 통역 뉴스 소리')
    expect(bridge.body).toContain('안경 다리를 톡 누르고')
  })

  it('walks the bar on the dashboard itself, which is where the wearer waits', async () => {
    // The default home screen is the two-column dashboard, and its right column is
    // the box the temple's gestures land on — so the swipe has to work there, not
    // only on the plain invitation.
    await boot({ dashMode: 'cols2', dashStocks: '삼성전자' })
    await until(() => bridge.layout === 'cols2', 'the dashboard')
    swipeDown()
    await until(() => bridge.status.includes('>사진<'), 'the photo tab')
    expect(bridge.layout).toBe('page')
    expect(bridge.body).toContain('무엇이든 찍어 보세요')

    // Two taps let it go: the dashboard comes back as it was.
    doubleTap()
    await until(() => bridge.layout === 'cols2', 'the dashboard back')
    expect(bridge.status).not.toContain('>')
  })

  it('walks back up the row and wraps around', async () => {
    await boot()
    swipeUp()
    await until(() => bridge.status.includes('>소리<'), 'the last tab')
    expect(bridge.body).toContain('톡: 6초 듣기')
    swipeUp()
    await until(() => bridge.status.includes('>뉴스<'), 'the news tab')
    swipeUp()
    await until(() => bridge.status.includes('>통역<'), 'the interpreter')
    expect(bridge.body).toContain('톡: 통역 시작')
  })

  it('opens 📷 사진 with one tap: the camera room is armed, nobody else', async () => {
    await boot()
    swipeDown()
    await until(() => bridge.status.includes('>사진<'), 'the photo tab')
    tap()
    await until(() => calls.some((u) => u.includes('action=arm')), 'the relay room to open')
    expect(calls.find((u) => u.includes('action=arm')) ?? '').toContain(`token=${TOKEN}`)
    expect(bridge.history.some((b) => b.includes('카메라로 찍어 주세요'))).toBe(true)
    // The tab is open now: brackets, no pointer.
    expect(bridge.status).toContain('[사진]')
    expect(bridge.status).not.toContain('>')
    expect(selected('photo')).toBe(true)
  })

  it('opens 📰 뉴스 with one tap: the headlines load and the phone follows', async () => {
    await boot()
    swipeDown()
    await until(() => bridge.status.includes('>사진<'), 'the photo tab')
    swipeDown()
    await until(() => bridge.status.includes('>통역<'), 'the interpreter')
    swipeDown()
    await until(() => bridge.status.includes('>뉴스<'), 'the news tab')
    tap()
    await until(() => calls.some((u) => u.includes('action=news')), 'the headlines')
    await until(() => bridge.body.includes('삼성전자'), 'the list on the lens')
    // Opening 뉴스 is the tab, not merely reading it aloud: no speech, and the
    // phone's own tab moved with the glasses.
    expect(bridge.status).toContain('[뉴스]')
    expect(selected('news')).toBe(true)
  })

  it('opens 🎵 소리 with one tap: six seconds of the room', async () => {
    await boot()
    for (let i = 0; i < 4; i++) swipeDown()
    await until(() => bridge.status.includes('>소리<'), 'the ear')
    tap()
    await until(() => bridge.body.includes('주변 소리를 듣고 있어요'), 'the six-second listen')
    expect(bridge.micStarts).toBe(1)
    expect(selected('sound')).toBe(true)
  })

  it('opens 🎙️ 비서 from another tab with one tap: it listens', async () => {
    await boot({ mode: 'sound' })
    await until(() => bridge.body.includes('🎵 주변 소리를'), 'the ear invitation')
    swipeDown()
    await until(() => bridge.status.includes('>비서<'), 'the assistant')
    expect(bridge.body).toContain('톡: 말하기')
    tap()
    await until(() => bridge.body.includes('말씀하세요'), 'listening')
    expect(bridge.micStarts).toBe(1)
    expect(selected('assistant')).toBe(true)
  })

  it('opens 🌐 통역 with one tap, and says which key is missing rather than listening', async () => {
    // No key for the interpreter's engine: the tab is still opened, so the wearer
    // sees the reason instead of a microphone that could do nothing.
    await boot({ groqKey: '' })
    swipeDown()
    await until(() => bridge.status.includes('>사진<'), 'the photo tab')
    swipeDown()
    await until(() => bridge.status.includes('>통역<'), 'the interpreter')
    tap()
    await until(() => bridge.body.includes('통역에 쓸 키가 없어요'), 'the missing key')
    expect(selected('trans')).toBe(true)
    expect(bridge.micStarts).toBe(0)
  })

  it('lets the choice go on two taps, without opening or folding anything', async () => {
    await boot()
    swipeDown()
    await until(() => bridge.status.includes('>사진<'), 'the photo tab')
    doubleTap()
    await until(() => !bridge.status.includes('>'), 'the choice to be let go')
    expect(bridge.body).toContain('안경 다리를 톡 누르고')
    expect(selected('assistant')).toBe(true)
    expect(calls.some((u) => u.includes('action=arm'))).toBe(false)
  })

  it('a question ends the choice: the answer owns the lens', async () => {
    await boot()
    swipeDown()
    await until(() => bridge.status.includes('>사진<'), 'the photo tab')
    askTyped('다낭 날씨 어때?')
    await until(() => bridge.status.includes('답변'), 'the answer')
    expect(bridge.status).not.toContain('>')
    expect(bridge.body).toContain('첫째 줄')
  })

  it('never walks the bar while an answer is on the lens', async () => {
    await boot()
    askTyped('다낭 날씨 어때?')
    await until(() => bridge.status.includes('답변'), 'the answer')
    const writes = bridge.bodyWrites
    swipeDown()
    swipeUp()
    await settle()
    // The answer stays exactly as it was: the swipe belonged to the firmware's
    // own scrolling, and the countdown to an empty lens starts over.
    expect(bridge.bodyWrites).toBe(writes)
    expect(bridge.body).toContain('첫째 줄')
    expect(bridge.status).not.toContain('>')
  })

  it('leaves a headline list taller than the lens to the firmware', async () => {
    await boot({ mode: 'news' })
    await until(() => bridge.body.includes('삼성전자'), 'the headline list')
    // The list is taller than the body box, so the firmware scrolls it — that
    // swipe must not also move the tab bar under the wearer's finger.
    expect(bodyLines()).toBeGreaterThan(9)
    const writes = bridge.bodyWrites
    swipeDown()
    await settle()
    expect(bridge.bodyWrites).toBe(writes)
    expect(bridge.status).not.toContain('>')
  })
})

describe('the words a swipe and a tap need (1.3.1)', () => {
  it('steps the row both ways and marks the chosen tab with ASCII only', async () => {
    const modes = await import('../src/modes')
    expect(modes.stepMode('assistant', 'next')).toBe('photo')
    expect(modes.stepMode('sound', 'next')).toBe('assistant')
    expect(modes.stepMode('assistant', 'prev')).toBe('sound')
    expect(modes.prevMode('photo')).toBe('assistant')
    expect(modes.modeBarMarked('assistant', null)).toBe('[비서] 사진 통역 뉴스 소리')
    expect(modes.modeBarMarked('assistant', 'photo')).toBe('[비서] >사진< 통역 뉴스 소리')
    expect(modes.modeBarMarked('news', 'photo')).toBe('비서 >사진< 통역 [뉴스] 소리')
    // Nothing the lens font may lack: brackets, angles and the five words.
    for (const mode of modes.MODES) {
      const bar = modes.modeBarMarked('assistant', mode)
      expect(bar).toMatch(/^[\[\]<>비서사진통역뉴스소리 ]+$/)
      expect(bar.split('>')).toHaveLength(2)
    }
  })

  it('names what one tap runs in each tab, and the way out', async () => {
    const modes = await import('../src/modes')
    expect(modes.cursorHint('photo')).toBe('톡: 사진 대기 · 두 번 톡: 취소')
    expect(modes.cursorHint('trans')).toBe('톡: 통역 시작 · 두 번 톡: 취소')
    expect(modes.cursorHint('news')).toBe('톡: 뉴스 열기 · 두 번 톡: 취소')
    expect(modes.cursorHint('sound')).toBe('톡: 6초 듣기 · 두 번 톡: 취소')
    expect(modes.cursorHint('assistant')).toBe('톡: 말하기 · 두 번 톡: 취소')
  })

  it('reads "통역 열어줘" and every way the wearer says it', async () => {
    const { modeFromCommand } = await import('../src/modes')
    for (const said of ['통역 열어줘', '통역 켜줘', '통역 시작', '번역 열어줘', '번역 켜줘', '통역', '번역']) {
      expect(modeFromCommand(said)).toBe('trans')
    }
    expect(modeFromCommand('뉴스 열어줘')).toBe('news')
    expect(modeFromCommand('사진 모드')).toBe('photo')
    expect(modeFromCommand('소리 좀 켜 줘')).toBe('sound')
  })

  it('repairs Whisper\'s "동역" without turning a real sentence into a command', async () => {
    const { modeFromCommand, fixTabWords } = await import('../src/modes')
    // The failure that started 1.3.1: "통역 열어줘" came back as a sentence about
    // 동역 on a Saturday. The command shape is what makes the repair safe.
    expect(modeFromCommand('동역 열어줘')).toBe('trans')
    expect(modeFromCommand('동역 켜줘')).toBe('trans')
    expect(modeFromCommand('동역')).toBe('trans')
    expect(fixTabWords('동역을 시작해줘')).toBe('통역을 시작해줘')
    // A sentence that merely mentions a 동역 stays a question.
    expect(modeFromCommand('동역은 토요일에도 운영돼요')).toBeNull()
    expect(modeFromCommand('동역까지 얼마나 걸려?')).toBeNull()
    expect(fixTabWords('동역은 토요일에도 운영돼요')).toBe('동역은 토요일에도 운영돼요')
  })

  it('tells Whisper the five tab words, and still asks for nothing long', async () => {
    const { STT_PROMPT, buildGroqForm } = await import('../src/stt')
    for (const word of ['통역', '번역', '뉴스', '사진', '소리', '비서']) {
      expect(STT_PROMPT).toContain(word)
    }
    // 1.4.3: the hint's everyday words replaced the trip's, and the tab words stay.
    expect(STT_PROMPT).toContain('날씨')
    expect(STT_PROMPT).toContain('주식')
    expect(STT_PROMPT).not.toContain('다낭')
    // Short stays the point: a long prompt is what Whisper echoes on a quiet clip.
    expect(STT_PROMPT.length).toBeLessThanOrEqual(70)
    const form = buildGroqForm(new Uint8Array([1, 2, 3]))
    expect(form.get('prompt')).toBe(STT_PROMPT)
    expect(form.get('language')).toBe('ko')
  })
})
