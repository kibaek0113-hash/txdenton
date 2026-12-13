import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, type Settings } from '../src/settings'
import {
  GEMINI_VISION_FALLBACK,
  GEMINI_VISION_MODEL,
  GROQ_VISION_MODEL,
  GROQ_MODELS_URL,
  GuideError,
  MAX_NARRATION_CHARS,
  MAX_SUMMARY_CHARS,
  MAX_SUMMARY_LINES,
  NO_KEY_MESSAGE,
  buildGeminiVisionRequest,
  buildGroqVisionRequest,
  checkKey,
  dataUrlParts,
  explainPhoto,
  discoverVisionModel,
  geminiGuide,
  groqGuide,
  pickVisionModel,
  isEmptyAnswer,
  normalizeAnswer,
  parseAnswer,
  parseGeminiVision,
  parseGroqVision,
} from '../src/vision'
import { promptFor } from '../src/modes'

const IMG = 'data:image/jpeg;base64,AAAA'

function settings(patch: Partial<Settings> = {}): Settings {
  return { ...DEFAULT_SETTINGS, groqKey: 'gsk_test', geminiKey: 'AIza_test', ...patch }
}

function geminiBody(answer: Record<string, unknown>): unknown {
  return { candidates: [{ content: { parts: [{ text: JSON.stringify(answer) }] } }] }
}

function groqBody(answer: Record<string, unknown>): unknown {
  return { choices: [{ message: { content: JSON.stringify(answer) } }] }
}

const ANSWER = {
  title: '모나리자 · 레오나르도 다 빈치',
  summary: ['1503~1519년에 그린 초상화', '루브르 박물관 소장', '희미한 미소가 핵심'],
  detail: '레오나르도 다 빈치가 그린 초상화입니다.\n\n배경의 공기 원근법이 유명합니다.',
  narration: '지금 보고 계신 것은 레오나르도 다 빈치의 모나리자입니다.',
  kind: 'artwork',
}

function okJson(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: String(status),
    json: async () => body,
  } as unknown as Response
}

describe('parseAnswer', () => {
  it('reads the five fields of the contract', () => {
    const a = parseAnswer(JSON.stringify(ANSWER))
    expect(a.title).toBe('모나리자 · 레오나르도 다 빈치')
    expect(a.summary).toHaveLength(3)
    expect(a.detail).toContain('공기 원근법')
    expect(a.narration).toContain('모나리자')
    expect(a.kind).toBe('artwork')
  })

  it('unwraps a fenced JSON answer', () => {
    const a = parseAnswer('```json\n' + JSON.stringify(ANSWER) + '\n```')
    expect(a.title).toBe(ANSWER.title)
  })

  it('accepts alias field names some models use', () => {
    const a = parseAnswer(
      JSON.stringify({
        headline: '에펠탑',
        bullets: '1889년 파리 박람회\n높이 330미터',
        explanation: '파리를 상징하는 철탑입니다.',
        speech: '에펠탑입니다.',
        type: 'monument',
      }),
    )
    expect(a.title).toBe('에펠탑')
    expect(a.summary).toEqual(['1889년 파리 박람회', '높이 330미터'])
    expect(a.detail).toContain('철탑')
    expect(a.kind).toBe('monument')
  })

  it('turns a prose answer into a detail and a title instead of losing it', () => {
    const a = parseAnswer('이것은 자판기입니다.\n커피와 음료를 팝니다.')
    expect(a.title).toBe('이것은 자판기입니다.')
    expect(a.detail).toContain('커피와 음료')
    expect(a.summary).toEqual([])
  })

  it('strips bullet characters the model added, since the lens adds its own', () => {
    const a = parseAnswer('{"title":"메뉴","summary":["- 쌀국수 5만동","• 반미 3만동","* 분짜 6만동"]}')
    expect(a.summary).toEqual(['쌀국수 5만동', '반미 3만동', '분짜 6만동'])
  })

  it('caps the number of lens lines and the length of each', () => {
    const many = Array.from({ length: 12 }, (_, i) => `항목 ${i + 1} `.repeat(20))
    const a = parseAnswer(JSON.stringify({ title: 'T', summary: many }))
    expect(a.summary).toHaveLength(MAX_SUMMARY_LINES)
    for (const line of a.summary) expect([...line].length).toBeLessThanOrEqual(MAX_SUMMARY_CHARS)
  })

  it('drops duplicate lines that would waste a lens line', () => {
    const a = parseAnswer(JSON.stringify({ title: 'T', summary: ['같은 말', '같은 말', '다른 말'] }))
    expect(a.summary).toEqual(['같은 말', '다른 말'])
  })

  it('keeps unknown kinds as other and accepts the known ones', () => {
    expect(parseAnswer('{"title":"x","kind":"spaceship"}').kind).toBe('other')
    for (const kind of ['artwork', 'monument', 'building', 'product', 'menu', 'document', 'problem', 'other']) {
      expect(parseAnswer(JSON.stringify({ title: 'x', kind })).kind).toBe(kind)
    }
  })

  it('survives broken JSON without throwing', () => {
    const a = parseAnswer('{"title": "잘린 답')
    expect(a.detail).toContain('잘린')
    expect(() => parseAnswer('')).not.toThrow()
  })
})

describe('normalizeAnswer', () => {
  it('fills a missing narration from the title, lines and first paragraph', () => {
    const r = normalizeAnswer(
      { title: '에펠탑', summary: ['철탑', '높이 330미터'], detail: '파리의 상징입니다.', narration: '', kind: 'monument' },
      'groq',
    )
    expect(r.narration).toContain('에펠탑')
    expect(r.narration).toContain('철탑')
    expect(r.narration).toContain('파리의 상징')
    expect(r.provider).toBe('groq')
  })

  it('keeps a narration the model wrote, tidied to one line', () => {
    const r = normalizeAnswer(
      { title: 'T', summary: [], detail: 'D', narration: '첫 문장.\n둘째 문장.', kind: 'other' },
      'gemini',
    )
    expect(r.narration).toBe('첫 문장. 둘째 문장.')
  })

  it('builds a detail when only a title and lines came back', () => {
    const r = normalizeAnswer({ title: 'T', summary: ['A', 'B'], detail: '', narration: '', kind: 'other' }, 'groq')
    expect(r.detail).toBe('T\nA\nB')
  })

  it('uses the first line as the title when the title is empty', () => {
    const r = normalizeAnswer({ title: '', summary: ['첫 줄'], detail: '', narration: '', kind: 'other' }, 'groq')
    expect(r.title).toBe('첫 줄')
  })

  it('never lets a narration run past what the voice should read', () => {
    const r = normalizeAnswer(
      { title: 'T', summary: [], detail: 'D', narration: '가'.repeat(MAX_NARRATION_CHARS + 500), kind: 'other' },
      'groq',
    )
    expect(r.narration.length).toBeLessThanOrEqual(MAX_NARRATION_CHARS)
  })

  it('knows an answer with nothing in it', () => {
    expect(isEmptyAnswer(normalizeAnswer({ title: '', summary: [], detail: '', narration: '', kind: 'other' }, 'groq'))).toBe(true)
    expect(isEmptyAnswer(normalizeAnswer({ title: 'T', summary: [], detail: '', narration: '', kind: 'other' }, 'groq'))).toBe(false)
  })
})

describe('request builders', () => {
  it('sends the photo and the mode prompt to Groq', () => {
    const req = buildGroqVisionRequest(IMG, promptFor('art'))
    expect(req.model).toBe(GROQ_VISION_MODEL)
    const messages = req.messages as { content: { type: string; text?: string; image_url?: { url: string } }[] }[]
    expect(messages[0].content[0].text).toContain('artist')
    expect(messages[0].content[1].image_url?.url).toBe(IMG)
  })

  it('names the current Groq vision model, not a retired one', () => {
    expect(GROQ_VISION_MODEL).toBe('qwen/qwen3.8-27b')
    const body = JSON.stringify(buildGroqVisionRequest(IMG, 'p'))
    expect(body).not.toContain('llama-4')
  })

  it('lets the caller swap in another Groq model', () => {
    const req = buildGroqVisionRequest(IMG, 'p', 'qwen/qwen3.8-27b')
    expect(req.model).toBe('qwen/qwen3.8-27b')
  })

  it('sends the photo, the prompt and a JSON schema to Gemini', () => {
    const req = buildGeminiVisionRequest(IMG, promptFor('product'))
    const contents = req.contents as { parts: Record<string, unknown>[] }[]
    expect(contents[0].parts[0]).toEqual({ inlineData: { mimeType: 'image/jpeg', data: 'AAAA' } })
    expect(JSON.stringify(contents[0].parts[1])).toContain('ingredients')
    const gen = req.generationConfig as { responseSchema: { required: string[] }; responseMimeType: string }
    expect(gen.responseMimeType).toBe('application/json')
    expect(gen.responseSchema.required).toEqual(['title', 'summary', 'detail', 'narration', 'kind'])
  })

  it('rejects a value that is not an image data URL', () => {
    expect(() => dataUrlParts('https://example.com/x.jpg')).toThrow(GuideError)
    expect(dataUrlParts(IMG)).toEqual({ mimeType: 'image/jpeg', data: 'AAAA' })
  })
})

describe('parsing provider responses', () => {
  it('reads Groq chat content', () => {
    const a = parseGroqVision(groqBody(ANSWER))
    expect(a.title).toBe(ANSWER.title)
  })

  it('reads Gemini candidate parts', () => {
    const a = parseGeminiVision(geminiBody(ANSWER))
    expect(a.summary).toHaveLength(3)
  })

  it('finds the JSON after a model that thought out loud', () => {
    const a = parseAnswer(
      'I should look at the frame {this brace is not JSON}.\n' + JSON.stringify(ANSWER),
    )
    expect(a.title).toBe(ANSWER.title)
    expect(a.summary).toHaveLength(3)
  })

  it('copes with a missing or odd body', () => {
    expect(parseGroqVision({}).title).toBe('')
    expect(parseGeminiVision(null).detail).toBe('')
    expect(parseGroqVision({ choices: [{ message: { content: 42 } }] }).title).toBe('')
  })
})

describe('groqGuide and geminiGuide', () => {
  it('posts the photo to Groq and returns the normalized answer', async () => {
    const fetchFn = vi.fn(async () => okJson(groqBody(ANSWER)))
    const r = await groqGuide(IMG, 'gsk_test', promptFor('art'), fetchFn as unknown as typeof fetch)
    expect(r.provider).toBe('groq')
    expect(r.title).toBe(ANSWER.title)
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://api.groq.com/openai/v1/chat/completions')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer gsk_test')
  })

  it('asks the account for a vision model when the primary one is refused', async () => {
    const fetchFn = vi
      .fn()
      // 1: the primary model is gone.
      .mockResolvedValueOnce(okJson({ error: { message: 'model_not_found' } }, 404))
      // 2: the model list this key may use.
      .mockResolvedValueOnce(
        okJson({
          data: [
            { id: 'qwen/qwen3-vl-32b' },
            { id: 'whisper-large-v3' },
            { id: 'llama-3.3-70b-versatile' },
          ],
        }),
      )
      // 3: the answer, with the model the list offered.
      .mockResolvedValueOnce(okJson(groqBody(ANSWER)))
    const r = await groqGuide(IMG, 'gsk_test', 'p', fetchFn as unknown as typeof fetch)
    expect(r.title).toBe(ANSWER.title)
    expect((fetchFn.mock.calls[1] as unknown as [string])[0]).toBe(GROQ_MODELS_URL)
    const third = fetchFn.mock.calls[2] as unknown as [string, RequestInit]
    expect(third[1].body as string).toContain('qwen/qwen3-vl-32b')
  })

  it('tries the discovered model once, then gives up instead of looping', async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(okJson({ error: { message: 'model_not_found' } }, 404))
      .mockResolvedValueOnce(okJson({ data: [{ id: 'qwen/qwen3-vl-32b' }] }))
      .mockResolvedValueOnce(okJson({ error: { message: 'model_not_found' } }, 404))
    await expect(groqGuide(IMG, 'k', 'p', fetchFn as unknown as typeof fetch)).rejects.toThrow(GuideError)
    expect(fetchFn).toHaveBeenCalledTimes(3)
  })

  it('does not retry the very model that was just refused', async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(okJson({ error: { message: 'model_not_found' } }, 404))
      .mockResolvedValueOnce(okJson({ data: [{ id: GROQ_VISION_MODEL }] }))
    await expect(groqGuide(IMG, 'k', 'p', fetchFn as unknown as typeof fetch)).rejects.toThrow(GuideError)
    expect(fetchFn).toHaveBeenCalledTimes(2)
  })

  it('reports a modelMissing error when the account offers no vision model', async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(okJson({ error: { message: 'model_not_found' } }, 404))
      .mockResolvedValueOnce(okJson({ data: [{ id: 'whisper-large-v3' }] }))
    const err = await groqGuide(IMG, 'k', 'p', fetchFn as unknown as typeof fetch).catch((e) => e)
    expect(err).toBeInstanceOf(GuideError)
    expect((err as GuideError).modelMissing).toBe(true)
  })

  it('reads a Gemini answer and falls back to gemini-flash-latest', async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(okJson({ error: { message: 'models/gemini-2.5-flash is not found' } }, 404))
      .mockResolvedValueOnce(okJson(geminiBody(ANSWER)))
    const r = await geminiGuide(IMG, 'AIza_test', 'p', fetchFn as unknown as typeof fetch)
    expect(r.provider).toBe('gemini')
    const second = fetchFn.mock.calls[1] as unknown as [string]
    expect(second[0]).toContain(GEMINI_VISION_FALLBACK)
  })

  it('sends the Gemini key as a header, never in the URL', async () => {
    const fetchFn = vi.fn(async () => okJson(geminiBody(ANSWER)))
    await geminiGuide(IMG, 'AIza_test', 'p', fetchFn as unknown as typeof fetch)
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).not.toContain('AIza_test')
    expect((init.headers as Record<string, string>)['x-goog-api-key']).toBe('AIza_test')
  })

  it('explains a bad key, a spending limit and a region block in Korean', async () => {
    const badKey = async () => okJson({ error: { message: 'Invalid API Key' } }, 401)
    await expect(groqGuide(IMG, 'k', 'p', badKey as unknown as typeof fetch)).rejects.toMatchObject({
      fatal: true,
    })

    const limited = async () => okJson({ error: { message: 'rate limit' } }, 429)
    await expect(groqGuide(IMG, 'k', 'p', limited as unknown as typeof fetch)).rejects.toThrow(/한도/)

    const region = async () =>
      okJson({ error: { message: 'User location is not supported for the API use.' } }, 400)
    await expect(geminiGuide(IMG, 'k', 'p', region as unknown as typeof fetch)).rejects.toThrow(
      /베트남/,
    )
  })

  it('reports a dropped connection as a connection problem', async () => {
    const offline = async () => {
      throw new TypeError('Failed to fetch')
    }
    await expect(groqGuide(IMG, 'k', 'p', offline as unknown as typeof fetch)).rejects.toThrow(
      /인터넷/,
    )
  })
})

describe('explainPhoto', () => {
  it('asks for a key when neither is saved', async () => {
    await expect(
      explainPhoto(IMG, settings({ groqKey: '', geminiKey: '' }), async () => okJson({})),
    ).rejects.toThrow(NO_KEY_MESSAGE)
  })

  it('rejects a photo that is not an image data URL', async () => {
    await expect(explainPhoto('not-an-image', settings(), async () => okJson({}))).rejects.toThrow(
      GuideError,
    )
  })

  it('uses Gemini first in auto mode (1.0.6: Korean and Vietnamese signs)', async () => {
    const fetchFn = vi.fn(async () => okJson(geminiBody(ANSWER)))
    const r = await explainPhoto(IMG, settings(), fetchFn as unknown as typeof fetch)
    expect(r.provider).toBe('gemini')
    expect((fetchFn.mock.calls[0] as unknown as [string])[0]).toContain('generativelanguage')
  })

  it('falls back to Groq when Gemini is rate-limited and a Groq key is saved', async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(okJson({ error: { message: 'quota exceeded' } }, 429))
      .mockResolvedValueOnce(okJson(groqBody(ANSWER)))
    const r = await explainPhoto(IMG, settings(), fetchFn as unknown as typeof fetch)
    expect(r.provider).toBe('groq')
    expect(r.title).toBe(ANSWER.title)
    expect((fetchFn.mock.calls[1] as unknown as [string])[0]).toContain('api.groq.com')
  })

  it('falls back to Groq when Gemini is blocked in this region', async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(
        okJson({ error: { message: 'User location is not supported for the API use.' } }, 400),
      )
      .mockResolvedValueOnce(okJson(groqBody(ANSWER)))
    const r = await explainPhoto(IMG, settings(), fetchFn as unknown as typeof fetch)
    expect(r.provider).toBe('groq')
  })

  it('uses Groq first when the wearer chose Groq 먼저', async () => {
    const fetchFn = vi.fn(async () => okJson(groqBody(ANSWER)))
    const r = await explainPhoto(
      IMG,
      settings({ priority: 'groq' }),
      fetchFn as unknown as typeof fetch,
    )
    expect(r.provider).toBe('groq')
    expect((fetchFn.mock.calls[0] as unknown as [string])[0]).toContain('api.groq.com')
  })

  it('falls back to Gemini when Groq 먼저 fails', async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(okJson({ error: { message: 'rate limit' } }, 429))
      .mockResolvedValueOnce(okJson(geminiBody(ANSWER)))
    const r = await explainPhoto(
      IMG,
      settings({ priority: 'groq' }),
      fetchFn as unknown as typeof fetch,
    )
    expect(r.provider).toBe('gemini')
  })

  it('still falls back to Groq when the Gemini key is rejected', async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(okJson({ error: { message: 'API key not valid' } }, 400))
      .mockResolvedValueOnce(okJson(groqBody(ANSWER)))
    const r = await explainPhoto(IMG, settings(), fetchFn as unknown as typeof fetch)
    expect(r.provider).toBe('groq')
  })

  it('skips Groq when no Groq key is saved', async () => {
    const fetchFn = vi.fn(async () => okJson(geminiBody(ANSWER)))
    const r = await explainPhoto(IMG, settings({ groqKey: '' }), fetchFn as unknown as typeof fetch)
    expect(r.provider).toBe('gemini')
    expect(fetchFn).toHaveBeenCalledTimes(1)
  })

  it('uses only Gemini when Gemini was chosen by hand', async () => {
    const fetchFn = vi.fn(async () => okJson(geminiBody(ANSWER)))
    const r = await explainPhoto(IMG, settings({ engine: 'gemini' }), fetchFn as unknown as typeof fetch)
    expect(r.provider).toBe('gemini')
    expect((fetchFn.mock.calls[0] as unknown as [string])[0]).toContain('generativelanguage')
  })

  it('uses only Groq when Groq was chosen by hand, and reports its error', async () => {
    const fetchFn = vi.fn(async () => okJson({ error: { message: 'rate limit' } }, 429))
    await expect(
      explainPhoto(IMG, settings({ engine: 'groq' }), fetchFn as unknown as typeof fetch),
    ).rejects.toThrow(/한도/)
    expect(fetchFn).toHaveBeenCalledTimes(1)
  })

  it('says the chosen engine has no key instead of silently switching', async () => {
    const none = settings({ engine: 'groq', groqKey: '' })
    await expect(explainPhoto(IMG, none, async () => okJson(geminiBody(ANSWER)))).rejects.toThrow(
      /Groq 키가 없습니다/,
    )
  })

  it('points at the model list and the Gemini key when Groq has no vision model left', async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(okJson({ error: { message: 'model_not_found' } }, 404))
      .mockResolvedValueOnce(okJson({ data: [{ id: 'whisper-large-v3' }] }))
    await expect(
      explainPhoto(IMG, settings({ engine: 'groq' }), fetchFn as unknown as typeof fetch),
    ).rejects.toThrow(/Gemini 키를 넣어 주세요/)
  })

  it('asks for a retake when the photo holds nothing to explain', async () => {
    const empty = { title: '', summary: [], detail: '', narration: '', kind: 'other' }
    const fetchFn = vi.fn(async () => okJson(groqBody(empty)))
    await expect(
      explainPhoto(IMG, settings({ engine: 'groq' }), fetchFn as unknown as typeof fetch),
    ).rejects.toThrow(/다시 찍어/)
  })

  it('uses the mode prompt of the moment', async () => {
    const fetchFn = vi.fn(async () => okJson(groqBody(ANSWER)))
    await explainPhoto(IMG, settings({ engine: 'groq', mode: 'doc' }), fetchFn as unknown as typeof fetch)
    const body = (fetchFn.mock.calls[0] as unknown as [string, RequestInit])[1].body as string
    expect(body).toContain('답:')
  })

  it('honours a model name saved in settings', async () => {
    const fetchFn = vi.fn(async () => okJson(groqBody(ANSWER)))
    await explainPhoto(
      IMG,
      settings({ engine: 'groq', groqModel: 'qwen/qwen3.8-27b' }),
      fetchFn as unknown as typeof fetch,
    )
    const body = (fetchFn.mock.calls[0] as unknown as [string, RequestInit])[1].body as string
    expect(body).toContain('qwen3.8')
  })
})

describe('picking a Groq vision model from the account list', () => {
  it('prefers the current Qwen 3.8 vision model', () => {
    expect(
      pickVisionModel(['llama-3.3-70b-versatile', 'qwen/qwen3.8-27b', 'whisper-large-v3']),
    ).toBe('qwen/qwen3.8-27b')
  })

  it('takes another vision model when Qwen is absent', () => {
    expect(pickVisionModel(['qwen/qwen3-vl-32b', 'llama-3.3-70b-versatile'])).toBe(
      'qwen/qwen3-vl-32b',
    )
    expect(pickVisionModel(['pixtral-12b-2409', 'llama-3.3-70b-versatile'])).toBe('pixtral-12b-2409')
    expect(pickVisionModel(['some/vision-model'])).toBe('some/vision-model')
  })

  it('never picks a model that cannot read an image', () => {
    expect(pickVisionModel(['whisper-large-v3', 'playai-tts', 'llama-guard-4-12b'])).toBe(null)
    expect(pickVisionModel([])).toBe(null)
    expect(pickVisionModel(['  ', ''])).toBe(null)
  })

  it('reads the model list from the account', async () => {
    const fetchFn = vi.fn(async () => okJson({ data: [{ id: 'qwen/qwen3.8-27b' }] }))
    expect(await discoverVisionModel('gsk_x', fetchFn as unknown as typeof fetch)).toBe(
      'qwen/qwen3.8-27b',
    )
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe(GROQ_MODELS_URL)
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer gsk_x')
  })

  it('returns nothing when the list cannot be read', async () => {
    const denied = async () => okJson({ error: { message: 'invalid api key' } }, 401)
    expect(await discoverVisionModel('k', denied as unknown as typeof fetch)).toBe(null)
    const offline = async () => {
      throw new TypeError('Failed to fetch')
    }
    expect(await discoverVisionModel('k', offline as unknown as typeof fetch)).toBe(null)
  })
})

describe('checkKey', () => {
  it('reports a working Groq key that can see the vision model', async () => {
    const fetchFn = vi.fn(async () =>
      okJson({ data: [{ id: GROQ_VISION_MODEL }, { id: 'llama-3.3-70b-versatile' }] }),
    )
    const r = await checkKey('groq', 'gsk_x', fetchFn as unknown as typeof fetch)
    expect(r.ok).toBe(true)
    expect(r.message).toContain('사용 가능')
  })

  it('tells the app which vision model the key can use', async () => {
    const fetchFn = vi.fn(async () =>
      okJson({ data: [{ id: 'qwen/qwen3.8-27b' }, { id: 'whisper-large-v3' }] }),
    )
    const r = await checkKey('groq', 'gsk_x', fetchFn as unknown as typeof fetch)
    expect(r.ok && r.model).toBe('qwen/qwen3.8-27b')
  })

  it('reports a working Groq key that lacks the vision model', async () => {
    const fetchFn = vi.fn(async () => okJson({ data: [{ id: 'llama-3.3-70b-versatile' }] }))
    const r = await checkKey('groq', 'gsk_x', fetchFn as unknown as typeof fetch)
    expect(r.ok).toBe(true)
    expect(r.message).toContain('목록에 없습니다')
  })

  it('rejects a bad key', async () => {
    const fetchFn = vi.fn(async () => okJson({ error: { message: 'Invalid API key' } }, 401))
    const r = await checkKey('gemini', 'AIza_bad', fetchFn as unknown as typeof fetch)
    expect(r.ok).toBe(false)
    expect(r.message).toContain('올바르지')
  })

  it('asks for a key when the field is empty', async () => {
    const r = await checkKey('groq', '   ')
    expect(r).toEqual({ ok: false, message: '키를 입력하세요.' })
  })

  it('names the Gemini model when the key can use it', async () => {
    const fetchFn = vi.fn(async () => okJson({ models: [{ name: `models/${GEMINI_VISION_MODEL}` }] }))
    const r = await checkKey('gemini', 'AIza_x', fetchFn as unknown as typeof fetch)
    expect(r.ok).toBe(true)
    expect(r.message).toContain(GEMINI_VISION_MODEL)
  })

  it('does not blame the key for a network failure', async () => {
    const offline = async () => {
      throw new TypeError('Failed to fetch')
    }
    const r = await checkKey('groq', 'gsk_x', offline as unknown as typeof fetch)
    expect(r.ok).toBe(false)
    expect(r.message).toContain('인터넷')
  })
})
