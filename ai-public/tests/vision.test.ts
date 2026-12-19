// 📷 Turning one photo — and the question that came with it — into the same
// three blocks every other answer uses. Gemini reads signs and menus first;
// Groq keeps the answer when Gemini is rate-limited or blocked in Vietnam.

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '../src/settings'
import {
  NO_GEMINI_PHOTO_MODEL,
  NO_PHOTO_KEY,
  buildGeminiVisionRequest,
  buildGroqVisionRequest,
  dataUrlParts,
  explainPhoto,
  geminiVisionModels,
  photoPrompt,
  pickGeminiVisionModel,
  pickVisionModel,
  resetVisionModelCache,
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

describe('a retired photo model no longer ends the photo (1.5.0)', () => {
  beforeEach(() => resetVisionModelCache())
  afterEach(() => resetVisionModelCache())

  const geminiOnly = { ...bothKeys, llm: 'gemini' as const }

  /** 404 with the wording Google's API actually uses for a retired id. */
  const retired = (model: string): Response =>
    err(`This model models/${model} is no longer available to new users. Please update your code.`, 404)

  function modelsCalled(urls: string[]): string[] {
    return urls
      .map((u) => /models\/([^/:?]+):generateContent/.exec(u)?.[1] ?? '')
      .filter(Boolean)
      .map(decodeURIComponent)
  }

  it('walks the whole ladder before giving the photo up', () => {
    // 1.5.1: chat's default is the Lite, and a Lite name is kept for the end of
    // the ladder — a photo starts on Flash whatever chat is set to.
    expect(geminiVisionModels(DEFAULT_SETTINGS)).toEqual([
      'gemini-flash-latest',
      'gemini-3.8-flash',
      'gemini-3.5-flash-lite',
      'gemini-2.5-flash-lite',
    ])
    // A setting that names a fallback does not spend it twice.
    expect(geminiVisionModels({ geminiModel: 'gemini-flash-latest' })).toEqual([
      'gemini-flash-latest',
      'gemini-3.8-flash',
      'gemini-3.5-flash-lite',
      'gemini-2.5-flash-lite',
    ])
    // A strong name the wearer chose is still asked first.
    expect(geminiVisionModels({ geminiModel: 'gemini-3.8-flash' })[0]).toBe('gemini-3.8-flash')
    expect(geminiVisionModels({ geminiModel: '  ' })[0]).toBe('gemini-flash-latest')
  })

  it('answers with the first Gemini name this account still has', async () => {
    const urls: string[] = []
    const r = await explainPhoto(DATA_URL, '이거 뭐야', geminiOnly, async (url) => {
      urls.push(String(url))
      const model = modelsCalled([String(url)])[0]
      return model === 'gemini-3.5-flash-lite' ? geminiOk() : retired(model)
    })
    expect(r.provider).toBe('gemini')
    expect(r.model).toBe('gemini-3.5-flash-lite')
    expect(modelsCalled(urls)).toEqual([
      'gemini-flash-latest',
      'gemini-3.8-flash',
      'gemini-3.5-flash-lite',
    ])
  })

  it('reads a 400 “is not found for API version” as a missing model too', async () => {
    const r = await explainPhoto(DATA_URL, '이거 뭐야', geminiOnly, async (url) => {
      const model = modelsCalled([String(url)])[0]
      if (model === 'gemini-2.5-flash') {
        return err(
          'models/gemini-2.5-flash is not found for API version v1beta, or is not supported for generateContent.',
          400,
        )
      }
      return model === 'gemini-3.8-flash' ? geminiOk() : retired(model)
    })
    expect(r.model).toBe('gemini-3.8-flash')
  })

  it('asks the account which photo model it has when every known name is gone', async () => {
    const urls: string[] = []
    const r = await explainPhoto(DATA_URL, '이거 뭐야', geminiOnly, async (url, init) => {
      urls.push(String(url))
      const u = String(url)
      if (!u.includes(':generateContent')) {
        // The models.list call: this account has a Flash this app never knew.
        expect((init?.headers as Record<string, string>)['x-goog-api-key']).toBe('AIza')
        return new Response(
          JSON.stringify({
            models: [
              { name: 'models/gemini-embedding-2', supportedGenerationMethods: ['embedContent'] },
              { name: 'models/gemini-4.1-flash', supportedGenerationMethods: ['generateContent', 'countTokens'] },
              { name: 'models/gemini-4-live', supportedGenerationMethods: ['bidiGenerateContent'] },
            ],
          }),
          { status: 200 },
        )
      }
      const model = modelsCalled([u])[0]
      return model === 'gemini-4.1-flash' ? geminiOk() : retired(model)
    })
    expect(r.provider).toBe('gemini')
    expect(r.model).toBe('gemini-4.1-flash')
    expect(urls[urls.length - 2]).toContain('pageSize=1000')
  })

  it('says what to change when the account lists no photo model either', async () => {
    const urls: string[] = []
    await expect(
      explainPhoto(DATA_URL, '이거 뭐야', geminiOnly, async (url) => {
        urls.push(String(url))
        if (!String(url).includes(':generateContent')) {
          return new Response(JSON.stringify({ models: [] }), { status: 200 })
        }
        return retired(modelsCalled([String(url)])[0])
      }),
    ).rejects.toThrow(NO_GEMINI_PHOTO_MODEL)
    // Gemini was picked by hand, so Groq was not spent on the same photo.
    expect(urls.every((u) => u.includes('generativelanguage'))).toBe(true)
  })

  it('tries the model that answered the last photo first', async () => {
    const first: string[] = []
    await explainPhoto(DATA_URL, '이거 뭐야', geminiOnly, async (url) => {
      first.push(String(url))
      const model = modelsCalled([String(url)])[0]
      return model === 'gemini-3.8-flash' ? geminiOk() : retired(model)
    })
    const second: string[] = []
    const r = await explainPhoto(DATA_URL, '이거 뭐야', geminiOnly, async (url) => {
      second.push(String(url))
      return geminiOk()
    })
    expect(r.model).toBe('gemini-3.8-flash')
    // One request: the 404s of the first photo are not paid again.
    expect(modelsCalled(second)).toEqual(['gemini-3.8-flash'])
    expect(first.length).toBeGreaterThan(1)
  })

  it('picks the newest stable Flash the account takes a generateContent call on', () => {
    expect(
      pickGeminiVisionModel([
        { name: 'models/gemini-2.5-flash-lite', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/gemini-3.8-flash-preview-09-2026', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/gemini-3.8-flash', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/gemini-3.8-flash-image', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/gemini-embedding-2', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/gemini-3.8-live', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/gemini-4.2-pro', supportedGenerationMethods: ['countTokens'] },
      ]),
    ).toBe('gemini-3.8-flash')
    expect(pickGeminiVisionModel([{ name: 'models/gemini-3.5-flash-lite', supportedGenerationMethods: ['generateContent'] }])).toBe(
      'gemini-3.5-flash-lite',
    )
    // With no Flash at all, the other generateContent model still beats nothing.
    expect(pickGeminiVisionModel([{ name: 'models/gemini-3.8-pro', supportedGenerationMethods: ['generateContent'] }])).toBe(
      'gemini-3.8-pro',
    )
    expect(pickGeminiVisionModel([])).toBeNull()
  })

  it('finds a Groq vision model the app does not know by name', async () => {
    const urls: string[] = []
    const models: string[] = []
    const r = await explainPhoto(DATA_URL, '이거 뭐야', { ...bothKeys, llm: 'groq' }, async (url, init) => {
      const u = String(url)
      urls.push(u)
      if (u.endsWith('/models')) {
        return new Response(
          JSON.stringify({
            data: [
              { id: 'whisper-large-v3' },
              { id: 'openai/gpt-oss-120b' },
              { id: 'meta-models/muse-spark-open' },
            ],
          }),
          { status: 200 },
        )
      }
      const body = JSON.parse(String(init?.body ?? '{}')) as { model?: string }
      models.push(String(body.model))
      return body.model === 'meta-models/muse-spark-open'
        ? groqOk()
        : err(`The model ${body.model} does not exist or you do not have access to it.`, 404)
    })
    expect(r.provider).toBe('groq')
    expect(r.model).toBe('meta-models/muse-spark-open')
    expect(models).toEqual(['qwen/qwen3.8-27b', 'meta-models/muse-spark-open'])
    expect(urls.some((u) => u.endsWith('/models'))).toBe(true)
  })

  it('prefers Qwen 3.8 over a retired-family name in Groq’s list', () => {
    expect(
      pickVisionModel([
        'whisper-large-v3',
        'meta-llama/llama-4-scout-17b-16e-instruct',
        'qwen/qwen3.8-27b',
        'openai/gpt-oss-120b',
      ]),
    ).toBe('qwen/qwen3.8-27b')
    expect(pickVisionModel(['whisper-large-v3', 'meta-models/muse-spark-open'])).toBe('meta-models/muse-spark-open')
  })
})
