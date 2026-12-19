// @vitest-environment happy-dom
// 1.2.0 end to end: the four tabs, a photo asked for by voice and delivered
// through the relay, the news read from the relay, and the ear that records six
// seconds of the room. The fake bridge stands in for the glasses and the stub
// fetch for every service, so the real wiring is what is under test.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Glasses, GlassesInput } from '../src/glasses'

const bridge = vi.hoisted(() => ({
  status: '',
  body: '',
  /** Every body the lens was given, so a state that passed is still provable. */
  history: [] as string[],
  layout: '',
  texts: {} as Record<number, string>,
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

/** The sound route is faked: six real seconds of waiting belongs to the device. */
const heard = vi.hoisted(() => ({ calls: 0, question: '' }))
vi.mock('../src/hear', async () => {
  const actual = await vi.importActual<typeof import('../src/hear')>('../src/hear')
  return {
    ...actual,
    recognizeSound: async (_wav: Uint8Array, _settings: unknown, question = '') => {
      heard.calls++
      heard.question = question
      return {
        headline: '베트남어로 "얼마예요?"라고 해요',
        lines: ['지금 들리는 말은 베트남어예요', '바오 뉴에우 띠엔은 얼마냐는 뜻이에요'],
        detail: '옆 테이블에서 가격을 물어보는 소리예요. 시장에서 그대로 써도 돼요.',
        provider: 'gemini' as const,
        model: 'gemini-2.5-flash',
      }
    },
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
const PHOTO_ANSWER = `[요약] 분짜 한 그릇 6만 동이에요
[핵심]
Bún chả는 숯불 돼지고기와 국수예요
한 그릇에 6만 동이에요
[본문] 메뉴판 맨 위에 있는 분짜가 이 집 대표예요.`

const NEWS_ITEMS = [
  { title: '삼성전자 실적 신고가', source: '연합뉴스', link: 'https://n/1', related: ['반도체 수출 증가'] },
  { title: '환율 1,320원대', source: '한국경제', link: 'https://n/2' },
  { title: '다낭 관광객 증가', source: 'VnExpress', link: 'https://n/3' },
]

/** Each category answers with its own first headline, so a tab move is provable. */
const NEWS_BY_CAT: Record<string, { title: string; source: string; link: string }[]> = {
  top: NEWS_ITEMS,
  economy: [
    { title: '코스피 2,700 돌파', source: '한국경제', link: 'https://n/e1' },
    { title: '환율 1,320원대', source: '연합뉴스', link: 'https://n/e2' },
    { title: '삼성전자 배당 확대', source: '머니투데이', link: 'https://n/e3' },
  ],
  tech: [
    { title: 'AI 반도체 신제품 공개', source: '전자신문', link: 'https://n/t1' },
    { title: '스마트폰 신모델 공개', source: 'ZDNet', link: 'https://n/t2' },
    { title: '오픈AI 새 모델 발표', source: 'IT조선', link: 'https://n/t3' },
  ],
  society: [
    { title: '수도권 폭설 예보', source: 'KBS', link: 'https://n/s1' },
    { title: '전국 버스 파업 예고', source: '오마이뉴스', link: 'https://n/s2' },
    { title: '초등 돌봄 확대', source: '한겨레', link: 'https://n/s3' },
  ],
}

function body(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), { status, headers: { 'Content-Type': 'application/json' } })
}

const calls: string[] = []
/** The relay room: MacroDroid shoots the moment it is armed, and no earlier. */
const room = { armed: false, hasPhoto: false }

async function fakeFetch(input: string | URL | Request): Promise<Response> {
  const url = String(input)
  calls.push(url)
  if (url.includes('action=arm')) {
    room.armed = true
    room.hasPhoto = true
    return body({ ok: true, armed: 1 })
  }
  if (url.includes('action=disarm')) {
    room.armed = false
    return body({ ok: true, armed: 0 })
  }
  if (url.includes('action=poll')) {
    // The photo is in the room as soon as it was armed: MacroDroid shot it the
    // moment the room opened. An app that is merely starting up finds it empty
    // (1.2.4 looks at the room on startup, and must find nothing here).
    return body({ ok: true, armed: room.armed, hasPhoto: room.armed && room.hasPhoto, remainingMs: 110000 })
  }
  if (url.includes('action=photo')) {
    room.hasPhoto = false
    return body({ ok: true, hasPhoto: true, dataUrl: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==' })
  }
  if (url.includes('action=news')) {
    const cat = new URL(url).searchParams.get('cat') ?? 'top'
    return body({ ok: true, items: NEWS_BY_CAT[cat] ?? NEWS_ITEMS })
  }
  if (url.includes('action=quote')) {
    return body({ ok: true, quotes: [], fx: { usdKrw: 1325, vnd100Krw: 5.09 }, updatedAt: new Date().toISOString() })
  }
  if (url.includes('generativelanguage')) {
    return body({ candidates: [{ content: { parts: [{ text: PHOTO_ANSWER }] } }] })
  }
  if (url.includes('api.groq.com')) {
    return body({ choices: [{ message: { content: PHOTO_ANSWER } }] })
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

const answerVisible = () => !(document.querySelector('#answer-card') as HTMLElement).hidden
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
  bridge.audioCbs = []
  bridge.inputCbs = []
  calls.length = 0
  room.armed = false
  room.hasPhoto = false
  localStorage.clear()
  localStorage.setItem(
    'even-ai-voice.settings.v1',
    JSON.stringify({
      groqKey: 'gsk_test',
      geminiKey: 'AIza_test',
      dashMode: 'off',
      notifyToken: TOKEN,
      ...settings,
    }),
  )
  await import('../src/main')
  await until(() => bridge.pages === 1, 'the first page')
}

describe('one app, four tabs', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(fakeFetch))
  })

  it('opens on 비서 and switches tabs by a press on the phone', async () => {
    await boot()
    expect(document.querySelector('#panel-assistant')?.hasAttribute('hidden')).toBe(false)
    expect(document.querySelector('#panel-photo')?.hasAttribute('hidden')).toBe(true)

    document.querySelector<HTMLButtonElement>('#mode-tabs .tab[data-mode="photo"]')?.click()
    await until(
      () => document.querySelector('#panel-photo')?.hasAttribute('hidden') === false,
      'the photo panel',
    )
    expect(document.querySelector('#mode-tabs .tab[data-mode="photo"]')?.getAttribute('aria-selected')).toBe('true')
    expect(document.querySelector('#mode-hint')?.textContent).toContain('해설')
    // The idle lens belongs to the tab, so it invites a photo.
    expect(bridge.body).toContain('무엇이든 찍어 보세요')
    // And the tab is remembered for the next time the app is opened.
    expect(JSON.parse(localStorage.getItem('even-ai-voice.settings.v1') ?? '{}').mode).toBe('photo')
  })

  it('answers "이거 뭐야" with the camera: opens the room, takes the photo, explains it', async () => {
    await boot()
    const input = document.querySelector('#ask-input') as HTMLInputElement
    input.value = '이거 뭐야'
    document.querySelector('#ask-form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))

    await until(() => calls.some((u) => u.includes('action=arm')), 'the relay room to open')
    const arm = calls.find((u) => u.includes('action=arm')) ?? ''
    expect(arm).toContain(`token=${TOKEN}`)
    expect(arm).toContain('seconds=120')
    // The lens asked for the photo, and repeated the question it was waiting
    // for (the room may answer before the assertion runs).
    const waited = bridge.history.find((b) => b.includes('카메라로 찍어 주세요')) ?? ''
    expect(waited).toContain('이거 뭐야')

    await until(() => answerVisible(), 'the photo answer')
    expect(calls.some((u) => u.includes('action=photo'))).toBe(true)
    expect(calls.some((u) => u.includes('action=disarm'))).toBe(true)
    expect(document.querySelector('#answer-title')?.textContent).toContain('분짜')
    // The lens font has no Vietnamese diacritics, so the body keeps the Korean
    // reading (and the phone card keeps the original name intact).
    expect(bridge.body).toContain('숯불 돼지고기')
    expect(document.querySelector('#answer-lines li')?.textContent).toContain('Bún chả')
    // The question and the answer are one turn in the conversation.
    expect(document.querySelectorAll('#log .turn')).toHaveLength(2)
    expect(document.querySelector('#photo-preview')?.getAttribute('src')).toMatch(/^data:image\/jpeg/)
    expect(calls.some((u) => u.includes('generativelanguage'))).toBe(true)
  })

  it('cycles tabs with one temple tap when the wearer chose that gesture', async () => {
    await boot({ tap: 'modes' })
    // 비서 → 공항, without touching the phone.
    tap()
    await until(() => document.querySelector('#mode-tabs .tab[data-mode="airport"]')?.getAttribute('aria-selected') === 'true', 'the airport tab')
    // The lens status names the tab that is open.
    expect(bridge.status).toContain('공항')
    // A second tap keeps cycling: 공항 → 뉴스.
    tap()
    await until(() => document.querySelector('#mode-tabs .tab[data-mode="news"]')?.getAttribute('aria-selected') === 'true', 'the news tab')
    expect(bridge.status).toContain('뉴스')
    tap()
    await until(() => document.querySelector('#mode-tabs .tab[data-mode="trans"]')?.getAttribute('aria-selected') === 'true', 'the trans tab')
    expect(bridge.status).toContain('통역')
  })

  it('opens the camera room with one tap when that is what the tap means', async () => {
    await boot({ tap: 'photo' })
    tap()
    await until(() => calls.some((u) => u.includes('action=arm')), 'the room')
    expect(bridge.history.some((b) => b.includes('카메라로 찍어 주세요'))).toBe(true)
  })

  it('listens to the room on a double tap, and answers what it heard', async () => {
    await boot({ doubleTap: 'sound' })
    doubleTap()
    await until(() => bridge.body.includes('주변 소리를 듣고 있어요'), 'the six-second listen')
    expect(document.querySelector('#sound-btn')?.getAttribute('data-state')).toBe('listening')

    // Four seconds of the room arrive, then the wearer taps to stop early.
    for (let i = 0; i < 4; i++) {
      bridge.audioCbs.forEach((cb) => cb(new Uint8Array(new Int16Array(16000).fill(1200).buffer)))
    }
    tap()

    await until(() => answerVisible(), 'the sound answer')
    expect(heard.calls).toBe(1)
    expect(document.querySelector('#answer-title')?.textContent).toContain('베트남어')
    expect(document.querySelector('#sound-result')?.textContent).toContain('베트남어')
    expect(document.querySelector('#sound-btn')?.getAttribute('data-state')).toBe('idle')
    expect(bridge.body).toContain('베트남어')
  })

  it('shows all four tabs on the glasses in every tab, the open one bracketed', async () => {
    // 1.2.1: "근데 4개를 화면에 보여야지" — the tabs live on the lens, not only on
    // the phone. A tab the wearer cannot see is a tab they forget is there.
    await boot()
    const tags: [string, string][] = [
      ['assistant', '비서'],
      ['photo', '사진'],
      ['trans', '통역'],
      ['news', '뉴스'],
      ['sound', '소리'],
    ]
    for (const [mode, tag] of tags) {
      tab(mode)?.click()
      await until(() => bridge.status.includes(`[${tag}]`), `the ${mode} bar`)
      for (const word of ['비서', '사진', '통역', '뉴스', '소리']) expect(bridge.status).toContain(word)
      // Exactly one bracket pair: the open tab, wherever it sits in the row.
      expect(bridge.status.split('[')).toHaveLength(2)
    }
  })

  it('steps into a tab on one tap and back out to 비서 on two', async () => {
    await boot({ tap: 'modes' })
    // First tap: 공항 (the public build's keyless flagship sits right after 비서).
    tap()
    await until(() => bridge.status.includes('[공항]'), 'the airport tab')
    expect(bridge.status).toContain('비서 [공항] 뉴스 통역 사진 소리')
    // The lens says how to run the tab and, just as important, how to leave it.
    expect(bridge.body).toContain('2톡: 메뉴')

    // From 📷 (opened on the phone) two taps step back out to 비서.
    tab('photo')?.click()
    await until(() => bridge.body.includes('무엇이든 찍어 보세요'), 'the camera invitation')
    doubleTap()
    await until(() => selected('assistant'), 'home on the phone')
    expect(bridge.status.startsWith('[비서] 공항 뉴스 통역 사진 소리')).toBe(true)
    expect(bridge.body).toContain('1. AI 비서')
    // And not stuck: a tap starts asking again from home.
    expect(bridge.layout).toBe('menu')
  })

  it('puts a showing answer away before it leaves the tab', async () => {
    await boot()
    askTyped('다낭 날씨 어때?')
    await until(() => answerVisible(), 'the answer')
    // A press on the phone moves the tab but leaves the answer being read.
    tab('photo')?.click()
    await settle()
    expect(bridge.body).toContain('첫째 줄')

    // First two taps: the answer goes away, and the tab's own screen returns.
    doubleTap()
    await until(() => bridge.body.includes('무엇이든 찍어 보세요'), 'the camera invitation')
    // Second two taps: out, back to 비서.
    doubleTap()
    await until(() => selected('assistant'), 'home')
    expect(bridge.status.startsWith('[비서] 공항 뉴스 통역 사진 소리')).toBe(true)
  })

  it('opens a tab by voice from another tab, and comes home the same way', async () => {
    await boot({ mode: 'photo' })
    await until(() => bridge.body.includes('무엇이든 찍어 보세요'), 'the camera invitation')

    askTyped('뉴스')
    await until(() => bridge.status.includes('[뉴스]'), 'the news tab')
    expect(selected('news')).toBe(true)
    // The tab runs at once: the headlines are on the lens, not just the label.
    await until(() => bridge.body.includes('1. 삼성전자'), 'the headlines')

    askTyped('비서로 돌아가')
    await until(() => selected('assistant'), 'home by voice')
    expect(bridge.status.startsWith('[비서] 공항 뉴스 통역 사진 소리')).toBe(true)
  })

  it('leaves an answer behind when the wearer names a tab out loud', async () => {
    await boot()
    askTyped('다낭 날씨 어때?')
    await until(() => answerVisible(), 'the answer')
    expect(bridge.status).toContain('답변')

    askTyped('사진')
    await until(() => bridge.body.includes('무엇이든 찍어 보세요'), 'the camera invitation at once')
    expect(bridge.status).toBe('비서 공항 뉴스 통역 [사진] 소리')
    // The answer itself is untouched on the phone.
    expect(answerVisible()).toBe(true)
  })

  it('reads the news from the relay, and puts it on the lens', async () => {
    // The dashboard is on for this one: the 2.5-minute price refresh (and the
    // refresh a returning screen asks for) must not paint over the headlines.
    await boot({ mode: 'news', dashMode: 'cols2' })
    await until(() => calls.some((u) => u.includes('action=news')), 'the news request')
    await until(() => (document.querySelector('#news-note')?.textContent ?? '').includes('3개'), 'the news note')
    expect(document.querySelectorAll('#news-list .news-row')).toHaveLength(3)
    expect(document.querySelector('#news-list a')?.getAttribute('href')).toBe('https://n/1')
    // The lens holds the numbered headlines, not an answer card.
    expect(bridge.body).toContain('1. 삼성전자')
    expect(bridge.status).toContain('주요 속보')
    expect(answerVisible()).toBe(false)

    // A returning screen refreshes prices and notifications, but it must not
    // paint the stock dashboard over the headlines (the dashboard is the 🎙️ tab's).
    bridge.inputCbs.forEach((cb) => cb('foregroundEnter'))
    await new Promise((r) => setTimeout(r, 120))
    // The refresh really ran (the prices were asked for) and the lens kept the news.
    expect(calls.some((u) => u.includes('action=quote'))).toBe(true)
    expect(bridge.body).toContain('1. 삼성전자')

    // 🔊 reads the list: the card, the lens and the earphones all get it.
    document.querySelector<HTMLButtonElement>('#news-read-btn')?.click()
    await until(() => answerVisible(), 'the news answer')
    expect(document.querySelector('#answer-title')?.textContent).toBe('주요 속보 3개')
    expect(document.querySelectorAll('#answer-lines li')).toHaveLength(3)
  })

  it('switches to 뉴스 when asked by voice, in the category asked for', async () => {
    await boot()
    const input = document.querySelector('#ask-input') as HTMLInputElement
    input.value = '경제 뉴스 읽어 줘'
    document.querySelector('#ask-form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))

    await until(() => calls.some((u) => u.includes('action=news')), 'the news request')
    expect(calls.find((u) => u.includes('action=news'))).toContain('cat=economy')
    await until(() => answerVisible(), 'the spoken briefing')
    expect(document.querySelector('#panel-news')?.hasAttribute('hidden')).toBe(false)
    expect(document.querySelector('#mode-tabs .tab[data-mode="news"]')?.getAttribute('aria-selected')).toBe('true')
  })

  it('does not stay a text question when the answer needs a sound or a photo', async () => {
    await boot()
    const { askQuestion } = await import('../src/ask')
    const ask = vi.mocked(askQuestion)
    ask.mockClear()

    const input = document.querySelector('#ask-input') as HTMLInputElement
    input.value = '지금 나오는 노래 뭐야'
    document.querySelector('#ask-form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await until(() => bridge.body.includes('주변 소리를 듣고 있어요'), 'the listen')
    expect(ask).not.toHaveBeenCalled()
    for (let i = 0; i < 4; i++) {
      bridge.audioCbs.forEach((cb) => cb(new Uint8Array(new Int16Array(16000).fill(1200).buffer)))
    }
    tap()
    await until(() => answerVisible(), 'the sound answer')

    const input2 = document.querySelector('#ask-input') as HTMLInputElement
    input2.value = '사진 모드'
    document.querySelector('#ask-form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await until(() => document.querySelector('#mode-tabs .tab[data-mode="photo"]')?.getAttribute('aria-selected') === 'true', 'the photo tab')
    expect(ask).not.toHaveBeenCalled()
  })

  // 1.2.2: "뉴스도 탭을 넣어야지 핸드폰에 탭을 넣으면 아무소용없고" — the four news
  // categories are on the glasses, and a temple tap moves them there.
  it('moves 주요 → 경제 → IT → 사회 on the glasses with one tap each', async () => {
    await boot({ mode: 'news' })
    await until(() => bridge.body.includes('1. 삼성전자'), 'the first headlines')
    expect(bridge.body.split('\n')[0]).toBe('[주요]  경제  IT  사회')
    expect(bridge.body).toContain('톡: 다음 뉴스 탭')
    expect(document.querySelector('#news-cats button[aria-pressed="true"]')?.textContent).toContain('주요')

    const steps: [string, string, string][] = [
      ['[경제]  IT  사회', '코스피', 'economy'],
      ['경제  [IT]  사회', 'AI 반도체', 'tech'],
      ['경제  IT  [사회]', '수도권 폭설', 'society'],
      ['[주요]  경제  IT  사회', '삼성전자', 'top'],
    ]
    for (const [bar, headline, cat] of steps) {
      tap()
      // The bracket moves before the headlines, so a tap never looks lost.
      await until(() => bridge.body.includes(headline), `the ${cat} headlines`)
      expect(bridge.body.split('\n')[0]).toContain(bar)
      expect(calls.filter((u) => u.includes('action=news')).slice(-1)[0]).toContain(`cat=${cat}`)
      expect(document.querySelector('#news-cats button[aria-pressed="true"]')?.textContent).toContain(
        cat === 'top' ? '주요' : cat === 'economy' ? '경제' : cat === 'tech' ? 'IT' : '사회',
      )
    }
    // The phone list, the lens and the remembered category agree at the end.
    expect(JSON.parse(localStorage.getItem('even-ai-voice.settings.v1') ?? '{}').newsCat).toBe('top')
  })

  it('switches the news category and reads the list from a word in the news tab', async () => {
    await boot({ mode: 'news' })
    await until(() => bridge.body.includes('1. 삼성전자'), 'the first headlines')
    const { askQuestion } = await import('../src/ask')
    const ask = vi.mocked(askQuestion)
    ask.mockClear()

    // A bare category name is the tab's own command, not a question.
    askTyped('경제')
    await until(() => bridge.body.includes('코스피'), 'the economy headlines')
    expect(bridge.body.split('\n')[0]).toContain('[경제]')
    expect(answerVisible()).toBe(false)
    expect(ask).not.toHaveBeenCalled()

    // "경제 뉴스" does the same, and the tab stays on the glasses.
    askTyped('사회 뉴스')
    await until(() => bridge.body.includes('수도권 폭설'), 'the society headlines')
    expect(bridge.body.split('\n')[0]).toContain('[사회]')
    expect(answerVisible()).toBe(false)

    // "읽어 줘" reads the category that is up, through the earphones.
    askTyped('읽어줘')
    await until(() => answerVisible(), 'the spoken briefing')
    expect(document.querySelector('#answer-title')?.textContent).toBe('사회 3개')
    expect(ask).not.toHaveBeenCalled()
  })

  it('comes back out to 비서 from the news tab on two taps', async () => {
    await boot({ mode: 'news' })
    await until(() => bridge.body.includes('1. 삼성전자'), 'the first headlines')
    doubleTap()
    await until(() => selected('assistant'), 'home')
    expect(bridge.status.startsWith('[비서] 공항 뉴스 통역 사진 소리')).toBe(true)
    expect(bridge.body).toContain('1. AI 비서')
  })

  it('names 사진 대기 in the news hint when that is what the tap means', async () => {
    await boot({ mode: 'news', tap: 'photo' })
    await until(() => bridge.body.includes('1. 삼성전자'), 'the first headlines')
    // The hint follows the wearer's own gesture, not the tab's default (1.2.2).
    expect(bridge.body).toContain('톡: 사진 대기 · 두 번 톡: 나가기')
  })
})
