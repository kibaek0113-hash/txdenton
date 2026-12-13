// @vitest-environment happy-dom
// Runs src/main.ts against the real index.html with the glasses, the camera and
// the two vision providers replaced by stubs. This is the only test that drives
// the whole phone screen end to end: a photo goes in, a lens page, a result card
// and a spoken narration come out.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { TTS_SAMPLE } from '../src/tts'
import type { GuideResult } from '../src/vision'

const html = readFileSync(join(process.cwd(), 'index.html'), 'utf8')
const bodyHtml = html
  .slice(html.indexOf('<body>') + 6, html.indexOf('</body>'))
  .replace(/<script[\s\S]*?<\/script>/g, '')

const gl = vi.hoisted(() => ({
  status: '',
  body: '',
  created: 0,
  /** How many times the body was written: a swipe must not repaint it. */
  bodyWrites: 0,
  inputs: [] as ((input: 'tap' | 'doubleTap' | 'scrollUp' | 'scrollDown' | 'foregroundExit' | 'foregroundEnter') => void)[],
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
        gl.bodyWrites += 1
        return true
      },
      setStatus: async (text: string) => {
        gl.status = text
      },
      setBody: async (text: string) => {
        gl.body = text
        gl.bodyWrites += 1
      },
      onInput: (cb: (input: 'tap' | 'doubleTap' | 'scrollUp' | 'scrollDown' | 'foregroundExit' | 'foregroundEnter') => void) => {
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
/** How many times the engine was cancelled (정지), counted for the double tap. */
let cancelled = 0

function flush(times = 6): Promise<void> {
  let p = Promise.resolve()
  for (let i = 0; i < times; i++) p = p.then(() => new Promise((r) => setTimeout(r, 0)))
  return p
}

function jsonRes(body: unknown): Response {
  return {
    ok: true,
    status: 200,
    headers: { get: () => 'application/json' },
    json: async () => body,
    blob: async () => new Blob([]),
  } as unknown as Response
}

function imageRes(): Response {
  const blob = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0x00])], { type: 'image/jpeg' })
  return {
    ok: true,
    status: 200,
    headers: { get: () => 'image/jpeg' },
    json: async () => ({}),
    blob: async () => blob,
  } as unknown as Response
}

/** Polls a condition with real timers (the app uses real ones too). */
async function waitFor(check: () => boolean, timeoutMs = 25_000): Promise<boolean> {
  const end = Date.now() + timeoutMs
  while (Date.now() < end) {
    if (check()) return true
    await new Promise((r) => setTimeout(r, 100))
  }
  return check()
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
    cancel: () => {
      cancelled += 1
    },
  }
  ;(globalThis as unknown as { SpeechSynthesisUtterance: unknown }).SpeechSynthesisUtterance =
    FakeUtterance
  gl.storage.set(
    'ai-lens-guide.settings.v1',
    JSON.stringify({
      groqKey: 'gsk_KEY',
      mode: 'art',
      ttsOn: true,
      // Shortest offered countdown, so the end-to-end clear test does not take
      // half a minute; the relay is configured so 📡 exists from the start.
      autoClearSec: 15,
      relayUrl: 'https://txdenton.vercel.app',
      relayToken: 'abcdef123456',
    }),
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
    // Same docent the phone is set to: the relay photo is not a special case.
    const saved = JSON.parse(gl.storage.get('ai-lens-guide.settings.v1') ?? '{}') as { mode?: string }
    expect(settings.mode).toBe(saved.mode)
  })

  it('puts the title, every fact and the explanation on the lens as one body (1.0.5)', async () => {
    // One piece, not one-screen pages: the container overflows, so Even G2 has
    // something to scroll on a temple swipe.
    expect(gl.body.split('\n')[0]).toBe('모나리자 · 레오나르도 다 빈치')
    expect(gl.body).toContain('· 1503~1519년 작품')
    expect(gl.body).toContain('· 세계에서 가장 유명한 초상화')
    expect(gl.body).toContain('공기 원근법')
    expect(gl.body.split('\n').length).toBeGreaterThan(9)
    expect(gl.body.length).toBeLessThanOrEqual(950)
    expect(gl.status).toContain('도슨트')
    expect(gl.status).toContain('쓸기: 스크롤')
    // There is no page left to turn, so no page indicator either.
    expect(gl.status).not.toMatch(/\d\/\d/)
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

  it('leaves the scrolling to the glasses on a swipe (1.0.5)', async () => {
    const body = gl.body
    const writes = gl.bodyWrites
    for (const cb of gl.inputs) cb('scrollDown')
    await flush()
    for (const cb of gl.inputs) cb('scrollUp')
    await flush()
    // The firmware scrolls the same body: nothing is repainted, so the scroll
    // position cannot jump back to the top.
    expect(gl.bodyWrites).toBe(writes)
    expect(gl.body).toBe(body)
  })

  it('keeps the explanation up on a temple tap instead of turning a page', async () => {
    const body = gl.body
    const writes = gl.bodyWrites
    for (const cb of gl.inputs) cb('tap')
    await flush()
    expect(gl.body).toBe(body)
    expect(gl.bodyWrites).toBe(writes)
    expect(document.querySelector<HTMLElement>('#result-card')?.hidden).toBe(false)
  })

  it('stops the narration on a double tap instead of reading it again (1.0.4)', async () => {
    const reads = spoken.length
    const cancels = cancelled
    // The wearer hears the narration in the earbuds and taps the temple twice.
    for (const cb of gl.inputs) cb('doubleTap')
    await flush()
    expect(spoken.length).toBe(reads)
    expect(cancelled).toBeGreaterThan(cancels)
    // The line is still on the card: 다시 듣기 on the phone brings it back, and
    // the replay button says so rather than claiming to be reading.
    expect(document.querySelector('#replay-btn')?.textContent).toContain('다시 듣기')
    expect(document.querySelector<HTMLButtonElement>('#replay-btn')?.disabled).toBe(false)

    // 정지 took the double tap only: a temple tap with the same explanation on
    // the lens keeps it up (there is no page to turn any more).
    const shown = gl.body
    for (const cb of gl.inputs) cb('tap')
    await flush()
    expect(gl.body).toBe(shown)
    expect(gl.status).not.toMatch(/\d\/\d/)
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

describe('잠금없이 사진 받기 (relay)', () => {
  it('shows the 📡 button because the relay is configured', () => {
    expect(document.querySelector<HTMLElement>('#relay-btn')?.hidden).toBe(false)
  })

  it('arms the room, waits for MacroDroid, and explains the photo that lands', async () => {
    const calls: string[] = []
    ;(globalThis as unknown as { fetch: unknown }).fetch = async (input: unknown) => {
      const url = String(input)
      calls.push(url)
      if (url.includes('action=arm')) return jsonRes({ ok: true, armed: 1, seconds: 120 })
      if (url.includes('action=poll')) {
        return jsonRes({ ok: true, armed: true, hasPhoto: true, remainingMs: 90_000 })
      }
      if (url.includes('action=photo')) return imageRes()
      return jsonRes({ ok: false })
    }
    const before = explain.mock.calls.length
    document.querySelector<HTMLButtonElement>('#relay-btn')?.click()
    expect(await waitFor(() => explain.mock.calls.length === before + 1, 8_000)).toBe(true)

    expect(calls[0]).toContain('action=arm')
    expect(calls.some((u) => u.includes('action=poll'))).toBe(true)
    expect(calls.some((u) => u.includes('action=photo'))).toBe(true)
    // The relay photo goes through the same shrink-and-explain path.
    const [dataUrl, settings] = explain.mock.calls[before] as [string, { mode: string }]
    expect(dataUrl).toBe('data:image/jpeg;base64,SHOT')
    // Same docent the phone is set to: the relay photo is not a special case.
    const saved = JSON.parse(gl.storage.get('ai-lens-guide.settings.v1') ?? '{}') as { mode?: string }
    expect(settings.mode).toBe(saved.mode)

    // Lens, phone card and history all received it.
    expect(gl.body).toContain('모나리자')
    expect(document.querySelectorAll('.hist-item')).toHaveLength(2)
    expect(document.querySelector('#capture-note')?.textContent).toContain('중계로 받은 사진')
    // The window is closed again: the button is back to its resting label.
    expect(document.querySelector<HTMLElement>('#relay-btn')?.dataset.on).toBe('false')
  }, 20_000)
})

describe('안경 화면 자동 비우기', () => {
  it('empties the lens after the saved time and keeps 지난 해설', async () => {
    const items = document.querySelectorAll('.hist-item').length
    expect(gl.body).toContain('모나리자')
    expect(await waitFor(() => gl.body === '무엇이든 찍어 보세요.\n안경에 해설이 뜹니다.')).toBe(true)
    // Only the glasses were cleared.
    expect(document.querySelectorAll('.hist-item')).toHaveLength(items)
    expect(document.querySelector<HTMLElement>('#result-card')?.hidden).toBe(false)
  }, 30_000)
})

describe('🧹 지금 안경 비우기', () => {
  it('clears the lens at once without touching the phone history', async () => {
    document.querySelector<HTMLButtonElement>('.hist-item')?.click()
    await flush()
    expect(gl.body).toContain('모나리자')
    const items = document.querySelectorAll('.hist-item').length
    document.querySelector<HTMLButtonElement>('#clear-lens-btn')?.click()
    await flush()
    expect(gl.body).toBe('무엇이든 찍어 보세요.\n안경에 해설이 뜹니다.')
    expect(document.querySelectorAll('.hist-item')).toHaveLength(items)
    expect(document.querySelector('#capture-note')?.textContent).toContain('지난 해설')
  })
})

describe('a relay photo that cannot be explained', () => {
  it('keeps the failure message instead of claiming success', async () => {
    explain.mockRejectedValueOnce(new Error('Groq가 이 사진을 읽지 못했습니다.'))
    document.querySelector<HTMLButtonElement>('#relay-btn')?.click()
    expect(
      await waitFor(() => (document.querySelector('#capture-status')?.textContent ?? '') === '실패', 8_000),
    ).toBe(true)
    const note = document.querySelector('#capture-note')?.textContent ?? ''
    expect(note).toContain('Groq가 이 사진을 읽지 못했습니다')
    expect(note).not.toContain('해설했습니다')
  }, 20_000)
})

// The 1.0.2 bug: leaving the screen (lock button, or a double press of the side
// button to open the Galaxy camera) disarmed the room, so MacroDroid's poll
// answered "0" exactly when the shot was taken and nothing was ever uploaded.
describe('📡 화면이 꺼지거나 카메라로 넘어가도 중계 대기는 살아 있다 (1.0.3)', () => {
  const relayCalls: { url: string; at: number }[] = []
  let photoWaiting = false

  function stubRelay(): void {
    ;(globalThis as unknown as { fetch: unknown }).fetch = async (input: unknown) => {
      const url = String(input)
      relayCalls.push({ url, at: Date.now() })
      if (url.includes('action=disarm')) return jsonRes({ ok: true, armed: 0 })
      if (url.includes('action=arm')) return jsonRes({ ok: true, armed: 1, seconds: 120 })
      if (url.includes('action=poll')) {
        return jsonRes({ ok: true, armed: true, hasPhoto: photoWaiting, remainingMs: 110_000 })
      }
      if (url.includes('action=photo')) return imageRes()
      return jsonRes({ ok: false })
    }
  }

  it('keeps the room armed when the app leaves and checks at once on return', async () => {
    photoWaiting = false
    relayCalls.length = 0
    stubRelay()
    const before = explain.mock.calls.length
    document.querySelector<HTMLButtonElement>('#relay-btn')?.click()
    expect(await waitFor(() => relayCalls.some((c) => c.url.includes('action=arm')), 4_000)).toBe(true)
    expect(
      await waitFor(() => document.querySelector<HTMLElement>('#relay-btn')?.dataset.on === 'true', 4_000),
    ).toBe(true)

    // The wearer locks the phone, or double-presses for the Galaxy camera.
    relayCalls.length = 0
    for (const cb of gl.inputs) cb('foregroundExit')
    await flush(4)
    expect(relayCalls.some((c) => c.url.includes('action=disarm'))).toBe(false)
    expect(document.querySelector<HTMLElement>('#relay-btn')?.dataset.on).toBe('true')

    // MacroDroid saw "1" and uploaded while the screen was off.
    photoWaiting = true
    const backAt = Date.now()
    for (const cb of gl.inputs) cb('foregroundEnter')
    expect(await waitFor(() => explain.mock.calls.length === before + 1, 1_000)).toBe(true)
    // ...and it was the return itself that asked, not the 1.5 s poll tick.
    const firstPoll = relayCalls.find((c) => c.url.includes('action=poll'))
    expect(firstPoll).toBeTruthy()
    expect(firstPoll!.at - backAt).toBeLessThan(500)
    expect(relayCalls.some((c) => c.url.includes('action=photo'))).toBe(true)
    expect(document.querySelector('#capture-note')?.textContent).toContain('중계로 받은 사진')
  }, 20_000)

  it('still closes the room when the wearer taps cancel', async () => {
    photoWaiting = false
    relayCalls.length = 0
    stubRelay()
    const btn = document.querySelector<HTMLButtonElement>('#relay-btn')
    btn?.click()
    expect(await waitFor(() => relayCalls.some((c) => c.url.includes('action=arm')), 4_000)).toBe(true)
    // The button becomes the cancel button only when the room is really open.
    expect(await waitFor(() => btn?.dataset.on === 'true', 4_000)).toBe(true)
    relayCalls.length = 0
    btn?.click()
    expect(await waitFor(() => relayCalls.some((c) => c.url.includes('action=disarm')), 4_000)).toBe(true)
    expect(btn?.dataset.on).toBe('false')
  }, 20_000)
})

// 1.0.4: the Even app's WebView has no speechSynthesis, so the narration goes to
// MacroDroid as a POST body, and 정지 posts __STOP__ to the same address. This
// runs last because it removes the speech engine for the rest of the file.
describe('🗣️ 음성 엔진이 없는 화면 + MacroDroid 웹훅 (1.0.4)', () => {
  const hook = 'https://trigger.macrodroid.com/abc/lens'

  interface Post {
    url: string
    method?: string
    body?: unknown
    headers?: Record<string, string>
  }
  const posts: Post[] = []

  function submitSettings(): void {
    document
      .querySelector<HTMLFormElement>('#settings-form')
      ?.dispatchEvent(new Event('submit', { cancelable: true }))
  }

  it('unlocks the voice controls on save, then reads and stops through POST bodies', async () => {
    // The Even Android WebView has no speech engine at all.
    delete (window as unknown as { speechSynthesis?: unknown }).speechSynthesis
    ;(globalThis as unknown as { fetch: unknown }).fetch = async (
      input: unknown,
      init?: { method?: string; body?: unknown; headers?: Record<string, string> },
    ) => {
      posts.push({ url: String(input), method: init?.method, body: init?.body, headers: init?.headers })
      return jsonRes({})
    }

    // A plain save shows what the screen can do on its own: nothing audible.
    submitSettings()
    await flush()
    const box = document.querySelector<HTMLInputElement>('#set-tts') as HTMLInputElement
    const test = document.querySelector<HTMLButtonElement>('#tts-test-btn') as HTMLButtonElement
    expect(box.disabled).toBe(true)
    expect(test.disabled).toBe(true)
    expect(document.querySelector('#tts-note')?.textContent).toContain('음성 읽기가 지원되지 않아')

    // Typing the webhook address and pressing 저장 unlocks the controls at once
    // (1.0.3 required closing and reopening the app).
    ;(document.querySelector('#set-tts-webhook') as HTMLInputElement).value = hook
    submitSettings()
    await flush()
    expect(box.disabled).toBe(false)
    expect(box.checked).toBe(true)
    expect(test.disabled).toBe(false)
    expect(document.querySelector('#tts-note')?.textContent).toContain('MacroDroid 웹훅')

    // 소리 테스트 hands the sample over as the request body, with no ?text=.
    posts.length = 0
    test.click()
    expect(await waitFor(() => posts.length >= 1, 5_000)).toBe(true)
    expect(posts[0].url).toBe(hook)
    expect(posts[0].method).toBe('POST')
    expect(posts[0].body).toBe(TTS_SAMPLE)
    expect(posts[0].url).not.toContain('text=')
    expect(posts[0].headers?.['Content-Type']).toBe('text/plain;charset=UTF-8')

    // A line is being read by the phone, so 정지 is live — in the Even WebView.
    const stop = document.querySelector<HTMLButtonElement>('#stop-btn') as HTMLButtonElement
    expect(await waitFor(() => stop.disabled === false, 5_000)).toBe(true)

    // 정지 cuts it by posting __STOP__ to the same address.
    stop.click()
    expect(await waitFor(() => posts.some((p) => p.body === '__STOP__'), 5_000)).toBe(true)
    const stopPost = posts.find((p) => p.body === '__STOP__') as Post
    expect(stopPost.url).toBe(hook)
    expect(stopPost.method).toBe('POST')

    // A photo's narration leaves as the clean body, ready for the macro's
    // “문자열 변수에 본문 저장”.
    posts.length = 0
    sendPhoto()
    expect(
      await waitFor(
        () => posts.some((p) => typeof p.body === 'string' && p.body.includes('모나리자')),
        15_000,
      ),
    ).toBe(true)
    const narration = posts.find((p) => typeof p.body === 'string' && p.body.includes('모나리자')) as Post
    expect(narration.url).toBe(hook)
    expect(narration.method).toBe('POST')
    expect(narration.body).toBe(RESULT.narration)
    expect(narration.url).not.toContain('text=')
    expect(document.querySelector('#capture-note')?.textContent).toContain('MacroDroid 웹훅')

    // A double tap on the temple (or the R1 ring) cuts the line too: the Even
    // WebView has no engine to cancel, so the same __STOP__ body goes out.
    posts.length = 0
    for (const cb of gl.inputs) cb('doubleTap')
    expect(await waitFor(() => posts.some((p) => p.body === '__STOP__'), 5_000)).toBe(true)
    const tappedStop = posts.find((p) => p.body === '__STOP__') as Post
    expect(tappedStop.url).toBe(hook)
    expect(tappedStop.method).toBe('POST')

    // ...and a single tap is not swallowed by the stop gesture: the explanation
    // stays on the lens, and the status is the answer's, not "정지".
    const shown = gl.body
    for (const cb of gl.inputs) cb('tap')
    await flush()
    expect(gl.body).toBe(shown)
    expect(gl.status).toContain('쓸기: 스크롤')
  }, 40_000)
})
