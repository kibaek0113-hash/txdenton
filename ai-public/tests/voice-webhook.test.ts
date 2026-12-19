// @vitest-environment happy-dom
// The Even app has no speech engine, so this app reads through MacroDroid: the
// answer goes out as the POST body, 정지 posts __STOP__, and a double tap on the
// temple (or the R1 ring) is 정지. This file runs its own copy of main.ts with a
// webhook already saved, which flow.test.ts (local voice off, no webhook) cannot.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import type { Glasses, GlassesInput } from '../src/glasses'
import { narrationFor } from '../src/ask'

const bridge = vi.hoisted(() => ({
  status: '',
  body: '',
  left: '',
  right: '',
  layout: '',
  texts: {} as Record<number, string>,
  bodyWrites: 0,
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

// The Even app's WebView blocks speechSynthesis entirely.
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

function tapDouble(): void {
  for (const cb of bridge.inputCbs) cb('doubleTap')
}

function tapOnce(): void {
  for (const cb of bridge.inputCbs) cb('tap')
}

beforeAll(async () => {
  ;(globalThis as unknown as { fetch: unknown }).fetch = async (
    input: unknown,
    init?: { method?: string; body?: unknown; headers?: Record<string, string> },
  ) => {
    posts.push({ url: String(input), method: init?.method, body: init?.body, headers: init?.headers })
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({}) } as unknown as Response
  }
  askQuestion.mockResolvedValue(ANSWER)
  localStorage.clear()
  localStorage.setItem(
    'even-ai-voice.settings.v1',
    JSON.stringify({ groqKey: 'gsk_test', ttsWebhookUrl: HOOK }),
  )
  document.body.innerHTML = bodyHtml
  await import('../src/main')
  await until(() => bridge.pages >= 1, "the glasses page")
})

describe('MacroDroid reading and the double-tap stop', () => {
  it('reads the answer through the webhook as the POST body', async () => {
    // The saved webhook is what makes the voice controls usable at all here.
    const box = document.querySelector('#set-tts') as HTMLInputElement
    const test = document.querySelector('#tts-test-btn') as HTMLButtonElement
    expect(box.disabled).toBe(false)
    expect(box.checked).toBe(true)
    expect(test.disabled).toBe(false)
    expect(document.querySelector('#tts-note')?.textContent).toContain('MacroDroid 웹훅')

    posts.length = 0
    ask('다낭 날씨 어때?')
    await until(() => posts.length >= 1, 'the answer webhook')
    const post = posts[0]
    expect(post.url).toBe(HOOK)
    expect(post.method).toBe('POST')
    expect(post.body).toBe(narrationFor(ANSWER))
    expect(post.url).not.toContain('text=')
    expect(post.headers?.['Content-Type']).toBe('text/plain;charset=UTF-8')
    // A line is being read by the phone, so 정지 is live.
    expect((document.querySelector('#stop-btn') as HTMLButtonElement).disabled).toBe(false)
  })

  it('cuts it with 정지', async () => {
    posts.length = 0
    document.querySelector<HTMLButtonElement>('#stop-btn')?.click()
    await until(() => posts.some((p) => p.body === '__STOP__'), 'the 정지 webhook')
    const stop = posts.find((p) => p.body === '__STOP__') as Post
    expect(stop.url).toBe(HOOK)
    expect(stop.method).toBe('POST')
  })

  it('cuts it with a double tap on the temple or ring', async () => {
    posts.length = 0
    ask('그럼 저녁엔 뭐 입어?')
    await until(() => posts.some((p) => typeof p.body === 'string' && p.body.includes('다낭')), 'the second answer')
    posts.length = 0
    tapDouble()
    await until(() => posts.some((p) => p.body === '__STOP__'), 'the double-tap stop')
    expect((posts.find((p) => p.body === '__STOP__') as Post).url).toBe(HOOK)
  })

  it('still turns the page with a single tap', async () => {
    const before = `${bridge.status}|${bridge.body}`
    tapOnce()
    await until(() => `${bridge.status}|${bridge.body}` !== before, 'a page turn or the next question')
  })
})
