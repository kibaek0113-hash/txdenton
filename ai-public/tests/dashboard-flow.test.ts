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
import { ddayText } from '../src/dashleft'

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
  /** What the Even app would answer for the glasses' battery (1.4.6). */
  battery: null as number | null,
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
    async battery() {
      return bridge.battery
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
  fx: { usdKrw: 1324.53, vnd100Krw: 5.09, jpy100Krw: 920.81 },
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
  locationUrls: [] as string[],
  weatherUrls: [] as string[],
  geocodeUrls: [] as string[],
  dustUrls: [] as string[],
  inbox: [] as unknown[],
  /** The relay's stored fix, when a test pretends MacroDroid pushed one. */
  fix: null as { lat: number; lon: number; label: string } | null,
}

const DUST = {
  latitude: 35.2,
  longitude: 126.9,
  current: { time: '2026-12-17T15:00', interval: 3600, pm10: 21.9, pm2_5: 12.0 },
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
  if (url.includes('air-quality-api.open-meteo.com')) {
    net.dustUrls.push(url)
    return response(DUST)
  }
  if (url.includes('geocoding-api.open-meteo.com')) {
    net.geocodeUrls.push(url)
    return response(GEOCODE)
  }
  if (url.includes('api.open-meteo.com')) {
    net.weatherUrls.push(url)
    return response(FORECAST)
  }
  if (url.includes('action=location')) {
    net.locationUrls.push(url)
    const fix = net.fix
    return response(
      fix
        ? { ok: true, hasLocation: true, ...fix, updatedAt: new Date().toISOString(), ageMs: 0 }
        : { ok: true, hasLocation: false },
    )
  }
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
  // 1.4.3: a pinned city. The wearer who pins none gets the phone's own location;
  // these tests are about the lens, so they keep the sky in one known place.
  localStorage.setItem(
    'even-ai-voice.settings.v1',
    JSON.stringify({ groqKey: 'gsk_test', dashCity: '광주', dashMode: 'cols2', ...settings }),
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
  bridge.left = ''
  bridge.right = ''
  bridge.layout = ''
  bridge.texts = {}
  bridge.pages = 0
  bridge.mic = ''
  bridge.battery = null
  bridge.audioCbs = []
  bridge.inputCbs = []
  net.quoteUrls = []
  net.pollUrls = []
  net.locationUrls = []
  net.weatherUrls = []
  net.geocodeUrls = []
  net.dustUrls = []
  net.inbox = []
  net.fix = null
  clearWeatherCache()
  vi.stubGlobal('fetch', vi.fn(fakeFetch))
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('the idle dashboard on the lens', () => {
  /** The dashboard is up when the right column has the wearer's stocks. */
  const dashboardUp = () => bridge.layout === 'cols2' && bridge.right.includes('삼성전자')

  it('splits the lens in two: clock, date, sky and batteries left, stocks right', async () => {
    await boot({ dashStocks: STOCK_LIST })
    await waitFor(dashboardUp, 'the two-column dashboard')
    await waitFor(() => bridge.left.includes('미세'), 'the dust in the left column')

    const left = bridge.left.split('\n')
    expect(left[0]).toMatch(/^\d{2}:\d{2}$/)
    expect(left[1]).toMatch(/^12\.\d{1,2} \([일월화수목금토]\)( 음\d{1,2}\.\d{1,2})?$/)
    expect(left[2]).toBe('광주 28° (체감30°)')
    expect(left[3]).toBe('미세좋음')
    // 1.4.6: the batteries are on by default; neither is readable in this test
    // (no Even app, no Battery API), so the line simply is not there.
    expect(left.some((line) => line.includes('안경'))).toBe(false)
    expect(left.some((line) => line.includes('$'))).toBe(false)
    expect(left.some((line) => line.includes('100동'))).toBe(false)

    const right = bridge.right.split('\n')
    expect(right[0]).toBe('삼성전자 55,200 ▼1.2% 내 -1.4%')
    expect(right[1]).toBe('HLB 26,950 ▼4.3%')
    expect(right[2]).toBe('엔비디아 $135.20 ▼1.8% 내 -0.2%')
    expect(right[3]).toBe('코스피 2,480.54 ▼0.7%')

    expect(bridge.status).toBe('[비서] 공항 뉴스 통역 사진 소리 · 시세 · 톡: 말하기 · 두 번 톡: 접기')
    expect(phase()).toBe('idle')

    // The phone says the same, with the average price spelled out.
    const rows = [...document.querySelectorAll('#dash-list .dash-row')]
    expect(rows).toHaveLength(4)
    expect(rows[0].textContent).toContain('삼성전자')
    expect(rows[0].textContent).toContain('55,200원')
    expect(rows[0].textContent).toContain('내 -1.4%')
    expect(rows[0].textContent).toContain('평단 56,000원')

    // The phone's preview draws the same two boxes in the same places.
    const preview = document.getElementById('lens-preview')!
    expect(preview.dataset.layout).toBe('cols2')
    const boxes = [...preview.querySelectorAll<HTMLElement>('.lens-box')]
    expect(boxes.map((b) => b.style.width)).toEqual(['172px', '396px', '576px'])
    expect(boxes[0].textContent).toContain('광주')
    expect(boxes[1].textContent).toContain('▼1.2%')

    // Only the symbols were asked for: the purchase prices stayed on the device.
    expect(net.quoteUrls.length).toBeGreaterThan(0)
    const asked = new URL(net.quoteUrls[0])
    expect(asked.searchParams.get('symbols')).toBe('005930.KS,028300.KQ,NVDA,^KS11')
    expect(net.quoteUrls[0]).not.toContain('56000')
    expect(net.quoteUrls[0]).not.toContain('135.5')
  })

  it('folds to a clear lens on a double tap, and unfolds on the next one', async () => {
    await boot({ dashStocks: STOCK_LIST })
    await waitFor(dashboardUp, 'the two-column dashboard')

    tap('doubleTap')
    await waitFor(() => bridge.layout === 'blank', 'the folded lens')
    expect(bridge.texts[2]).toBe('')
    expect(bridge.body).toBe('')
    expect(phase()).toBe('idle')

    // Folded is folded: no price tick, no clock, nothing.
    expect(bridge.texts[2]).toBe('')

    tap('doubleTap')
    await waitFor(dashboardUp, 'the dashboard back again')
  })

  it('folds from the phone too: 🧹 지금 안경 비우기 clears the dashboard', async () => {
    await boot({ dashStocks: STOCK_LIST })
    await waitFor(dashboardUp, 'the two-column dashboard')
    document.querySelector<HTMLButtonElement>('#clear-lens-btn')!.click()
    await waitFor(() => bridge.layout === 'blank', 'the lens cleared from the phone')
    expect(bridge.body).toBe('')

    // And the lens comes back the same way it went away.
    tap('doubleTap')
    await waitFor(dashboardUp, 'the dashboard back')
  })

  it('still asks when the wearer taps while folded, and folds back when done', async () => {
    vi.useFakeTimers()
    await boot({ dashStocks: STOCK_LIST })
    await tickUntil(dashboardUp, 'the two-column dashboard')
    tap('doubleTap')
    await tickUntil(() => bridge.layout === 'blank', 'the folded lens')

    const input = document.querySelector('#ask-input') as HTMLInputElement
    input.value = '다낭 날씨 어때?'
    document.querySelector('#ask-form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await settle()
    expect(bridge.layout).toBe('page')
    expect(bridge.body).toContain('낮에는 27도예요')

    // The answer put away returns to the folded lens, not to the dashboard.
    tap('doubleTap')
    await settle()
    expect(bridge.layout).toBe('blank')
    expect(bridge.body).toBe('')
  })

  it('keeps the lens blank when the wearer turns the dashboard off, and brings it back', async () => {
    await boot({ dashMode: 'off', dashStocks: STOCK_LIST })
    await waitFor(() => bridge.body.includes('AI 비서'), 'the home menu')
    // The public build's home is the native list menu (menu layout, 2026-12-19).
    expect(bridge.layout).toBe('menu')
    expect(net.quoteUrls).toHaveLength(0)

    const mode = document.querySelector<HTMLSelectElement>('#set-dash-mode')!
    mode.value = 'cols2'
    mode.dispatchEvent(new Event('change', { bubbles: true }))
    await waitFor(dashboardUp, 'the dashboard after the switch')
    const saved = JSON.parse(localStorage.getItem('even-ai-voice.settings.v1') ?? '{}')
    expect(saved.dashMode).toBe('cols2')
  })

  it('with no city pinned, the sky is the weather where the phone says they are (1.4.3)', async () => {
    // The relay holds the wearer's own coordinate (MacroDroid pushed it), and the
    // dashboard's city field is empty — so the first line is home, not the trip.
    net.fix = { lat: 35.1595, lon: 126.8526, label: '광주 치평동' }
    await boot({ dashCity: '', dashStocks: STOCK_LIST })
    await waitFor(dashboardUp, 'the two-column dashboard')
    await waitFor(() => bridge.left.includes('28°'), 'the weather at the wearer’s place')

    expect(bridge.left.split('\n')[2]).toMatch(/^광주 28° \(체감30°\)$/)
    // The fix came from the relay, and the forecast was asked at that coordinate
    // — a coordinate needs no geocoder at all.
    expect(net.locationUrls.length).toBeGreaterThan(0)
    expect(net.weatherUrls.some((u) => u.includes('latitude=35.1595'))).toBe(true)
    expect(net.geocodeUrls).toEqual([])
  })

  it('with no city and no fix at all, falls back to the home city (1.4.3)', async () => {
    await boot({ dashCity: '', dashStocks: STOCK_LIST })
    await waitFor(dashboardUp, 'the two-column dashboard')
    await waitFor(() => bridge.left.includes('28°'), 'the fallback sky')

    expect(bridge.left.split('\n')[2]).toMatch(/^서울 28° \(체감30°\)$/)
    // No fix: the geocoder is asked for the last-resort city by name.
    expect(net.geocodeUrls.some((u) => u.includes('name=Seoul'))).toBe(true)
  })

  it('puts whatever the wearer checked in the left box, and nothing else (1.4.6)', async () => {
    await boot({
      dashStocks: STOCK_LIST,
      leftItems: 'time,jpy,memo,dday',
      leftMemo: '치과 서류',
      leftDdayLabel: '베트남',
      leftDdayDate: '2027-01-31',
    })
    await waitFor(dashboardUp, 'the two-column dashboard')
    await waitFor(() => bridge.left.includes('100엔'), 'the yen line')

    const lines = bridge.left.split('\n')
    expect(lines[0]).toMatch(/^\d{2}:\d{2}$/)
    expect(lines[1]).toMatch(/^12\.\d{1,2} \([일월화수목금토]\) 음\d{1,2}\.\d{1,2}$/)
    expect(lines[2]).toBe('100엔 920.81원')
    expect(lines[3]).toBe('메모: 치과 서류')
    expect(lines[4]).toBe(ddayText('2027-01-31', '베트남', new Date()))
    // The unchecked lines are not on the lens at all — no sky, no batteries, no dollar.
    expect(bridge.left).not.toContain('광주')
    expect(bridge.left).not.toContain('안경')
    expect(bridge.left).not.toContain('$')
    // The phone's preview carries the same text, in the same box.
    const boxes = [...document.querySelectorAll<HTMLElement>('#lens-preview .lens-box')]
    expect(boxes[0].textContent).toBe(bridge.left)
  })

  it('repaints the left box the moment a line is unchecked on the phone', async () => {
    await boot({ dashStocks: STOCK_LIST })
    await waitFor(dashboardUp, 'the two-column dashboard')
    await waitFor(() => bridge.left.includes('28°'), 'the sky in the left box')

    const sky = document.getElementById('set-left-weather') as HTMLInputElement
    sky.checked = false
    sky.dispatchEvent(new Event('change', { bubbles: true }))
    await waitFor(() => !bridge.left.includes('28°'), 'the sky gone from the left box')
    expect(bridge.left.split('\n')[0]).toMatch(/^\d{2}:\d{2}$/)
  })

  it('shows the glasses’ own battery when the Even app reports one (1.4.6)', async () => {
    bridge.battery = 82
    // No Battery API in this WebView, so the phone's number is simply absent.
    await boot({ dashStocks: STOCK_LIST, leftItems: 'battery' })
    await waitFor(dashboardUp, 'the two-column dashboard')
    await waitFor(() => bridge.left.includes('안경 82%'), 'the glasses battery')
    expect(bridge.left).toBe('안경 82%')
  })

  it('draws the slim strip at the top or the bottom, three visible lines and nothing else', async () => {
    await boot({ dashMode: 'slimTop', dashStocks: STOCK_LIST })
    await waitFor(
      () => bridge.layout === 'slimTop' && bridge.body.includes('삼성전자') && bridge.body.includes('광주 28°'),
      'the slim strip with its weather',
    )
    let lines = bridge.body.split('\n')
    // 1.3.1: three lines fill the strip, and the lines under them are only the
    // blank overflow that makes the temple's swipe reach the app. Nothing of them
    // reaches the strip itself, so the wearer still sees three lines.
    expect(lines.slice(0, 3)).toHaveLength(3)
    expect(lines.slice(3).join('').trim()).toBe('·')
    // 1.2.1: the four tabs open the header, then the clock, the sky and rates.
    // 1.3.0: five tabs are wider than four, so the slim strip drops the sky's
    // word first — the clock, both rates and the tab row all stay.
    expect(lines[0]).toMatch(/^\[비서\] 공항 뉴스 통역 사진 소리·\d{2}:\d{2}·광주 28°·\$1,325·100동 5\.09$/)
    expect(lines[1]).toContain('삼성전자')
    expect(lines[1]).toContain(' · ')
    expect(bridge.status).toBe('')

    const mode = document.querySelector<HTMLSelectElement>('#set-dash-mode')!
    mode.value = 'slimBottom'
    mode.dispatchEvent(new Event('change', { bubbles: true }))
    await waitFor(() => bridge.layout === 'slimBottom', 'the strip moved to the bottom')
    lines = bridge.body.split('\n')
    expect(lines.slice(0, 3)).toHaveLength(3)
    expect(lines.slice(3).join('').trim()).toBe('·')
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
    await tickUntil(() => bridge.right.includes('삼성전자'), 'the dashboard')
    expect(net.pollUrls.length).toBeGreaterThan(0)

    net.inbox.push(NOTIFY)
    await vi.advanceTimersByTimeAsync(NOTIFY_POLL_MS)
    await settle()
    expect(bridge.layout).toBe('page')
    expect(bridge.body).toContain('[알림 · 카카오톡] 엄마')
    expect(bridge.body).toContain('보고 싶다')
    expect(bridge.body).not.toContain('삼성전자')
    expect(bridge.status).toContain('알림')

    // Five seconds later the dashboard is back, by itself.
    await vi.advanceTimersByTimeAsync(5000)
    await settle()
    expect(bridge.layout).toBe('cols2')
    expect(bridge.right).toContain('삼성전자 55,200')
    expect(bridge.status).toContain('시세')

    // And the phone keeps the notification.
    const list = document.querySelector('#notify-list')?.textContent ?? ''
    expect(list).toContain('카카오톡 · 엄마')
    expect(list).toContain('보고 싶다')
  })

  it('waits for the answer to be put away instead of cutting it off', async () => {
    vi.useFakeTimers()
    await boot({ dashStocks: STOCK_LIST, notifyOn: true, notifySec: 5, notifyToken: 'testtoken1234567890' })
    await tickUntil(() => bridge.right.includes('삼성전자'), 'the dashboard')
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
    expect(bridge.right).toContain('삼성전자 55,200')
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
