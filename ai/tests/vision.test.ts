// 📷 Turning one photo — and the question that came with it — into the same
// three blocks every other answer uses. Gemini reads signs and menus first;
// Groq keeps the answer when Gemini is rate-limited or blocked in Vietnam.

import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '../src/settings'
import {
  NO_PHOTO_KEY,
  buildGeminiVisionRequest,
  buildGroqVisionRequest,
  dataUrlParts,
  explainPhoto,
  photoPrompt,
  pickVisionModel,
  visionOrder,
  visionThinkingAttempts,
  visionThinkingConfig,
} from '../src/vision'

const DATA_URL = 'data:image/jpeg;base64,/9j/4AAQSkZJRg=='

const GOOD = `[요약] 분짜 한 그릇 6만 동이에요
[핵심]
Bún chả는 숯불 돼지고기와 국수예요
한 그릇에 6만 동, 2인분은 10만 동이에요
[본문] 메뉴판 맨 위에 있는 분짜가 이 집 대표예요. 둘이 먹으려면 2인분을 시키면 넉넉해요.`

function geminiOk(text = GOOD): Response {
  return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
}

function groqOk(text = GOOD): Response {
  return new Response(JSON.stringify({ choices: [{ message: { content: text } }] }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
}

function err(message: string, status: number): Response {
  return new Response(JSON.stringify({ error: { message } }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

const bothKeys = { ...DEFAULT_SETTINGS, groqKey: 'gsk', geminiKey: 'AIza' }

describe('the photo prompt', () => {
  it('asks for exactly what the wearer wanted to know', () => {
    const p = photoPrompt('이 메뉴판 봐줘')
    expect(p).toContain('이 메뉴판 봐줘')
    expect(p).toContain('[요약]')
    expect(p).toContain('[핵심]')
    expect(p).toContain('[본문]')
  })

  it('says so when no question came with the photo', () => {
    expect(photoPrompt('')).toContain('did not say what to look at')
  })
})

describe('the vision requests', () => {
  it('sends the photo inline to Gemini, with its own mime type', () => {
    const body = buildGeminiVisionRequest(DATA_URL, 'prompt') as {
      contents: { parts: ({ inlineData?: { mimeType: string; data: string } } | { text?: string })[] }[]
    }
    const parts = body.contents[0].parts
    const inline = parts.find((p) => 'inlineData' in p) as { inlineData: { mimeType: string; data: string } }
    expect(inline.inlineData.mimeType).toBe('image/jpeg')
    expect(inline.inlineData.data).toBe('/9j/4AAQSkZJRg==')
  })

  it('turns thinking off for gemini-2.5-flash so the photo is answered at once (1.4.7)', () => {
    // 1.4.8: that name now routes to gemini-3.5-flash-lite, whose near-off level
    // is `minimal`; `thinkingBudget` there was a 400 on every photo.
    expect(visionThinkingConfig('gemini-2.5-flash')).toEqual({ thinkingLevel: 'minimal' })
    const body = buildGeminiVisionRequest(DATA_URL, 'prompt', 'gemini-2.5-flash') as {
      generationConfig: { thinkingConfig?: Record<string, unknown> }
    }
    expect(body.generationConfig.thinkingConfig).toEqual({ thinkingLevel: 'minimal' })
    // The default request is the 2.5 Flash one and carries the same setting.
    const plain = buildGeminiVisionRequest(DATA_URL, 'prompt') as {
      generationConfig: { thinkingConfig?: Record<string, unknown> }
    }
    expect(plain.generationConfig.thinkingConfig).toEqual({ thinkingLevel: 'minimal' })
    // 2.5 Flash-Lite is not retired, so its own knob stays.
    expect(visionThinkingConfig('gemini-2.5-flash-lite')).toEqual({ thinkingBudget: 0 })
    // 2.5 Pro cannot turn thinking off: it is left to its own default.
    expect(visionThinkingConfig('gemini-2.5-pro')).toEqual({})
  })

  it('uses thinkingLevel for gemini-flash-latest, which now resolves to a Gemini 3 Flash (1.4.7)', () => {
    expect(visionThinkingConfig('gemini-flash-latest')).toEqual({ thinkingLevel: 'low' })
    expect(visionThinkingConfig('gemini-3.8-flash')).toEqual({ thinkingLevel: 'low' })
    const body = buildGeminiVisionRequest(DATA_URL, 'prompt', 'gemini-flash-latest') as {
      generationConfig: { thinkingConfig?: Record<string, unknown> }
    }
    expect(body.generationConfig.thinkingConfig).toEqual({ thinkingLevel: 'low' })
    // The fallbacks try the other family's setting, then ask with none at all.
    expect(visionThinkingAttempts('gemini-flash-latest')).toEqual([
      { thinkingLevel: 'low' },
      { thinkingBudget: 0 },
      null,
    ])
    expect(visionThinkingAttempts('gemini-2.5-flash')).toEqual([
      { thinkingLevel: 'minimal' },
      { thinkingBudget: 0 },
      null,
    ])
    expect(visionThinkingAttempts('gemini-2.0-flash')).toEqual([null])
  })

  it('asks again without a thinking config when the model refuses it with a 400 (1.4.7)', async () => {
    const bodies: Record<string, unknown>[] = []
    const r = await explainPhoto(DATA_URL, '이거 뭐야', bothKeys, async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        generationConfig?: { thinkingConfig?: unknown }
      }
      bodies.push(body as Record<string, unknown>)
      if (body.generationConfig?.thinkingConfig) {
        return err('The model does not support setting thinking_budget to 0.', 400)
      }
      return geminiOk()
    })
    expect(r.provider).toBe('gemini')
    expect(r.headline).toContain('분짜')
    // Tried the model's own config, then the other family's, then none — and
    // the photo was still explained instead of failing on the thinking setting.
    expect(bodies.length).toBeGreaterThanOrEqual(2)
    expect((bodies[0].generationConfig as { thinkingConfig?: unknown }).thinkingConfig).toBeDefined()
    expect((bodies[bodies.length - 1].generationConfig as { thinkingConfig?: unknown }).thinkingConfig).toBeUndefined()
  })

  it('sends the same photo as an image_url to Groq', () => {
    const body = buildGroqVisionRequest(DATA_URL, 'prompt', 'qwen/qwen3.8-27b') as {
      model: string
      messages: { content: ({ type: string; image_url?: { url: string } } | { type: string; text?: string })[] }[]
    }
    expect(body.model).toBe('qwen/qwen3.8-27b')
    const image = body.messages[0].content.find((c) => 'image_url' in c) as { image_url: { url: string } }
    expect(image.image_url.url).toBe(DATA_URL)
  })

  it('refuses a value that is not a photo', () => {
    expect(() => dataUrlParts('https://example.com/a.jpg')).toThrow()
  })

  it('picks a vision model out of an account’s list, never a speech one', () => {
    expect(pickVisionModel(['whisper-large-v3', 'qwen/qwen3.8-27b', 'openai/gpt-oss-120b'])).toBe('qwen/qwen3.8-27b')
    expect(pickVisionModel(['whisper-large-v3', 'openai/gpt-oss-120b'])).toBeNull()
  })

  it('reads the wearer’s engine choice, Gemini first on auto', () => {
    expect(visionOrder({ ...DEFAULT_SETTINGS, llm: 'auto' })).toEqual(['gemini', 'groq'])
    expect(visionOrder({ ...DEFAULT_SETTINGS, llm: 'gemini' })).toEqual(['gemini'])
    expect(visionOrder({ ...DEFAULT_SETTINGS, llm: 'groq' })).toEqual(['groq'])
  })
})

describe('explaining a photo', () => {
  it('answers with the three blocks, from Gemini first', async () => {
    const calls: string[] = []
    const r = await explainPhoto(DATA_URL, '이 메뉴판 봐줘', bothKeys, async (url) => {
      calls.push(String(url))
      return geminiOk()
    })
    expect(calls[0]).toContain('generativelanguage')
    expect(r.provider).toBe('gemini')
    expect(r.headline).toContain('분짜')
    expect(r.lines.length).toBeGreaterThanOrEqual(2)
    expect(r.detail).toContain('2인분')
  })

  it('falls back to Groq when Gemini is out of quota', async () => {
    const calls: string[] = []
    const r = await explainPhoto(DATA_URL, '이거 뭐야', bothKeys, async (url) => {
      calls.push(String(url))
      return String(url).includes('generativelanguage') ? err('Quota exceeded', 429) : groqOk()
    })
    expect(r.provider).toBe('groq')
    expect(calls.some((u) => u.includes('api.groq.com'))).toBe(true)
    expect(r.headline).toContain('분짜')
  })

  it('does not spend the other account when an engine was picked by hand', async () => {
    const calls: string[] = []
    await expect(
      explainPhoto(DATA_URL, '이거 뭐야', { ...bothKeys, llm: 'gemini' }, async (url) => {
        calls.push(String(url))
        return err('Quota exceeded', 429)
      }),
    ).rejects.toThrow(/한도/)
    expect(calls.every((u) => u.includes('generativelanguage'))).toBe(true)
  })

  it('says which key is missing instead of answering nothing', async () => {
    await expect(explainPhoto(DATA_URL, '이거 뭐야', { ...DEFAULT_SETTINGS }, async () => geminiOk())).rejects.toThrow(
      NO_PHOTO_KEY,
    )
  })

  it('asks for another photo when the model found nothing in it', async () => {
    await expect(
      explainPhoto(DATA_URL, '이거 뭐야', bothKeys, async () => geminiOk('   ')),
    ).rejects.toThrow(/찾지 못했어요/)
  })
})
