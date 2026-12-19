// @vitest-environment happy-dom
// 1.4.1: the player and the camera are run by the wearer's own macro.
//
// This runs its own copy of main.ts with a webhook already saved, so it can watch
// what actually leaves the app: "음악 틀어줘" is one __MEDIA_* POST and no model
// call, opening the 📷 room is one __CAMERA__, and with the trigger removed the
// room still opens while nothing is posted.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Glasses, GlassesInput } from '../src/glasses'
import { narrationFor } from '../src/ask'
import { MEDIA_BODIES } from '../src/media'

const bridge = vi.hoisted(() => ({
  status: '',
  body: '',
  layout: '',
  texts: {} as Record<number, string>,
  pages: 0,
  inputCbs: [] as ((i: GlassesInput) => void)[],
}))

const ANSWER = {
  headline: '다낭은 지금 선선해요',
  lines: ['낮에는 27도예요', '저녁엔 22도예요'],
  detail: '얇은 긴팔을 챙기면 좋아요.',
  provider: 'groq' as const,
  model: 'openai/gpt-oss-120b',
}

/** An answer as a model likes to write one: headings, bold, links, emoji. */
const MARKDOWN_ANSWER = {
  headline: '## 다낭 날씨',
  lines: ['낮 27도'],
  detail: [
    '**오늘**은 맑고 [자세히 보기](https://example.com/danang?day=today)에서 확인할 수 있어요.',
    '',
    '- 낮: 27도 ☀',
    '- 밤: 22도 🌙',
    '',
    '> 우산은 필요 없지만 자외선이 강하니 모자와 선크림을 꼭 챙기시고, 해가 진 뒤에는 바닷바람이 차가워지니 얇은 겉옷을 하나 더 챙기면 좋아요. 미케비치를 걷는다면 저녁 일곱 시쯤이 가장 걷기 좋습니다.',
  ].join('\n'),
  provider: 'groq' as const,
  model: 'openai/gpt-oss-120b',
}

const askQuestion = vi.hoisted(() => vi.fn())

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
      bridge.pages++
      return true
    },
    async setText(id: number, _name: string, text: string) {
      bridge.texts = { ...bridge.texts, [id]: text }
      if (id === 1) bridge.status = text
      else if (id === 2) bridge.body = text
    },
    async startMic() {
      return { ok: true, via: 'bridge' }
    },
    async stopMic() {},
    onAudio() {},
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

vi.mock('../src/ask', async () => {
  const actual = await vi.importActual<typeof import('../src/ask')>('../src/ask')
  return { ...actual, askQuestion }
})

// The Even app's WebView blocks speechSynthesis entirely: everything is read by
// MacroDroid, which is what lets this file see the spoken text at all.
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

const html = readFileSync(join(process.cwd(), 'index.html'), 'utf8')
const bodyHtml = html
  .slice(html.indexOf('<body>') + 6, html.indexOf('</body>'))
  .replace(/<script[\s\S]*?<\/script>/g, '')

const HOOK = 'https://trigger.macrodroid.com/abc/voice'
/** The relay the 📷 room and the photo poll talk to. */
const RELAY = 'txdenton.vercel.app'

interface Post {
  url: string
  method?: string
  body?: unknown
  headers?: Record<string, string>
}
const posts: Post[] = []

async function until(check: () => boolean, label: string, ms = 5000): Promise<void> {
  const start = Date.now()
  while (!check()) {
    if (Date.now() - start > ms) throw new Error(`timed out waiting for ${label}`)
    await new Promise((r) => setTimeout(r, 20))
  }
}

function ask(text: string): void {
  const input = document.querySelector('#ask-input') as HTMLInputElement
  input.value = text
  document
    .querySelector('#ask-form')
    ?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
}

function signals(): string[] {
  return posts.filter((p) => p.url === HOOK && typeof p.body === 'string').map((p) => p.body as string)
}

function saveSettings(patch: { ttsWebhookUrl?: string }): void {
  const input = document.querySelector('#set-tts-webhook') as HTMLInputElement
  if (patch.ttsWebhookUrl !== undefined) input.value = patch.ttsWebhookUrl
  document
    .querySelector('#settings-form')
    ?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
}

beforeAll(async () => {
  ;(globalThis as unknown as { fetch: unknown }).fetch = async (
    input: unknown,
    init?: { method?: string; body?: unknown; headers?: Record<string, string> },
  ) => {
    const url = String(input)
    posts.push({ url, method: init?.method, body: init?.body, headers: init?.headers })
    // The relay arms, polls and answers with its own JSON; the trigger answers ok.
    const data = url.includes(RELAY)
      ? { ok: true, armed: true, hasPhoto: false, remainingMs: 120000 }
      : {}
    return {
      ok: true,
      status: 200,
      headers: { get: () => null },
      json: async () => data,
      blob: async () => new Blob([]),
    } as unknown as Response
  }
  askQuestion.mockResolvedValue(ANSWER)
  localStorage.clear()
  localStorage.setItem(
    'even-ai-voice.settings.v1',
    JSON.stringify({ groqKey: 'gsk_test', ttsWebhookUrl: HOOK, notifyOn: false }),
  )
  document.body.innerHTML = bodyHtml
  await import('../src/main')
  await until(() => bridge.pages >= 1, 'the glasses page')
})

describe('말로 하는 음악 제어', () => {
  it('sends __MEDIA_PLAY__ for “음악 틀어줘” instead of asking a model', async () => {
    posts.length = 0
    askQuestion.mockClear()
    ask('음악 틀어줘')
    await until(() => signals().includes(MEDIA_BODIES.play), 'the play signal')
    expect(askQuestion).not.toHaveBeenCalled()
    const post = posts.find((p) => p.body === MEDIA_BODIES.play) as Post
    expect(post.url).toBe(HOOK)
    expect(post.method).toBe('POST')
    expect(post.headers?.['Content-Type']).toBe('text/plain;charset=UTF-8')
    // Nothing is read aloud for a player command: the answer card is not touched.
    expect(document.querySelector('#answer-title')?.textContent ?? '').not.toContain('다낭')
  })

  it('says which signal went out, on the phone and on the lens', async () => {
    await until(() => bridge.status.includes('음악 재생'), 'the lens status')
    expect(bridge.body).toContain('음악을 재생했어요')
    expect(document.querySelector('#ask-note')?.textContent).toContain('음악 재생')
  })

  it('sends one body per command: pause, next, previous', async () => {
    for (const [said, body] of [
      ['일시정지', MEDIA_BODIES.pause],
      ['다음 곡', MEDIA_BODIES.next],
      ['이전 곡', MEDIA_BODIES.prev],
    ] as const) {
      posts.length = 0
      ask(said)
      await until(() => signals().includes(body), `the ${body} signal`)
      expect(posts.filter((p) => p.body === body)).toHaveLength(1)
    }
  })

  it('still asks the model an ordinary question', async () => {
    posts.length = 0
    askQuestion.mockClear()
    askQuestion.mockResolvedValueOnce(ANSWER)
    ask('다낭 날씨 어때')
    await until(() => askQuestion.mock.calls.length > 0, 'the model call')
    expect(signals().filter((b) => b.startsWith('__MEDIA_'))).toEqual([])
  })

  it('hands the ear a cleaned line, not the markdown', async () => {
    posts.length = 0
    askQuestion.mockResolvedValueOnce(MARKDOWN_ANSWER)
    ask('다낭 날씨 자세히')
    await until(() => posts.some((p) => p.url === HOOK && (p.body as string)?.includes('다낭')), 'the spoken answer')
    const spoken = posts.find((p) => p.url === HOOK && (p.body as string)?.includes('다낭'))?.body as string
    expect(spoken).not.toContain('#')
    expect(spoken).not.toContain('**')
    expect(spoken).not.toContain('http')
    expect(spoken).not.toContain('☀')
    expect(spoken).not.toContain('- 낮')
    // About two sentences, so a walk with the earphones is not a lecture.
    expect([...spoken].length).toBeLessThanOrEqual(180)
    // What the screen got is still the model's own answer, markdown and all:
    // only the read-aloud copy is cleaned (1.4.1).
    expect(document.querySelector('#answer-detail')?.textContent ?? '').toContain('**오늘**은')
    expect(narrationFor(MARKDOWN_ANSWER).length).toBeGreaterThan([...spoken].length)
  })
})

describe('📷 사진 대기와 카메라 신호', () => {
  it('posts __CAMERA__ once when the room opens', async () => {
    posts.length = 0
    document.querySelector<HTMLButtonElement>('#photo-wait-btn')?.click()
    await until(() => signals().includes('__CAMERA__'), 'the camera signal')
    const cameras = signals().filter((b) => b === '__CAMERA__')
    expect(cameras).toHaveLength(1)
    // The room was armed first: the macro's camera upload needs somewhere to land.
    const arm = posts.findIndex((p) => p.url.includes('action=arm'))
    const camera = posts.findIndex((p) => p.body === '__CAMERA__')
    expect(arm).toBeGreaterThanOrEqual(0)
    expect(arm).toBeLessThan(camera)
  })

  it('does not send a second one on the way out of the tab', async () => {
    posts.length = 0
    document.querySelector<HTMLButtonElement>('[data-mode="assistant"]')?.click()
    document.querySelector<HTMLButtonElement>('[data-mode="photo"]')?.click()
    await new Promise((r) => setTimeout(r, 100))
    expect(signals()).toEqual([])
  })
})

describe('웹훅이 없을 때', () => {  it('tells the wearer where to put the address instead of doing nothing', async () => {
    saveSettings({ ttsWebhookUrl: '' })
    await new Promise((r) => setTimeout(r, 50))
    posts.length = 0
    askQuestion.mockClear()
    ask('음악 틀어줘')
    await until(() => bridge.status.includes('음악 제어 꺼짐'), 'the guide on the lens')
    expect(signals()).toEqual([])
    expect(askQuestion).not.toHaveBeenCalled()
    expect(document.querySelector('#ask-note')?.textContent).toContain('MacroDroid')
  })

  it('opens the 📷 room as before and posts no camera signal', async () => {
    // Close whatever room the earlier tests left open, then open a new one.
    document.querySelector<HTMLButtonElement>('#photo-cancel-btn')?.click()
    await new Promise((r) => setTimeout(r, 50))
    posts.length = 0
    document.querySelector<HTMLButtonElement>('#photo-wait-btn')?.click()
    await until(() => posts.some((p) => p.url.includes('action=arm')), 'the armed room')
    expect(posts.some((p) => p.body === '__CAMERA__')).toBe(false)
    expect(bridge.body).toContain('카메라로 찍어 주세요')
  })
})

// The room watches the relay on a timer; close it so the teardown has no request
// of this file's left to abort.
afterAll(() => {
  document.querySelector<HTMLButtonElement>('#photo-cancel-btn')?.click()
})
