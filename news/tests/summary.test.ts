import { describe, expect, it } from 'vitest'
import type { NewsItem } from '../src/rss'
import {
  GEMINI_BASE,
  GROQ_URL,
  MAX_LINE_CHARS,
  SYSTEM_PROMPT,
  checkKey,
  parseSummary,
  summarize,
  summaryUserPrompt,
} from '../src/summary'

const item: NewsItem = {
  title: '5천선 턱걸이 코스피…이번 주 AI 실적 주목',
  source: 'YTN',
  publishedAt: '2026-12-13T07:00:00.000Z',
  link: 'https://news.google.com/rss/articles/A',
  summary: '',
  related: [],
}

const related = ['또다시 5천피 턱걸이', '2주 연속 검은 금요일']

function jsonResponse(payload: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload,
    text: async () => JSON.stringify(payload),
  } as unknown as Response
}

describe('프롬프트', () => {
  it('없는 사실을 더하지 말라고 못 박는다', () => {
    expect(SYSTEM_PROMPT).toContain('3줄')
    expect(SYSTEM_PROMPT).toContain('없는 사실')
  })

  it('제목·매체·관련 헤드라인만 넣는다', () => {
    const prompt = summaryUserPrompt(item, related)
    expect(prompt).toContain('제목: 5천선')
    expect(prompt).toContain('매체: YTN')
    expect(prompt).toContain('- 또다시 5천피')
    expect(summaryUserPrompt(item, [])).toContain('관련 헤드라인: 없음')
  })
})

describe('parseSummary', () => {
  it('번호·불릿·따옴표를 떼고 3줄만', () => {
    const text = '1. 코스피가 5천선에 턱걸이했다.\n- 이번 주 AI 실적 발표가 변수다.\n• 2주 연속 하락 뒤 반등을 노린다.\n네 번째 줄은 버린다.'
    expect(parseSummary(text)).toEqual([
      '코스피가 5천선에 턱걸이했다.',
      '이번 주 AI 실적 발표가 변수다.',
      '2주 연속 하락 뒤 반등을 노린다.',
    ])
  })

  it('빈 줄은 건너뛰고, 문장이 적으면 있는 만큼만', () => {
    expect(parseSummary('\n\n한 줄만 있다.\n\n')).toEqual(['한 줄만 있다.'])
    expect(parseSummary('')).toEqual([])
  })

  it('너무 긴 줄은 …로 자른다', () => {
    const long = '가'.repeat(120)
    const [line] = parseSummary(long)
    expect(line.length).toBeLessThanOrEqual(MAX_LINE_CHARS)
    expect(line.endsWith('…')).toBe(true)
  })
})

describe('summarize', () => {
  const ai = { provider: 'groq' as const, groqKey: 'gsk_x', groqModel: 'openai/gpt-oss-20b', geminiKey: '', geminiModel: '' }

  it('키가 없으면 ok:false (앱은 RSS 3줄로 돈다)', async () => {
    const r = await summarize(item, { ...ai, provider: null, groqKey: '' }, related)
    expect(r.ok).toBe(false)
    expect(r.message).toContain('키가 없습니다')
  })

  it('Groq 성공 → 3줄', async () => {
    let body: Record<string, unknown> = {}
    const r = await summarize(item, ai, related, {
      fetchFn: async (url, init) => {
        expect(url).toBe(GROQ_URL)
        body = JSON.parse(String(init?.body))
        return jsonResponse({ choices: [{ message: { content: '1. 첫 줄\n2. 둘째 줄\n3. 셋째 줄' } }] })
      },
    })
    expect(r.ok).toBe(true)
    expect(r.provider).toBe('groq')
    expect(r.lines).toEqual(['첫 줄', '둘째 줄', '셋째 줄'])
    expect((body as { model?: string }).model).toBe('openai/gpt-oss-20b')
    expect(JSON.stringify(body)).toContain('없는 사실')
  })

  it('Groq 키가 틀리면 이유를 남긴다', async () => {
    const r = await summarize(item, ai, related, {
      fetchFn: async () => jsonResponse({ error: { message: 'Invalid API Key' } }, 401),
    })
    expect(r.ok).toBe(false)
    expect(r.message).toContain('키가 올바르지 않습니다')
  })

  it('모델 이름이 틀리면 대체 모델로 한 번 더', async () => {
    const models: string[] = []
    const r = await summarize(item, ai, related, {
      fetchFn: async (_url, init) => {
        const body = JSON.parse(String(init?.body)) as { model: string }
        models.push(body.model)
        if (models.length === 1) return jsonResponse({ error: { message: 'model_not_found' } }, 404)
        return jsonResponse({ choices: [{ message: { content: '가\n나\n다' } }] })
      },
    })
    expect(models).toHaveLength(2)
    expect(models[0]).toBe('openai/gpt-oss-20b')
    expect(models[1]).toBe('qwen/qwen3-32b')
    expect(r.ok).toBe(true)
  })

  it('Gemini 성공 → 3줄', async () => {
    const r = await summarize(
      item,
      { ...ai, provider: 'gemini', geminiKey: 'AIza', geminiModel: 'gemini-2.5-flash' },
      related,
      {
        fetchFn: async (url) => {
          expect(url.startsWith(`${GEMINI_BASE}/gemini-2.5-flash:generateContent`)).toBe(true)
          expect(url).toContain('key=AIza')
          return jsonResponse({
            candidates: [{ content: { parts: [{ text: '첫 줄\n둘째 줄\n셋째 줄' }] } }],
          })
        },
      },
    )
    expect(r.ok).toBe(true)
    expect(r.lines).toHaveLength(3)
  })

  it('Gemini 지역 차단은 Groq 를 권한다', async () => {
    const r = await summarize(
      item,
      { ...ai, provider: 'gemini', geminiKey: 'AIza', geminiModel: 'gemini-2.5-flash' },
      related,
      { fetchFn: async () => jsonResponse({ error: { message: 'User location is not supported' } }, 400) },
    )
    expect(r.ok).toBe(false)
    expect(r.message).toContain('Groq')
  })

  it('네트워크가 끊기면 던지지 않고 ok:false', async () => {
    const r = await summarize(item, ai, related, {
      fetchFn: async () => {
        throw new Error('offline')
      },
    })
    expect(r.ok).toBe(false)
    expect(r.message).toContain('요약을 만들지 못했습니다')
  })
})

describe('checkKey', () => {
  it('성공하면 모델 이름을 알려 준다', async () => {
    const r = await checkKey('groq', 'gsk_x', 'openai/gpt-oss-20b', {
      fetchFn: async () => jsonResponse({ choices: [{ message: { content: '가\n나\n다' } }] }),
    })
    expect(r.ok).toBe(true)
    expect(r.message).toContain('확인됨')
    expect(r.model).toBe('openai/gpt-oss-20b')
  })

  it('빈 키는 부르지 않는다', async () => {
    let called = false
    const r = await checkKey('groq', '  ', 'x', {
      fetchFn: async () => {
        called = true
        return jsonResponse({})
      },
    })
    expect(called).toBe(false)
    expect(r.ok).toBe(false)
    expect(r.message).toContain('키를 입력하세요')
  })
})
