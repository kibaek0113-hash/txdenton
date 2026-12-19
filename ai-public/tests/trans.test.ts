// @vitest-environment happy-dom
// 1.3.0 end to end: the 🌐 통역 tab inside the one app. The live engine is faked
// (the real one is a WebSocket to Groq/Deepgram/Gemini), so what is under test is
// the wiring the wearer feels: "통역" starts it, the subtitle reaches the lens and
// the phone, one tap pauses, two taps (or "그만") end it and leave nothing
// running, and the other tabs never inherit its microphone.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Glasses, GlassesInput } from '../src/glasses'
import type { StreamHandlers, TranslationStream } from '../src/trans/stream'

const bridge = vi.hoisted(() => ({
  status: '',
  body: '',
  history: [] as string[],
  layout: '',
  texts: {} as Record<number, string>,
  pages: 0,
  mic: '',
  micOff: 0,
  audioCbs: [] as ((pcm: Uint8Array) => void)[],
  inputCbs: [] as ((i: GlassesInput) => void)[],
}))

const engine = vi.hoisted(() => ({
  /** The handlers the session handed the engine, so speech can be injected. */
  handlers: null as unknown as StreamHandlers,
  closed: 0,
  paused: [] as boolean[],
  chunks: 0,
  hasKey: false,
}))

vi.mock('../src/trans/stream', async () => {
  const actual = await vi.importActual<typeof import('../src/trans/stream')>('../src/trans/stream')
  return {
    ...actual,
    startLiveStream: (opts: { hasKey: boolean }, h: StreamHandlers): TranslationStream => {
      engine.handlers = h
      engine.hasKey = opts.hasKey
      return {
        sendPcm() {
          engine.chunks++
        },
        setPaused(p: boolean) {
          engine.paused.push(p)
        },
        setLivePreview() {},
        close() {
          engine.closed++
        },
      }
    },
  }
})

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
      bridge.history.push(bridge.body)
      bridge.pages++
      return true
    },
    async setText(id: number, _name: string, text: string) {
      bridge.texts = { ...bridge.texts, [id]: text }
      if (id === 1) bridge.status = text
      else if (id === 2) {
        bridge.body = text
        bridge.history.push(text)
      }
    },
    async startMic(source: string) {
      bridge.mic = source
      return { ok: true, via: 'bridge' }
    },
    async stopMic() {
      bridge.micOff++
    },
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

vi.mock('../src/web-speech', () => ({ webSpeechSupported: () => false, startWebSpeech: () => null }))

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

function body(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), { status, headers: { 'Content-Type': 'application/json' } })
}

async function fakeFetch(input: string | URL | Request): Promise<Response> {
  const url = String(input)
  if (url.includes('action=arm')) return body({ ok: true, armed: 1 })
  if (url.includes('action=disarm')) return body({ ok: true, armed: 0 })
  if (url.includes('action=poll')) return body({ ok: true, armed: true, hasPhoto: false, remainingMs: 110000 })
  if (url.includes('action=quote')) {
    return body({ ok: true, quotes: [], fx: { usdKrw: 1325, vnd100Krw: 5.09 } })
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
const tab = (mode: string) => document.querySelector<HTMLButtonElement>(`#mode-tabs .tab[data-mode="${mode}"]`)
const selected = (mode: string) => tab(mode)?.getAttribute('aria-selected') === 'true'
const askTyped = (text: string) => {
  const input = document.querySelector('#ask-input') as HTMLInputElement
  input.value = text
  document.querySelector('#ask-form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
}
const settle = (ms = 40) => new Promise((r) => setTimeout(r, ms))
const transNote = () => document.querySelector('#trans-note')?.textContent ?? ''
const transRows = () => document.querySelectorAll('#trans-list .trans-row')
const badge = () => document.querySelector('#glasses-link')?.getAttribute('data-state')

async function boot(settings: Record<string, unknown> = {}): Promise<void> {
  vi.resetModules()
  document.body.innerHTML = bodyHtml
  bridge.status = ''
  bridge.body = ''
  bridge.history = []
  bridge.layout = ''
  bridge.texts = {}
  bridge.pages = 0
  bridge.mic = ''
  bridge.micOff = 0
  bridge.audioCbs = []
  bridge.inputCbs = []
  engine.handlers = null as unknown as StreamHandlers
  engine.closed = 0
  engine.paused = []
  engine.chunks = 0
  engine.hasKey = false
  localStorage.clear()
  localStorage.setItem(
    'even-ai-voice.settings.v1',
    JSON.stringify({ groqKey: 'gsk_test', geminiKey: 'AIza_test', dashMode: 'off', ...settings }),
  )
  await import('../src/main')
  await until(() => bridge.pages === 1, 'the first page')
}

describe('🌐 통역 in the one app', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(fakeFetch))
  })

  it('opens on the one word the wearer says: “통역” switches and starts listening', async () => {
    await boot()
    askTyped('통역')
    await until(() => selected('trans'), 'the trans tab')
    expect(document.querySelector('#panel-trans')?.hasAttribute('hidden')).toBe(false)
    // The microphone is the app's own, and the engine is running with the key.
    await until(() => bridge.mic !== '', 'the microphone')
    expect(bridge.mic).toBe('phone')
    expect(engine.hasKey).toBe(true)
    expect(engine.handlers).not.toBeNull()
    // The lens and the card both say it is listening, on a tab the wearer can see.
    await until(() => bridge.status.includes('[통역]'), 'the five-tab bar')
    expect(bridge.status).toContain('듣는 중')
    expect(transNote()).toContain('듣습니다')
    expect(document.querySelector('#trans-btn')?.getAttribute('data-state')).toBe('listening')
  })

  it('starts on “통역 켜줘” as well, and on the phone’s own tab press', async () => {
    await boot()
    askTyped('통역 켜줘')
    await until(() => selected('trans') && bridge.mic !== '', 'the interpreter')
    doubleTap()
    await until(() => selected('assistant'), 'home again')

    tab('trans')?.click()
    await until(() => selected('trans') && bridge.mic !== '', 'the interpreter from the tab')
  })

  it('puts the conversation on the lens and in the phone list', async () => {
    await boot()
    tab('trans')?.click()
    await until(() => engine.handlers !== null, 'the engine')
    engine.handlers.onFinal({ language: 'vi', original: 'Cái này bao nhiêu tiền?', translation: '이거 얼마예요?' }, 'u1')
    await until(() => bridge.body.includes('이거 얼마예요?'), 'the subtitle')
    expect(bridge.body).toContain('Cái này bao nhiêu tiền?')
    expect(transRows()).toHaveLength(1)
    expect(transRows()[0].textContent).toContain('이거 얼마예요?')

    engine.handlers.onFinal({ language: 'vi', original: '350.000 đồng', translation: '35만 동이에요' }, 'u2')
    await until(() => transRows().length === 2, 'the second line')
    // 💰 the phone turns a local price into won (the lens keeps the short line).
    expect(transRows()[1].textContent).toContain('약')
    expect(transRows()[1].textContent).toContain('원')
  })

  it('one temple tap switches only the top line to 말하세요, and the next tap goes back to 듣는 중', async () => {
    await boot()
    tab('trans')?.click()
    await until(() => engine.handlers !== null, 'the engine')
    // Listening: chunks reach the engine.
    bridge.audioCbs.forEach((cb) => cb(new Uint8Array(640)))
    expect(engine.chunks).toBe(1)
    tap()
    await until(() => bridge.status.includes('말하세요'), 'the speaking status line')
    expect(bridge.status).toContain('톡: 끝')
    expect(bridge.layout).toBe('page')
    // 말하기 mode: the microphone belongs to the wearer's Korean, not the engine.
    bridge.audioCbs.forEach((cb) => cb(new Uint8Array(640)))
    expect(engine.chunks).toBe(1)
    // Nothing was said, so the next tap simply returns to listening.
    tap()
    await until(() => bridge.status.includes('듣는 중'), 'the listening status line again')
    expect(bridge.status).toContain('톡: 말하기')
    expect(engine.paused).toEqual([])
    bridge.audioCbs.forEach((cb) => cb(new Uint8Array(640)))
    expect(engine.chunks).toBe(2)
  })

  it('keeps the phone pause button apart from the tap (⏸ 멈춤 / ▶ 다시)', async () => {
    await boot()
    tab('trans')?.click()
    await until(() => engine.handlers !== null, 'the engine')
    document.querySelector<HTMLButtonElement>('#trans-pause-btn')?.click()
    await until(() => engine.paused.length === 1, 'the pause')
    expect(engine.paused).toEqual([true])
    await until(() => bridge.status.includes('일시정지'), 'the paused status line')
    document.querySelector<HTMLButtonElement>('#trans-pause-btn')?.click()
    await until(() => engine.paused.length === 2, 'the resume')
    expect(engine.paused).toEqual([true, false])
  })

  it('ends on two taps: the socket closes, the microphone stops, 비서 comes back', async () => {
    await boot()
    tab('trans')?.click()
    await until(() => engine.handlers !== null && bridge.mic !== '', 'the interpreter')
    doubleTap()
    await until(() => selected('assistant'), 'home')
    expect(engine.closed).toBe(1)
    expect(bridge.micOff).toBeGreaterThan(0)
    expect(bridge.status.startsWith('[비서] 공항 뉴스 통역 사진 소리')).toBe(true)
    expect(document.querySelector('#trans-btn')?.getAttribute('data-state')).toBe('idle')
  })

  it('ends on the word “그만”, which the same microphone heard', async () => {
    await boot()
    tab('trans')?.click()
    await until(() => engine.handlers !== null, 'the engine')
    engine.handlers.onFinal({ language: 'ko', original: '그만', translation: '' }, 'u1')
    await until(() => selected('assistant'), 'home after 그만')
    expect(engine.closed).toBe(1)
  })

  it('leaves nothing running when the wearer presses another tab', async () => {
    await boot()
    tab('trans')?.click()
    await until(() => engine.handlers !== null && bridge.mic !== '', 'the interpreter')
    tab('photo')?.click()
    await until(() => bridge.body.includes('무엇이든 찍어 보세요'), 'the camera invitation')
    expect(engine.closed).toBe(1)
  })

  it('takes a new session when the engine is changed while listening', async () => {
    await boot()
    tab('trans')?.click()
    await until(() => engine.handlers !== null, 'the first session')
    const first = engine.handlers
    const select = document.querySelector<HTMLSelectElement>('#set-trans-engine')!
    select.value = 'gemini'
    select.dispatchEvent(new Event('change', { bubbles: true }))
    // The old session is closed before the new one starts: never two engines.
    await until(() => engine.handlers !== first, 'the new engine')
    expect(engine.closed).toBeGreaterThanOrEqual(1)
    expect(JSON.parse(localStorage.getItem('even-ai-voice.settings.v1') ?? '{}').transEngine).toBe('gemini')
  })

  it('shows the ▶ 한글 발음 line under the wearer’s own line in the phone list too', async () => {
    await boot()
    const ui = await import('../src/ui')
    ui.showTransLines([
      {
        id: 1,
        lang: 'ko',
        original: '안녕하세요',
        translation: 'Xin chào',
        krw: 'Xin chào',
        live: false,
        who: '나',
        pronunciation: '신 짜오↘',
      },
    ])
    const pron = document.querySelector('#trans-list .trans-pron')
    expect(pron?.textContent).toBe('▶ 신 짜오↘')
    expect(document.querySelector('#trans-list .trans-row')?.getAttribute('data-lang')).toBe('ko')
  })

  it('shows the glasses connection in the header, and the six tabs on the phone', async () => {
    await boot()
    // 🔗 the badge follows the bridge: a page that the glasses accepted is a link.
    expect(badge()).toBe('connected')
    expect(document.querySelector('#glasses-link-text')?.textContent).toBe('안경 연결됨')
    const tabs = [...document.querySelectorAll('#mode-tabs .tab')].map((b) => b.getAttribute('data-mode'))
    // 1.5.0: the sixth tab is ⚙️ 설정 — a shortcut to the settings box, not a mode,
    // so it carries data-tab instead of data-mode.
    expect(tabs).toEqual(['assistant', 'airport', 'news', 'trans', 'photo', 'sound', null])
    expect(document.querySelector('#tab-settings')?.getAttribute('data-tab')).toBe('settings')
  })

  it('turns the header badge red when the bridge stops answering', async () => {
    await boot()
    const ui = await import('../src/ui')
    expect(badge()).toBe('connected')
    ui.setGlassesLink('disconnected')
    expect(badge()).toBe('disconnected')
    expect(document.querySelector('#glasses-link-text')?.textContent).toBe('안경 끊김')
    ui.setGlassesLink('preview')
    expect(document.querySelector('#glasses-link-text')?.textContent).toBe('미리보기')
  })

  it('keeps the keys and relay addresses folded away, and the daily switches in reach', async () => {
    await boot()
    // 🔑 the key fields live inside a group that starts closed.
    const groups = [...document.querySelectorAll('details.group')] as HTMLDetailsElement[]
    expect(groups.length).toBeGreaterThanOrEqual(2)
    for (const group of groups) expect(group.open).toBe(false)
    const keyGroup = groups.find((g) => g.textContent?.includes('API 키'))!
    expect(keyGroup.querySelector('#set-groq-key')).not.toBeNull()
    expect(keyGroup.querySelector('#set-deepgram-key')).not.toBeNull()
    expect(keyGroup.querySelector('#set-key')).not.toBeNull()
    // The engine, the mic and the interpreter's switches are not folded.
    for (const sel of ['#set-stt', '#set-llm', '#set-mic', '#set-trans-engine', '#set-trans-lang']) {
      expect(document.querySelector(sel)?.closest('details.group')).toBeNull()
    }
  })

  it('keeps the photo wait alive with a ten-second countdown on the lens', async () => {
    await boot({ relayUrl: 'https://txdenton.vercel.app' })
    const main = await import('../src/main')
    // The app's interval is ten seconds; the test asks for the same code fast.
    main.setPhotoCountdownMs(30)
    document.querySelector<HTMLButtonElement>('#photo-wait-btn')?.click()
    await until(() => bridge.body.includes('남음'), 'the photo wait')
    const painted = bridge.history.length
    await until(() => bridge.history.length > painted + 1, 'a repeated countdown repaint', 3000)
    const seen = new Set(bridge.history.filter((b) => b.includes('남음')))
    expect(seen.size).toBeGreaterThan(1)
    // ⏹ stopping the wait stops the countdown with it.
    document.querySelector<HTMLButtonElement>('#photo-cancel-btn')?.click()
    await settle(80)
    const stoppedAt = bridge.history.length
    await settle(400)
    expect(bridge.history.length).toBe(stoppedAt)
  })
})
