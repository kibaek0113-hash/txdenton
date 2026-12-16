// @vitest-environment happy-dom
// Drives the whole app (main.ts) with a fake bridge, a fake microphone and a
// fake answer engine: the temple/phone flow, auto-send on silence, the lens, the
// conversation memory and 새 대화. This is the test that catches a wiring bug the
// unit tests cannot see — for example an internal ask that a busy flag blocks.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Glasses, GlassesInput } from '../src/glasses'

const bridge = vi.hoisted(() => ({
  status: '',
  body: '',
  left: '',
  right: '',
  layout: '',
  texts: {} as Record<number, string>,
  bodyWrites: 0,
  pages: 0,
  mic: '',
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
    async startMic(source: string) {
      bridge.mic = source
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

vi.mock('../src/stt', async () => {
  const actual = await vi.importActual<typeof import('../src/stt')>('../src/stt')
  return { ...actual, transcribeGroq: vi.fn(async () => '다낭 날씨 어때?') }
})

vi.mock('../src/ask', async () => {
  const actual = await vi.importActual<typeof import('../src/ask')>('../src/ask')
  const askQuestion = vi.fn(async (question: string) => ({
    headline: question.includes('맛집') ? '미케비치 쌀국수는 두 곳이 좋아요' : '다낭은 지금 선선해요',
    lines: question.includes('맛집')
      ? ['Bánh mì Phượng은 줄이 길어요', 'Mì Quảng Bà Mua는 현지인이 많아요']
      : ['낮에는 27도예요', '저녁엔 22도예요', '얇은 긴팔이 좋아요'],
    detail: question.includes('맛집')
      ? `${question}에 대한 답이에요. 아침 일찍 가면 덜 붐벼요.`
      : `${question}에 대한 답이에요. 얇은 긴팔을 챙기면 좋아요.`,
    provider: 'groq' as const,
    model: 'openai/gpt-oss-120b',
    // A place answer names its shops, which is what the phone turns into links.
    ...(question.includes('맛집')
      ? {
          places: [
            { name: 'Bánh mì Phượng', query: 'Bánh mì Phượng Đà Nẵng' },
            { name: 'Mì Quảng Bà Mua' },
          ],
        }
      : {}),
  }))
  return { ...actual, askQuestion }
})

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

// 1.1.4: the live socket is faked, so the flow (tap → stream → transcript →
// lens) runs without a network. The real message reader has its own tests.
const fakeLive = vi.hoisted(() => ({
  sessions: [] as {
    options: Record<string, unknown>
    sent: Uint8Array[]
    closed: boolean
    cancelled: boolean
  }[],
  reply: { heard: '', said: '', audioMs: 0, interrupted: false },
  answer: { headline: '', lines: [] as string[], detail: '' },
  failOpen: '' as '' | 'rate' | 'socket',
  failTurn: false,
  enqueued: 0,
  stopped: 0,
}))

vi.mock('../src/live', async () => {
  const actual = await vi.importActual<typeof import('../src/live')>('../src/live')
  class FakeLiveSession {
    options: Record<string, unknown>
    sent: Uint8Array[] = []
    closed = false
    cancelled = false
    constructor(options: Record<string, unknown>) {
      this.options = options
      fakeLive.sessions.push(this as unknown as (typeof fakeLive.sessions)[number])
    }
    async open() {
      if (fakeLive.failOpen === 'rate') throw new actual.LiveError('Gemini 4 Live 무료 사용량 한도에 걸렸어요.', true)
      if (fakeLive.failOpen === 'socket') throw new actual.LiveError('Gemini 4 Live에 연결하지 못했어요.')
    }
    sendAudio(pcm: Uint8Array) {
      this.sent.push(pcm)
    }
    async endTurn() {
      if (fakeLive.failTurn) throw new actual.LiveError('Gemini 4 Live 무료 사용량 한도에 걸렸어요.', true)
      return { ...fakeLive.reply }
    }
    get partial() {
      return { ...fakeLive.reply }
    }
    answer() {
      return { ...fakeLive.answer, lines: [...fakeLive.answer.lines] }
    }
    close() {
      this.closed = true
    }
    cancel() {
      this.cancelled = true
    }
  }
  return {
    ...actual,
    LiveSession: FakeLiveSession,
    createLivePlayer: () => ({
      enqueue: () => {
        fakeLive.enqueued++
      },
      stop: () => {
        fakeLive.stopped++
      },
      close: () => {
        fakeLive.stopped++
      },
      playedMs: 0,
    }),
  }
})

const html = readFileSync(join(process.cwd(), 'index.html'), 'utf8')
const bodyHtml = html
  .slice(html.indexOf('<body>') + 6, html.indexOf('</body>'))
  .replace(/<script[\s\S]*?<\/script>/g, '')

function chunk(amp: number, ms = 100): Uint8Array {
  return new Uint8Array(new Int16Array(Math.round((16000 * ms) / 1000)).fill(amp).buffer)
}

async function until(check: () => boolean, label: string, ms = 3000): Promise<void> {
  const start = Date.now()
  while (!check()) {
    if (Date.now() - start > ms) throw new Error(`timed out waiting for ${label}`)
    await new Promise((r) => setTimeout(r, 20))
  }
}

const phase = () => document.querySelector('#mic-btn')?.getAttribute('data-phase')
const answerVisible = () => !(document.querySelector('#answer-card') as HTMLElement).hidden

/**
 * A fresh page and a fresh module graph: what the Even app does when the wearer
 * switches away and back (its WebView is rebuilt), which used to wipe the
 * conversation and the last answer out of memory (1.0.7).
 */
async function reloadApp(): Promise<void> {
  vi.resetModules()
  document.body.innerHTML = bodyHtml
  bridge.status = ''
  bridge.body = ''
  bridge.left = ''
  bridge.right = ''
  bridge.layout = ''
  bridge.texts = {}
  bridge.pages = 0
  bridge.mic = ''
  bridge.audioCbs = []
  bridge.inputCbs = []
  await import('../src/main')
  await until(() => bridge.pages === 1, 'the glasses page after a reload')
}

async function submitQuestion(text: string): Promise<void> {
  const input = document.querySelector('#ask-input') as HTMLInputElement
  input.value = text
  document
    .querySelector('#ask-form')
    ?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
}

describe('the app end to end', () => {
  beforeEach(() => {
    bridge.status = ''
    bridge.body = ''
    bridge.left = ''
    bridge.right = ''
    bridge.layout = ''
    bridge.texts = {}
    bridge.pages = 0
    bridge.mic = ''
    bridge.audioCbs = []
    bridge.inputCbs = []
    document.body.innerHTML = bodyHtml
    localStorage.clear()
    localStorage.setItem('even-ai-voice.settings.v1', JSON.stringify({ groqKey: 'gsk_test', dashOn: false }))
  })

  it('asks by voice, answers on the lens and phone, and forgets on 새 대화', async () => {
    const { askQuestion } = await import('../src/ask')
    const ask = vi.mocked(askQuestion)
    ask.mockClear()

    await reloadApp()
    await until(() => (document.querySelector('#status')?.textContent ?? '').includes('준비됐어요'), 'ready')

    // The big phone button starts listening and opens the phone mic.
    document.querySelector<HTMLButtonElement>('#mic-btn')?.click()
    await until(() => phase() === 'listening', 'listening')
    await until(() => bridge.mic === 'phone', 'the phone microphone')
    expect(document.querySelector('#mic-label')?.textContent).toBe('듣고 있어요')
    expect(bridge.status).toContain('듣는 중')

    // Speak for 300 ms, then pause for 1.2 s: the app sends the question itself.
    const emit = (bytes: Uint8Array) => bridge.audioCbs.forEach((cb) => cb(bytes))
    for (let i = 0; i < 3; i++) emit(chunk(1500))
    for (let i = 0; i < 12; i++) emit(chunk(0))

    await until(() => answerVisible(), 'the answer card')
    expect(ask).toHaveBeenCalledTimes(1)
    expect(ask.mock.calls[0][0]).toBe('다낭 날씨 어때')
    expect(ask.mock.calls[0][1]).toEqual([])

    expect(document.querySelector('#answer-title')?.textContent).toBe('다낭은 지금 선선해요')
    expect(document.querySelectorAll('#answer-lines li')).toHaveLength(3)
    expect(document.querySelector('#answer-detail')?.textContent).toContain('얇은 긴팔')
    expect(bridge.body).toContain('· 낮에는 27도예요')
    expect(bridge.status).toContain('답변')
    expect(document.querySelectorAll('#log .turn')).toHaveLength(2)

    // The answer is one scrollable body (1.0.8), so a temple tap starts the next
    // question.
    bridge.inputCbs.forEach((cb) => cb('tap'))
    await until(() => phase() === 'listening', 'listening again after a tap')
    // Stop that recording without speech: the app says it heard nothing.
    bridge.inputCbs.forEach((cb) => cb('tap'))
    await until(() => phase() === 'idle', 'idle after an empty tap')
    expect(document.querySelector('#ask-note')?.textContent).toContain('다시 말해')

    // A typed follow-up carries the earlier turns back to the model.
    document.querySelector<HTMLButtonElement>('#mic-btn')?.click()
    await until(() => phase() === 'listening', 'listening for typed follow-up')
    const input = document.querySelector('#ask-input') as HTMLInputElement
    input.value = '그럼 2번은?'
    document
      .querySelector('#ask-form')
      ?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await until(() => ask.mock.calls.length === 2, 'the follow-up answer')
    const turns = ask.mock.calls[1][1] as unknown as { role: string; text: string }[]
    expect(turns.map((t) => t.role)).toEqual(['user', 'assistant'])
    expect(turns[0].text).toBe('다낭 날씨 어때')
    expect(document.querySelector('#ask-input')).toBeTruthy()

    // 새 대화 clears the answer, the log and the lens.
    document.querySelector<HTMLButtonElement>('#clear-btn')?.click()
    await until(() => !answerVisible(), 'the cleared answer')
    expect(document.querySelector('#log .empty')).toBeTruthy()
    expect(bridge.body).toContain('안경 다리를 톡 누르고')
    expect(phase()).toBe('idle')
  })

  it('keeps the conversation and the last answer across a reload, and 새 대화 forgets both', async () => {
    await reloadApp()
    await until(() => (document.querySelector('#status')?.textContent ?? '').includes('준비됐어요'), 'ready')

    await submitQuestion('다낭 날씨 어때?')
    await until(() => answerVisible(), 'the first answer')
    await until(
      () => !!localStorage.getItem('even_ai_voice_history_v1'),
      'the saved conversation',
    )
    expect(JSON.parse(localStorage.getItem('even_ai_voice_history_v1') ?? '[]')).toHaveLength(2)
    expect(localStorage.getItem('even_ai_voice_last_answer_v1')).toContain('다낭은 지금 선선해요')

    // Switch apps and come back: the phone still shows the log and the answer.
    await reloadApp()
    await until(() => answerVisible(), 'the restored answer card')
    expect(document.querySelector('#answer-title')?.textContent).toBe('다낭은 지금 선선해요')
    expect(document.querySelectorAll('#log .turn')).toHaveLength(2)
    expect(document.querySelector('#log .turn.assistant')?.textContent).toContain(
      'Groq · openai/gpt-oss-120b',
    )
    expect(phase()).toBe('idle')
    expect(document.querySelector('#answer-note')?.textContent).toContain('두 번')

    // And a double tap on the glasses brings that answer up from its first page.
    bridge.inputCbs.forEach((cb) => cb('doubleTap'))
    await until(() => (bridge.body ?? '').includes('낮에는 27도'), 'the restored answer on the lens')
    expect(bridge.status).toContain('답변')
    expect(document.querySelector('#answer-title')?.textContent).toBe('다낭은 지금 선선해요')

    // 새 대화 forgets it in storage too, so a reload cannot bring it back.
    document.querySelector<HTMLButtonElement>('#clear-btn')?.click()
    await until(() => !answerVisible(), 'the cleared answer')
    expect(localStorage.getItem('even_ai_voice_history_v1')).toBeNull()
    expect(localStorage.getItem('even_ai_voice_last_answer_v1')).toBeNull()

    await reloadApp()
    await until(() => !!document.querySelector('#log .empty'), 'the empty log after a reload')
    expect(answerVisible()).toBe(false)
  })

  it('keeps the 길찾기 buttons under the answer across a reload (1.1.3)', async () => {
    await reloadApp()
    await until(() => (document.querySelector('#status')?.textContent ?? '').includes('준비됐어요'), 'ready')

    await submitQuestion('근처 쌀국수 맛집 추천해줘')
    await until(() => answerVisible(), 'the answer')
    const links = () => [...document.querySelectorAll<HTMLAnchorElement>('#answer-nav a')]
    await until(() => links().length === 2, 'the map links')
    expect(links()[0].textContent).toBe('🗺️ Bánh mì Phượng 길찾기')
    expect(links()[0].href).toContain('travelmode=walking')
    expect((document.querySelector('#answer-nav') as HTMLElement).hidden).toBe(false)
    const saved = JSON.parse(localStorage.getItem('even_ai_voice_last_answer_v1') ?? '{}')
    expect(saved.places.map((p: { name: string }) => p.name)).toEqual(['Bánh mì Phượng', 'Mì Quảng Bà Mua'])

    // The Even app rebuilds the WebView when the wearer comes back: the links
    // are still under the same answer, without asking the model again.
    await reloadApp()
    await until(() => answerVisible(), 'the restored answer')
    await until(() => links().length === 2, 'the restored map links')
    expect(links()[1].textContent).toBe('🗺️ Mì Quảng Bà Mua 길찾기')
  })
})

describe('Gemini 4 Live (1.1.4)', () => {
  beforeEach(() => {
    fakeLive.sessions = []
    fakeLive.reply = { heard: '', said: '', audioMs: 0, interrupted: false }
    fakeLive.answer = { headline: '', lines: [], detail: '' }
    fakeLive.failOpen = ''
    fakeLive.failTurn = false
    fakeLive.enqueued = 0
    fakeLive.stopped = 0
    localStorage.clear()
    // The live mode needs the Gemini key; the Groq key is there for the fallback.
    localStorage.setItem(
      'even-ai-voice.settings.v1',
      JSON.stringify({ groqKey: 'gsk_test', geminiKey: 'AIza_test', llm: 'live', dashOn: false }),
    )
  })

  it('streams the microphone to the model and shows its answer on the lens and phone', async () => {
    const { askQuestion } = await import('../src/ask')
    const ask = vi.mocked(askQuestion)
    ask.mockClear()
    await reloadApp()
    await until(
      () => (document.querySelector('#status')?.textContent ?? '').includes('Gemini 4 Live'),
      'the live engine name',
    )

    document.querySelector<HTMLButtonElement>('#mic-btn')?.click()
    await until(() => phase() === 'listening', 'listening')
    await until(() => bridge.mic === 'phone', 'the microphone')
    expect(fakeLive.sessions).toHaveLength(1)
    expect(bridge.status).toContain('실시간')
    // The session was given the saved voice and the 실시간 검색 switch.
    expect(fakeLive.sessions[0].options.voice).toBe('Kore')
    expect(fakeLive.sessions[0].options.search).toBe(true)

    const emit = (bytes: Uint8Array) => bridge.audioCbs.forEach((cb) => cb(bytes))
    for (let i = 0; i < 3; i++) emit(chunk(1500))
    expect(fakeLive.sessions[0].sent).toHaveLength(3)

    fakeLive.reply = {
      heard: '다낭 날씨 어때',
      said: '지금 28도인데 바람이 약해요. 비는 30% 정도 와요.',
      audioMs: 2400,
      interrupted: false,
    }
    fakeLive.answer = {
      headline: '지금 28도인데 바람이 약해요',
      lines: ['비는 30% 정도 와요'],
      detail: '지금 28도인데 바람이 약해요. 비는 30% 정도 와요.',
    }
    // A temple tap ends the question instead of a recording.
    bridge.inputCbs.forEach((cb) => cb('tap'))
    await until(() => answerVisible(), 'the live answer')

    expect(ask).not.toHaveBeenCalled()
    expect(fakeLive.sessions[0].closed).toBe(true)
    expect(document.querySelector('#answer-title')?.textContent).toBe('지금 28도인데 바람이 약해요')
    expect(bridge.body).toContain('28도')
    expect(document.querySelector('#answer-meta')?.textContent).toBe('Gemini · gemini-4-live · 웹 검색')
    expect(document.querySelectorAll('#log .turn')).toHaveLength(2)
    expect(document.querySelector('#log .turn.user')?.textContent).toContain('다낭 날씨 어때')
    expect(document.querySelector('#log .turn.assistant')?.textContent).toContain('gemini-4-live')
    const saved = JSON.parse(localStorage.getItem('even_ai_voice_last_answer_v1') ?? '{}')
    expect(saved.model).toBe('gemini-4-live')
    expect(saved.headline).toContain('28도')
  })

  it('answers on the ordinary route when the live socket is rate-limited', async () => {
    const { askQuestion } = await import('../src/ask')
    const ask = vi.mocked(askQuestion)
    ask.mockClear()
    fakeLive.failOpen = 'rate'
    await reloadApp()

    document.querySelector<HTMLButtonElement>('#mic-btn')?.click()
    await until(() => phase() === 'error', 'the error state')
    expect(document.querySelector('#ask-note')?.textContent).toContain('한도')
    expect(document.querySelector('#ask-note')?.textContent).toContain('Groq·Gemini')
    expect(ask).not.toHaveBeenCalled()
    // The lens says what to do, not a frozen "듣는 중".
    expect(bridge.body).toContain('폰 화면')
  })

  it('answers the words it heard when the live answer itself fails', async () => {
    const { askQuestion } = await import('../src/ask')
    const ask = vi.mocked(askQuestion)
    ask.mockClear()
    fakeLive.failTurn = true
    fakeLive.reply = {
      heard: '근처 쌀국수 맛집 추천해줘',
      said: '',
      audioMs: 0,
      interrupted: false,
    }
    await reloadApp()

    document.querySelector<HTMLButtonElement>('#mic-btn')?.click()
    await until(() => phase() === 'listening', 'listening')
    await until(() => bridge.mic === 'phone', 'the microphone')
    bridge.audioCbs.forEach((cb) => cb(chunk(1500)))
    bridge.inputCbs.forEach((cb) => cb('tap'))

    await until(() => answerVisible(), 'the fallback answer')
    expect(ask).toHaveBeenCalledTimes(1)
    expect(ask.mock.calls[0][0]).toBe('근처 쌀국수 맛집 추천해줘')
    expect(document.querySelector('#answer-title')?.textContent).toBe('미케비치 쌀국수는 두 곳이 좋아요')
    expect(document.querySelector('#ask-note')?.textContent).toContain('Groq·Gemini로 답했어요')
  })
})

// ── 🔁 연속 대화 (1.4.4) ─────────────────────────────────────────────────────
// “안경다리 계속 눌러야하는게 귀찮네” — the microphone comes back by itself. The
// state machine has its own tests (followup.test.ts); these prove the wiring:
// the answer, the wait, the reopen, the two-tap stop and the silence guard.
describe('연속 대화 (1.4.4)', () => {
  const emit = (bytes: Uint8Array) => bridge.audioCbs.forEach((cb) => cb(bytes))
  const note = () => document.querySelector('#ask-note')?.textContent ?? ''
  const turns = () => document.querySelectorAll('#log .turn').length
  /** The mic is open and its recorder collecting: `bridge.mic` is set after that. */
  const micOpen = () => phase() === 'listening' && bridge.mic === 'phone'

  /** The temple tap (the phone's big button here), until the mic really listens. */
  async function tapForMic(): Promise<void> {
    document.querySelector<HTMLButtonElement>('#mic-btn')?.click()
    await until(micOpen, 'listening with the phone microphone')
  }

  /** One spoken question that the app sends by itself after the pause. */
  async function askByVoice(): Promise<void> {
    for (let i = 0; i < 3; i++) emit(chunk(1500))
    for (let i = 0; i < 12; i++) emit(chunk(0))
  }

  beforeEach(() => {
    // The previous test's app is a separate module instance whose 연속 대화 loop
    // may still be waiting to reopen the mic. Leaving the screen (what Android
    // sends) stops it before the next app starts on the same DOM.
    bridge.inputCbs.forEach((cb) => {
      try {
        cb('foregroundExit')
      } catch {
        /* a finished instance */
      }
    })
    bridge.status = ''
    bridge.body = ''
    bridge.left = ''
    bridge.right = ''
    bridge.layout = ''
    bridge.texts = {}
    bridge.pages = 0
    bridge.mic = ''
    bridge.audioCbs = []
    bridge.inputCbs = []
    document.body.innerHTML = bodyHtml
    localStorage.clear()
  })

  /** The app with 연속 대화 on and the settle wait shortened for the test. */
  async function startHandsFree(): Promise<void> {
    localStorage.setItem(
      'even-ai-voice.settings.v1',
      JSON.stringify({ groqKey: 'gsk_test', dashOn: false, handsFree: true }),
    )
    await reloadApp()
    const main = await import('../src/main')
    main.setFollowUpSettleMs(0)
    await until(() => (document.querySelector('#status')?.textContent ?? '').includes('준비됐어요'), 'ready')
  }

  it('opens the microphone again after an answer, without a tap', async () => {
    await startHandsFree()
    document.querySelector<HTMLButtonElement>('#mic-btn')?.click()
    await until(() => phase() === 'listening', 'listening')
    await until(() => bridge.mic === 'phone', 'the phone microphone')
    // The lens and the phone both say the loop is on and how to end it.
    expect(bridge.status).toContain('연속 대화 중')
    expect(bridge.status).toContain('두 번 톡')
    expect(bridge.body).toContain('말씀하세요')
    expect(note()).toContain('계속 말해도')

    await askByVoice()
    await until(() => answerVisible(), 'the answer')
    expect(document.querySelector('#answer-title')?.textContent).toBe('다낭은 지금 선선해요')
    // From the answer, no tap: the mic opens on its own.
    bridge.mic = ''
    await until(micOpen, 'listening again without a tap', 4000)
    expect(document.querySelector('#mic-label')?.textContent).toBe('듣고 있어요')
    expect(bridge.status).toContain('연속 대화 중')
  })

  it('leaves the microphone shut after an answer when 연속 대화 is off', async () => {
    localStorage.setItem('even-ai-voice.settings.v1', JSON.stringify({ groqKey: 'gsk_test', dashOn: false }))
    await reloadApp()
    await until(() => (document.querySelector('#status')?.textContent ?? '').includes('준비됐어요'), 'ready')
    await tapForMic()
    expect(bridge.status).toContain('듣는 중')

    await askByVoice()
    await until(() => answerVisible(), 'the answer')
    // A second and a half is the shortest settle: nothing may open after it.
    await new Promise((r) => setTimeout(r, 600))
    expect(phase()).toBe('answer')
    expect(bridge.status).not.toContain('연속 대화')
  })

  it('answers what was said and shuts the mic after two taps', async () => {
    const { askQuestion } = await import('../src/ask')
    const ask = vi.mocked(askQuestion)
    ask.mockClear()
    await startHandsFree()

    await tapForMic()
    await askByVoice()
    await until(() => answerVisible(), 'the first answer')
    bridge.mic = ''
    await until(micOpen, 'listening again without a tap', 4000)

    // The wearer says something and ends the loop with two taps: the words are
    // still answered, and the microphone must not come back after that answer.
    for (let i = 0; i < 4; i++) emit(chunk(1500))
    bridge.inputCbs.forEach((cb) => cb('doubleTap'))
    await until(() => turns() === 4, 'the second answer')
    expect(ask).toHaveBeenCalledTimes(2)
    expect(note()).toContain('연속 대화를 멈췄어요')
    await new Promise((r) => setTimeout(r, 600))
    expect(phase()).not.toBe('listening')
  })

  it('ends the loop after two listens in a row that hear nothing', async () => {
    await startHandsFree()
    await tapForMic()

    // First empty listen: a tap ends it with nothing said, and the loop retries.
    bridge.inputCbs.forEach((cb) => cb('tap'))
    await until(() => phase() === 'idle', 'idle after an empty listen')
    bridge.mic = ''
    await until(micOpen, 'listening again after one silence', 4000)
    expect(note()).toContain('계속 말해도')

    // Second in a row: the loop ends with the note instead of listening forever.
    bridge.inputCbs.forEach((cb) => cb('tap'))
    await until(() => note().includes('무음이 이어져'), 'the silence note')
    expect(note()).toContain('톡으로 다시 시작하세요')
    await new Promise((r) => setTimeout(r, 600))
    expect(phase()).not.toBe('listening')
  })

  it('stops the wait with two taps on the answer, and a typed question starts it again', async () => {
    await startHandsFree()
    await tapForMic()
    await askByVoice()
    await until(() => answerVisible(), 'the answer')
    // Two taps before the microphone opens: the loop ends there (and the answer
    // is put away as it always is).
    bridge.inputCbs.forEach((cb) => cb('doubleTap'))
    await until(() => note().includes('연속 대화를 멈췄어요'), 'the stopped note')
    await new Promise((r) => setTimeout(r, 600))
    expect(phase()).not.toBe('listening')

    // A typed question is the wearer's own move: the loop starts over from it.
    await submitQuestion('다낭 날씨 어때?')
    await until(() => turns() === 4, 'the typed answer')
    bridge.mic = ''
    await until(micOpen, 'listening after the typed answer', 4000)
  })
})
