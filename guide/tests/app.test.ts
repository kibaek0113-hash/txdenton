// @vitest-environment happy-dom
// Runs src/main.ts against the real index.html with the glasses, the camera and
// the two vision providers replaced by stubs. This is the only test that drives
// the whole phone screen end to end: a photo goes in, a lens page, a result card
// and a spoken narration come out.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import type { GuideResult } from '../src/vision'

const html = readFileSync(join(process.cwd(), 'index.html'), 'utf8')
const bodyHtml = html
  .slice(html.indexOf('<body>') + 6, html.indexOf('</body>'))
  .replace(/<script[\s\S]*?<\/script>/g, '')

const gl = vi.hoisted(() => ({
  status: '',
  body: '',
  created: 0,
  inputs: [] as ((input: 'tap' | 'doubleTap' | 'foregroundExit' | 'foregroundEnter') => void)[],
  storage: new Map<string, string>(),
}))

const RESULT: GuideResult = {
  title: '모나리자 · 레오나르도 다 빈치',
  summary: [
    '1503~1519년 작품',
    '루브르 박물관 소장',
    '희미한 미소',
    '공기 원근법 배경',
    '이탈리아 르네상스',
    '포플러 나무 판에 유채',
    '77 × 53 센티미터',
    '프랑수아 1세가 사들임',
    '1911년에 도난당했다 찾음',
    '세계에서 가장 유명한 초상화',
  ],
  detail: '레오나르도 다 빈치가 그린 초상화입니다.\n\n배경의 공기 원근법이 유명합니다.',
  narration: '지금 보고 계신 것은 레오나르도 다 빈치의 모나리자입니다.',
  kind: 'artwork',
  provider: 'groq',
}

const explain = vi.hoisted(() => vi.fn())

vi.mock('../src/glasses', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/glasses')>()
  return {
    ...actual,
    connectGlasses: async () => ({
      isReal: true,
      getItem: async (key: string) => gl.storage.get(key) ?? '',
      setItem: async (key: string, value: string) => {
        gl.storage.set(key, value)
      },
      createPage: async (status: string, body: string) => {
        gl.created += 1
        gl.status = status
        gl.body = body
        return true
      },
      setStatus: async (text: string) => {
        gl.status = text
      },
      setBody: async (text: string) => {
        gl.body = text
      },
      onInput: (cb: (input: 'tap' | 'doubleTap' | 'foregroundExit' | 'foregroundEnter') => void) => {
        gl.inputs.push(cb)
      },
      exit: async () => {},
    }),
  }
})

vi.mock('../src/photo', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/photo')>()
  return {
    ...actual,
    photoToDataUrl: async () => 'data:image/jpeg;base64,SHOT',
    frameToDataUrl: () => 'data:image/jpeg;base64,FRAME',
  }
})

vi.mock('../src/vision', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/vision')>()
  return { ...actual, explainPhoto: explain }
})

class FakeUtterance {
  lang = ''
  rate = 1
  voice: unknown = null
  onend: (() => void) | null = null
  onerror: (() => void) | null = null
  constructor(readonly text: string) {}
}

const spoken: FakeUtterance[] = []

function flush(times = 6): Promise<void> {
  let p = Promise.resolve()
  for (let i = 0; i < times; i++) p = p.then(() => new Promise((r) => setTimeout(r, 0)))
  return p
}

function sendPhoto(): void {
  const input = document.querySelector<HTMLInputElement>('#photo-input') as HTMLInputElement
  Object.defineProperty(input, 'files', {
    configurable: true,
    value: [new File(['x'], 'museum.jpg', { type: 'image/jpeg' })],
  })
  input.dispatchEvent(new Event('change'))
}

beforeAll(async () => {
  ;(window as unknown as { speechSynthesis: unknown }).speechSynthesis = {
    getVoices: () => [{ name: 'Samsung Korean', lang: 'ko-KR' }],
    speak: (u: FakeUtterance) => {
      spoken.push(u)
      // A real engine ends the line; the queue would otherwise hold every later
      // narration as "waiting".
      setTimeout(() => u.onend?.(), 0)
    },
    cancel: () => {},
  }
  ;(globalThis as unknown as { SpeechSynthesisUtterance: unknown }).SpeechSynthesisUtterance =
    FakeUtterance
  gl.storage.set(
    'ai-lens-guide.settings.v1',
    JSON.stringify({ groqKey: 'gsk_KEY', mode: 'art', ttsOn: true }),
  )
  explain.mockResolvedValue(RESULT)
  document.body.innerHTML = bodyHtml
  await import('../src/main')
  await flush()
})

describe('start-up', () => {
  it('creates the glasses page and paints an invite on the lens', () => {
    expect(gl.created).toBe(1)
    expect(gl.status).toContain('AI 도슨트')
    expect(gl.body).toContain('찍어 보세요')
  })

  it('says what to do first on the phone', () => {
    expect(document.querySelector('#status')?.textContent).toContain('찍어 보세요')
    expect(document.querySelector('#mode-art')?.getAttribute('aria-selected')).toBe('true')
  })

  it('shows an empty history', () => {
    expect(document.querySelector('#history-list')?.textContent).toContain('아직 해설한 것이 없습니다')
  })
})

describe('a photo becomes an explanation', () => {
  it('sends the shot to the provider with the chosen mode', async () => {
    sendPhoto()
    await flush(12)
    expect(explain).toHaveBeenCalledTimes(1)
    const [dataUrl, settings] = explain.mock.calls[0] as [string, { mode: string }]
    expect(dataUrl).toBe('data:image/jpeg;base64,SHOT')
    expect(settings.mode).toBe('art')
  })

  it('puts the title and the facts on the lens, paged', async () => {
    expect(gl.body.split('\n')[0]).toBe('모나리자 · 레오나르도 다 빈치')
    expect(gl.body).toContain('· 1503~1519년 작품')
    // Ten facts plus a title cannot fit nine lines, so the status shows a page.
    expect(gl.status).toMatch(/1\/2/)
  })

  it('fills the phone card with the same explanation', () => {
    expect(document.querySelector<HTMLElement>('#result-card')?.hidden).toBe(false)
    expect(document.querySelector('#result-title')?.textContent).toBe('모나리자 · 레오나르도 다 빈치')
    expect(document.querySelectorAll('#result-summary li')).toHaveLength(10)
    expect(document.querySelector('#result-detail')?.textContent).toContain('공기 원근법')
    expect(document.querySelector<HTMLImageElement>('#shot-thumb')?.getAttribute('src')).toBe(
      'data:image/jpeg;base64,SHOT',
    )
  })

  it('lists the explanation in the history', () => {
    const items = document.querySelectorAll('.hist-item')
    expect(items).toHaveLength(1)
    expect(items[0].textContent).toContain('모나리자')
  })

  it('reads the narration in the earphones because auto-reading is on', () => {
    expect(spoken).toHaveLength(1)
    expect(spoken[0].text).toContain('모나리자')
  })

  it('turns the lens page on a temple tap', async () => {
    const before = gl.body
    for (const cb of gl.inputs) cb('tap')
    await flush()
    expect(gl.body).not.toBe(before)
    expect(gl.status).toMatch(/2\/2/)
  })

  it('reads the explanation again on a double tap', async () => {
    const count = spoken.length
    for (const cb of gl.inputs) cb('doubleTap')
    await flush()
    expect(spoken.length).toBe(count + 1)
  })
})

describe('when the live camera is not available', () => {
  it('explains why and points at the photo button', async () => {
    document.querySelector<HTMLButtonElement>('#live-btn')?.click()
    await flush()
    const note = document.querySelector('#capture-note')?.textContent ?? ''
    expect(note).toContain('라이브 카메라를 쓸 수 없습니다')
    expect(note).toContain('📷 사진 찍어 해설')
  })
})

describe('changing the mode', () => {
  it('saves the new mode and keeps the explanation on the lens', async () => {
    document.querySelector<HTMLButtonElement>('#mode-product')?.click()
    await flush()
    expect(document.querySelector('#mode-product')?.getAttribute('aria-selected')).toBe('true')
    // The lens keeps the explanation it has, now labelled with the new mode.
    expect(gl.status).toContain('상품')
    expect(gl.body).toContain('·')
    const saved = JSON.parse(gl.storage.get('ai-lens-guide.settings.v1') ?? '{}') as {
      mode?: string
    }
    expect(saved.mode).toBe('product')
  })
})
