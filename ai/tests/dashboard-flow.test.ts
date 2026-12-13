// @vitest-environment happy-dom
// The idle screen end to end: the dashboard puts the clock, the weather, the
// stocks and the rates on the lens, a switch turns it off, and a notification
// takes the lens for a few seconds and hands it back — the wiring the unit tests
// cannot see.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Glasses, GlassesInput } from '../src/glasses'
import { NOTIFY_POLL_MS } from '../src/notify'
import { clearWeatherCache } from '../src/weather'

const bridge = vi.hoisted(() => ({
  status: '',
  body: '',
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
    async createPage(status: string, body: string) {
      bridge.status = status
      bridge.body = body
      bridge.pages++
      return true
    },
    async setStatus(text: string) {
      bridge.status = text
    },
    async setBody(text: string) {
      bridge.body = text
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
  const askQuestion = vi.fn(async (question: string) => ({
    headline: '다낭은 지금 선선해요',
    lines: ['낮에는 27도예요', '저녁엔 22도예요'],
    detail: `${question}에 대한 답이에요.`,
    provider: 'groq' as const,
    model: 'openai/gpt-oss-120b',
  }))
  return { ...actual, askQuestion }
})

/* ---------------------------------------------------------------- the network */

const QUOTE_BODY = {
  ok: true,
  quotes: [
    { symbol: '005930.KS', label: '삼성전자', currency: 'KRW', price: 55200, changePercent: -1.2, ok: true },
    { symbol: '028300.KQ', label: 'HLB', currency: 'KRW', price: 26950, changePercent: -4.3, ok: true },
    { symbol: 'NVDA', label: '엔비디아', currency: 'USD', price: 135.2, changePercent: -1.8, ok: true },
    { symbol: '^KS11', label: '코스피', currency: 'KRW', price: 2480.54, changePercent: -0.7, ok: true },
  ],
  fx: { usdKrw: 1324.53, vnd100Krw: 5.09 },
  updatedAt: '2026-12-13T04:20:00.000Z',
}

const GEOCODE = {
  results: [{ name: 'Da Nang', latitude: 16.05, longitude: 108.2, timezone: 'Asia/Bangkok' }],
}

const FORECAST = {
  current: {
    time: '2026-12-13T11:00',
    temperature_2m: 28.4,
    apparent_temperature: 30,
    relative_humidity_2m: 70,
    precipitation: 0,
    weather_code: 0,
    wind_speed_10m: 8,
    is_day: 1,
  },
  daily: {
    time: ['2026-12-13', '2026-12-14', '2026-12-15'],
    weather_code: [0, 1, 2],
    temperature_2m_max: [30, 31, 30],
    temperature_2m_min: [22, 23, 22],
    precipitation_probability_max: [0, 10, 20],
    precipitation_sum: [0, 0, 0],
  },
}

const net = {
  quoteUrls: [] as string[],
  pollUrls: [] as string[],
  inbox: [] as unknown[],
}

function response(body: unknown): Response {
  return { ok: true, status: 200, json: async () => body } as unknown as Response
}

async function fakeFetch(input: unknown): Promise<Response> {
  const url = String(input)
  if (url.includes('action=quote')) {
    net.quoteUrls.push(url)
    return response(QUOTE_BODY)
  }
  if (url.includes('action=notify_poll')) {
    net.pollUrls.push(url)
    const next = net.inbox.shift()
    return response({ ok: true, notification: next ?? null })
  }
  if (url.includes('geocoding-api.open-meteo.com')) return response(GEOCODE)
  if (url.includes('api.open-meteo.com')) return response(FORECAST)
  throw new Error(`unexpected request ${url}`)
}

/* -------------------------------------------------------------------- setup */

const html = readFileSync(join(process.cwd(), 'index.html'), 'utf8')
const bodyHtml = html
  .slice(html.indexOf('<body>') + 6, html.indexOf('</body>'))
  .replace(/<script[\s\S]*?<\/script>/g, '')

const phase = () => document.querySelector('#mic-btn')?.getAttribute('data-phase')

async function boot(settings: Record<string, unknown> = {}): Promise<void> {
  vi.resetModules()
  document.body.innerHTML = bodyHtml
  localStorage.clear()
  localStorage.setItem(
    'even-ai-voice.settings.v1',
    JSON.stringify({ groqKey: 'gsk_test', dashCity: '다낭', ...settings }),
  )
  await import('../src/main')
}

/** Real-timer wait, for the tests that do not need the clock held still. */
async function waitFor(check: () => boolean, label: string, ms = 3000): Promise<void> {
  const start = Date.now()
  while (!check()) {
    if (Date.now() - start > ms) throw new Error(`timed out waiting for ${label}`)
    await new Promise((r) => setTimeout(r, 10))
  }
}

/** Fake-timer settle: lets the fetch chain and the paint finish. */
async function settle(turns = 20): Promise<void> {
  for (let i = 0; i < turns; i++) await vi.advanceTimersByTimeAsync(1)
}

/** The same wait under fake timers, where a real setTimeout would never fire. */
async function tickUntil(check: () => boolean, label: string, steps = 200): Promise<void> {
  for (let i = 0; i < steps; i++) {
    if (check()) return
    await vi.advanceTimersByTimeAsync(1)
  }
  if (!check()) throw new Error(`timed out waiting for ${label}`)
}

function tap(input: GlassesInput): void {
  bridge.inputCbs.forEach((cb) => cb(input))
}

const STOCK_LIST = ['삼성전자(005930.KS)@56000', 'HLB(028300.KQ)', '엔비디아(NVDA)@135.5', '코스피(^KS11)'].join('\n')

beforeEach(() => {
  bridge.status = ''
  bridge.body = ''
  bridge.pages = 0
  bridge.mic = ''
  bridge.audioCbs = []
  bridge.inputCbs = []
  net.quoteUrls = []
  net.pollUrls = []
  net.inbox = []
  clearWeatherCache()
  vi.stubGlobal('fetch', vi.fn(fakeFetch))
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('the idle dashboard on the lens', () => {
  it('shows the clock and the sky, the stocks with my return, and both rates', async () => {
    await boot({ dashStocks: STOCK_LIST })
    await waitFor(() => bridge.body.includes('맑음 28도'), 'the dashboard with its weather')

    const lines = bridge.body.split('\n')
    expect(lines[0]).toMatch(/^\d{2}:\d{2} · 다낭 맑음 28도$/)
    expect(lines).toContain('삼성전자 55,200원 (-1.2%) | 내 -1.4%')
    expect(lines).toContain('HLB 26,950원 (-4.3%)')
    expect(lines).toContain('엔비디아 $135.20 (-1.8%) | 내 -0.2%')
    expect(lines).toContain('코스피 2,480.54 (-0.7%)')
    expect(lines).toContain('달러 1,324.5원 · 100동 5.09원')
    expect(bridge.status).toContain('시세')
    expect(phase()).toBe('idle')

    // The phone says the same, with the average price spelled out.
    const rows = [...document.querySelectorAll('#dash-list .dash-row')]
    expect(rows).toHaveLength(4)
    expect(rows[0].textContent).toContain('삼성전자')
    expect(rows[0].textContent).toContain('55,200원')
    expect(rows[0].textContent).toContain('내 -1.4%')
    expect(rows[0].textContent).toContain('평단 56,000원')

    // Only the symbols were asked for: the purchase prices stayed on the device.
    expect(net.quoteUrls.length).toBeGreaterThan(0)
    const asked = new URL(net.quoteUrls[0])
    expect(asked.searchParams.get('symbols')).toBe('005930.KS,028300.KQ,NVDA,^KS11')
    expect(net.quoteUrls[0]).not.toContain('56000')
    expect(net.quoteUrls[0]).not.toContain('135.5')
    expect(document.querySelector<HTMLTextAreaElement>('#set-stocks')?.value).toBe(STOCK_LIST)
  })

  it('keeps the lens blank when the wearer turns it off, and brings it back with the switch', async () => {
    await boot({ dashOn: false, dashStocks: STOCK_LIST })
    await waitFor(() => bridge.body.includes('안경 다리를 톡 누르고'), 'the blank lens')
    expect(net.quoteUrls).toHaveLength(0)

    document.querySelector<HTMLInputElement>('#set-dash')!.checked = true
    document.querySelector<HTMLInputElement>('#set-dash')!.dispatchEvent(new Event('change', { bubbles: true }))
    await waitFor(() => bridge.body.includes('삼성전자'), 'the dashboard after the switch')
    const saved = JSON.parse(localStorage.getItem('even-ai-voice.settings.v1') ?? '{}')
    expect(saved.dashOn).toBe(true)
  })

  it('refreshes the quotes when the wearer comes back to the screen', async () => {
    vi.useFakeTimers()
    await boot({ dashStocks: STOCK_LIST })
    await tickUntil(() => net.quoteUrls.length === 1, 'the first quote request')
    tap('foregroundEnter')
    await settle()
    expect(net.quoteUrls.length).toBe(2)
  })
})

describe('an important notification taking the lens', () => {
  const NOTIFY = {
    id: 'n-1',
    app: '카카오톡',
    title: '엄마',
    text: '보고 싶다\n밥은 먹었니?',
    at: '2026-12-13T04:20:00.000Z',
  }

  it('pops up for the chosen seconds and then gives the lens back', async () => {
    vi.useFakeTimers()
    await boot({ dashStocks: STOCK_LIST, notifyOn: true, notifySec: 5, notifyToken: 'testtoken1234567890' })
    await tickUntil(() => bridge.body.includes('삼성전자'), 'the dashboard')
    expect(net.pollUrls.length).toBeGreaterThan(0)

    net.inbox.push(NOTIFY)
    await vi.advanceTimersByTimeAsync(NOTIFY_POLL_MS)
    await settle()
    expect(bridge.body).toContain('[알림 · 카카오톡] 엄마')
    expect(bridge.body).toContain('보고 싶다')
    expect(bridge.body).not.toContain('삼성전자')
    expect(bridge.status).toContain('알림')

    // Five seconds later the dashboard is back, by itself.
    await vi.advanceTimersByTimeAsync(5000)
    await settle()
    expect(bridge.body).toContain('삼성전자 55,200원')
    expect(bridge.status).toContain('시세')

    // And the phone keeps the notification.
    const list = document.querySelector('#notify-list')?.textContent ?? ''
    expect(list).toContain('카카오톡 · 엄마')
    expect(list).toContain('보고 싶다')
  })

  it('waits for the answer to be put away instead of cutting it off', async () => {
    vi.useFakeTimers()
    await boot({ dashStocks: STOCK_LIST, notifyOn: true, notifySec: 5, notifyToken: 'testtoken1234567890' })
    await tickUntil(() => bridge.body.includes('삼성전자'), 'the dashboard')
    const input = document.querySelector('#ask-input') as HTMLInputElement
    input.value = '다낭 날씨 어때?'
    document.querySelector('#ask-form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await settle()
    expect(bridge.body).toContain('낮에는 27도예요')

    net.inbox.push(NOTIFY)
    await vi.advanceTimersByTimeAsync(NOTIFY_POLL_MS)
    await settle()
    // The answer is not replaced while it is being read.
    expect(bridge.body).toContain('낮에는 27도예요')
    expect(document.querySelector('#notify-note')?.textContent).toContain('폰에 적어 뒀')

    // Two taps put the answer away, and the waiting notification gets the lens.
    tap('doubleTap')
    await settle()
    expect(phase()).toBe('idle')
    expect(bridge.body).toContain('[알림 · 카카오톡] 엄마')

    await vi.advanceTimersByTimeAsync(5000)
    await settle()
    expect(bridge.body).toContain('삼성전자 55,200원')
  })

  it('does not ask the relay when the wearer has not turned notifications on', async () => {
    vi.useFakeTimers()
    await boot({ dashStocks: STOCK_LIST })
    await settle()
    await vi.advanceTimersByTimeAsync(NOTIFY_POLL_MS * 3)
    await settle()
    expect(net.pollUrls).toHaveLength(0)
  })

  it('writes the URL MacroDroid needs, with this device’s own secret', async () => {
    vi.useFakeTimers()
    await boot({ dashStocks: STOCK_LIST })
    await settle()
    const token = document.querySelector<HTMLInputElement>('#notify-token')?.value ?? ''
    expect(token.length).toBeGreaterThanOrEqual(16)
    expect(token).not.toBe('damu777')
    const url = new URL(document.querySelector<HTMLInputElement>('#notify-url')?.value ?? '')
    expect(url.searchParams.get('action')).toBe('notify')
    expect(url.searchParams.get('token')).toBe(token)
    // The secret is kept on this device (settings), so a MacroDroid URL survives.
    const saved = JSON.parse(localStorage.getItem('even-ai-voice.settings.v1') ?? '{}')
    expect(saved.notifyToken).toBe(token)
  })
})
