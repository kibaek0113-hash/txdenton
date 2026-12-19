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
  exits: 0,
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
    onList(cb: (sel: { index: number; name: string; event: 'tap' | 'doubleTap' }) => void) {
      bridge.listCbs.push(cb)
    },
    async exit() {
      bridge.exits++
    },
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
/** A tap on the native list row the firmware highlight is on (listEvent CLICK). */
const listTap = (index: number) => bridge.listCbs.forEach((cb) => cb({ index, name: '', event: 'tap' }))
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
  bridge.exits = 0
  bridge.audioCbs = []
  bridge.inputCbs = []
  bridge.listCbs = []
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

describe('▶ native list menu on the glasses (public build)', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(fakeFetch))
  })

  it('opens on the five-row native home list with the current airport', async () => {
    await boot()
    expect(bridge.layout).toBe('menu')
    expect(bridge.body).toContain('1. AI 비서 (말로 묻기 · 공항 변경)')
    expect(bridge.body).toContain('2. 내 공항 (혼잡도·환율·날씨)')
    expect(bridge.body).toContain('3. 라운지 · 흡연실 · 길안내')
    expect(bridge.body).toContain('4. 근처 맛집 · 길찾기')
    expect(bridge.body).toContain('5. 실시간 뉴스 · 통역')
    expect(bridge.status).toContain('[비서] 공항 뉴스 통역 사진 소리')
    expect(bridge.status).toContain('내 공항 · 인천공항 ICN')
    // A native list (ListContainerProperty): five rows, no text padding to make
    // a swipe reach the app — the firmware owns the highlight and its scroll.
    expect(bridge.body.split('\n').filter(Boolean)).toHaveLength(5)
  })

  it('opens 내 공항 from the row a native list tap names', async () => {
    await boot()
    expect(selected('assistant')).toBe(true)
    // listEvent CLICK + currentSelectItemIndex 1 → 2. 내 공항
    listTap(1)
    await until(() => selected('airport'), 'the airport tab')
    await until(() => bridge.status.includes('[공항]'), 'the airport bracket')
    await until(() => bridge.body.includes('인천공항 ICN [1/4]'), 'the airport page')
    // Two taps go back up to the home menu (the rebuilt list starts on row 1).
    doubleTap()
    await until(() => selected('assistant'), 'back on the home menu')
    await until(() => bridge.layout === 'menu' && bridge.body.includes('1. AI 비서'), 'the home list again')
  })

  it('opens 라운지 · 흡연실 · 길안내 with walking locations and transit', async () => {
    await boot()
    listTap(2) // 3. 라운지 · 흡연실 · 길안내
    await until(() => bridge.layout === 'menu' && bridge.body.includes('라운지 위치'), 'the facilities list')
    expect(bridge.body).toContain('흡연실 위치')
    expect(bridge.body).toContain('공항→시내 교통')
    expect(bridge.body).toContain('구글맵 열기')

    // 톡 → 라운지 위치 (row 1): terminal, floor and gate of the first lounge.
    listTap(0)
    await until(() => bridge.layout === 'page' && bridge.body.includes('라운지 위치 · 인천공항 ICN'), 'the lounge detail')
    expect(bridge.body).toContain('톡: 다음 라운지 · 두 번 톡: 뒤로')
    // The detail page stays within seven lines: nothing for the firmware to scroll.
    expect(bridge.body.split('\n').length).toBeLessThanOrEqual(7)

    // 두 번 톡 → back to the facilities submenu (list rebuilt from row 1).
    doubleTap()
    await until(() => bridge.layout === 'menu' && bridge.body.includes('라운지 위치'), 'back to facilities')
    listTap(1) // 2. 흡연실 위치
    await until(() => bridge.body.includes('흡연실 위치 · 인천공항 ICN'), 'the smoking detail')
    expect(bridge.body).toContain('국제선')
    expect(bridge.body.split('\n').length).toBeLessThanOrEqual(7)
    // 한 번 톡 → back to the facilities submenu.
    tap()
    await until(() => bridge.layout === 'menu' && bridge.body.includes('라운지 위치'), 'back to facilities after smoking')
    listTap(2) // 3. 공항→시내 교통
    await until(() => bridge.body.includes('공항→시내 교통 · 인천공항 ICN'), 'the transit detail')
    doubleTap()
    await until(() => bridge.layout === 'menu' && bridge.body.includes('라운지 위치'), 'facilities from transit')
    doubleTap()
    await until(() => bridge.layout === 'menu' && bridge.body.includes('3. 라운지 · 흡연실 · 길안내'), 'home from facilities')
  })

  it('opens Google Maps walking directions from 구글맵 열기', async () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null)
    await boot()
    listTap(2)
    await until(() => bridge.layout === 'menu' && bridge.body.includes('라운지 위치'), 'facilities')
    listTap(3) // 4. 구글맵 열기
    await until(() => bridge.body.includes('폰에서 구글맵 길안내를 열었어요'), 'the maps notice')
    expect(open).toHaveBeenCalled()
    const url = String(open.mock.calls.at(-1)?.[0] ?? '')
    expect(url).toContain('google.com/maps/dir/')
    expect(url).toContain('travelmode=walking')
    open.mockRestore()
  })

  it('shows nearby food in Korean and opens walking directions on a tap', async () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null)
    await boot()
    listTap(3) // 4. 근처 맛집 · 길찾기
    await until(() => bridge.layout === 'menu' && bridge.body.includes('신포국제시장'), 'the Korean food list')
    expect(bridge.status).toContain('근처 맛집 · 서울(인천)')
    expect(bridge.body).toContain('1. 신포국제시장 · 월미만두 · 단팥죽 · 인천')
    expect(bridge.body).toContain('2. 광장시장 · 빈대떡 · 김밥 · 서울 종로')
    expect(bridge.body).not.toContain('Sinpo')
    listTap(0) // 1. 신포국제시장
    await until(() => bridge.body.includes('도보 길안내를 열었어요'), 'the directions notice')
    const url = String(open.mock.calls.at(-1)?.[0] ?? '')
    expect(url).toContain('google.com/maps/dir/')
    expect(url).toContain('Sinpo') // Google Maps gets the local name
    expect(url).toContain('travelmode=walking')
    open.mockRestore()
    // Two taps go back to the home menu (the list starts on row 1).
    doubleTap()
    await until(() => bridge.layout === 'menu' && bridge.body.includes('4. 근처 맛집 · 길찾기'), 'home menu')
  })

  it('opens 실시간 뉴스 from row 5', async () => {
    await boot()
    listTap(4) // 5. 실시간 뉴스 · 통역
    await until(() => bridge.layout === 'menu' && bridge.body.includes('통역 시작'), 'the news/trans list')
    expect(bridge.body).toContain('실시간 뉴스')
    listTap(0) // 1. 실시간 뉴스
    await until(() => selected('news'), 'the news tab')
    await until(() => bridge.body.includes('1. 삼성전자'), 'the headlines')
    // Two taps from the news view come back home to the ▶ menu.
    doubleTap()
    await until(() => selected('assistant'), 'home')
    await until(() => bridge.body.includes('1. AI 비서'), 'the home menu')
  })

  it('opens 🌐 통역 from row 5, and says which key is missing rather than listening', async () => {
    await boot({ groqKey: '', geminiKey: '' })
    listTap(4)
    await until(() => bridge.layout === 'menu' && bridge.body.includes('통역 시작'), 'submenu')
    listTap(1) // 2. 통역 시작
    await until(() => selected('trans'), 'the trans tab')
    await until(() => bridge.body.includes('통역에 쓸 키가 없어요'), 'the missing key')
    expect(bridge.micStarts).toBe(0)
  })

  it('still honours the wearer’s tap gesture when the tap lands on the native list', async () => {
    await boot({ tap: 'modes' })
    expect(bridge.layout).toBe('menu')
    // tap: 다음 탭 — a list tap cycles tabs instead of opening row 1.
    listTap(0)
    await until(() => selected('airport'), 'the airport tab by the tap gesture')
  })

  it('closes the glasses page on a double tap at the home menu (shutDownPageContainer)', async () => {
    await boot()
    expect(bridge.exits).toBe(0)
    doubleTap()
    await until(() => bridge.exits >= 1, 'the glasses page to close')
  })

  it('switches the airport at once when the wearer says "다낭공항 보여줘"', async () => {
    const { askQuestion } = await import('../src/ask')
    const ask = vi.mocked(askQuestion)
    ask.mockClear()
    await boot()
    askTyped('다낭공항 보여줘')
    await until(() => selected('airport'), 'the airport tab')
    await until(() => bridge.body.includes('다낭공항 DAD'), 'the Da Nang page')
    expect(ask).not.toHaveBeenCalled()
    expect(document.querySelector('#ask-note')?.textContent).toContain('다낭공항')
  })

  it('never moves the menu while an answer is on the lens', async () => {
    await boot()
    askTyped('다낭 날씨 어때?')
    await until(() => bridge.status.includes('답변'), 'the answer')
    const writes = bridge.bodyWrites
    swipeDown()
    swipeUp()
    await settle()
    expect(bridge.bodyWrites).toBe(writes)
    expect(bridge.body).toContain('첫째 줄')
  })

  it('leaves a headline list taller than the lens to the firmware', async () => {
    await boot({ mode: 'news' })
    await until(() => bridge.body.includes('삼성전자'), 'the headline list')
    expect(bodyLines()).toBeGreaterThan(9)
    const writes = bridge.bodyWrites
    swipeDown()
    await settle()
    expect(bridge.bodyWrites).toBe(writes)
  })
})

describe('the words a swipe and a tap need (1.3.1)', () => {
  it('steps the row both ways and marks the chosen tab with ASCII only', async () => {
    const modes = await import('../src/modes')
    expect(modes.stepMode('assistant', 'next')).toBe('airport')
    expect(modes.stepMode('sound', 'next')).toBe('assistant')
    expect(modes.stepMode('assistant', 'prev')).toBe('sound')
    expect(modes.prevMode('photo')).toBe('trans')
    expect(modes.modeBarMarked('assistant', null)).toBe('[비서] 공항 뉴스 통역 사진 소리')
    expect(modes.modeBarMarked('assistant', 'photo')).toBe('[비서] 공항 뉴스 통역 >사진< 소리')
    expect(modes.modeBarMarked('news', 'photo')).toBe('비서 공항 [뉴스] 통역 >사진< 소리')
    // Nothing the lens font may lack: brackets, angles and the five words.
    for (const mode of modes.MODES) {
      const bar = modes.modeBarMarked('assistant', mode)
      expect(bar).toMatch(/^[\[\]<>비서공항사진통역뉴스소리 ]+$/)
      expect(bar.split('>')).toHaveLength(2)
    }
  })

  it('names what one tap runs in each tab, and the way out', async () => {
    const modes = await import('../src/modes')
    expect(modes.cursorHint('photo')).toBe('톡: 사진 대기 · 두 번 톡: 취소')
    expect(modes.cursorHint('airport')).toBe('톡: 공항 열기 · 두 번 톡: 취소')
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
