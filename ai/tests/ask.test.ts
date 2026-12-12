import { describe, expect, it, vi } from 'vitest'
import {
  AskError,
  GROQ_CHAT_ALT,
  GROQ_CHAT_MODEL,
  MAX_ANSWER_TOKENS,
  MAX_QUESTION_CHARS,
  NO_KEY_MESSAGE,
  askGemini,
  askGroq,
  askQuestion,
  buildGeminiRequest,
  buildGroqRequest,
  buildMessages,
  buildSystemPrompt,
  checkGeminiKey,
  checkGroqKey,
  narrationFor,
  parseAnswer,
  rankChatModels,
} from '../src/ask'
import { Conversation } from '../src/conversation'
import { DEFAULT_SETTINGS } from '../src/settings'

type Handler = (url: string, init?: RequestInit) => Response | Promise<Response>

function makeFetch(handler: Handler) {
  const calls: { url: string; init?: RequestInit }[] = []
  const fn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    calls.push({ url, init })
    return handler(url, init)
  }) as typeof fetch
  return { fn, calls }
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

function chat(content: string): Response {
  return json({ choices: [{ message: { content } }] })
}

function bodyOf(init?: RequestInit): Record<string, unknown> {
  return JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
}

const NOW = new Date('2026-12-13T03:00:00Z')
const GOOD = `[요약] 다낭은 지금 선선해요\n[핵심]\n낮에는 27도까지 올라가요\n저녁엔 22도로 떨어져요\n바람이 조금 불어요\n[본문] 요즘 다낭은 낮이 덥고 저녁이 선선해요. 얇은 긴팔을 하나 챙기면 좋아요.`

describe('the assistant’s voice', () => {
  const prompt = buildSystemPrompt(NOW)

  it('asks for bright, warm, quick-witted 해요체 and a spoken rhythm', () => {
    expect(prompt).toContain('해요체')
    expect(prompt).toContain('Bright, warm and quick-witted')
    expect(prompt).toContain('smart friend')
    expect(prompt).toContain('spoken')
  })

  it('forbids call-centre boilerplate by name', () => {
    for (const banned of ['무엇을 도와드릴까요', '좋은 질문이에요', '물론이죠', '알겠습니다', '더 궁금한 점이 있으시면 말씀해 주세요']) {
      expect(prompt).toContain(banned)
    }
    // The rules say never, not "please don't".
    expect(prompt).toMatch(/Never open with/)
    expect(prompt).toMatch(/Never end with/)
  })

  it('answers first, remembers the recent turns and adds at most one tip', () => {
    expect(prompt).toMatch(/Answer first/)
    expect(prompt).toMatch(/Remember the recent turns/)
    expect(prompt).toMatch(/one short practical tip or one natural next step/)
  })

  it('asks for three to five crisp lens lines and a spoken paragraph', () => {
    expect(prompt).toContain('[요약]')
    expect(prompt).toContain('[핵심]')
    expect(prompt).toContain('[본문]')
    expect(prompt).toContain('3–5 short lines')
    expect(prompt).toContain('2–4 natural spoken sentences')
    expect(prompt).toMatch(/under about 34 Korean characters/)
  })

  it('is honest about having no live data and keeps numbers exact', () => {
    expect(prompt).toMatch(/no internet, no live data and no tools/)
    expect(prompt).toMatch(/Never invent a number/)
    expect(prompt).toContain('2026')
    expect(prompt).toContain('Da Nang')
  })
})

describe('model choice', () => {
  it('prefers gpt-oss-120b then qwen3-32b', () => {
    expect(GROQ_CHAT_MODEL).toBe('openai/gpt-oss-120b')
    expect(GROQ_CHAT_ALT).toBe('qwen/qwen3-32b')
    const ranked = rankChatModels(['qwen/qwen3-32b', 'openai/gpt-oss-120b', 'some/other'])
    expect(ranked.slice(0, 2)).toEqual([GROQ_CHAT_MODEL, GROQ_CHAT_ALT])
  })

  it('never picks a retired Llama or a speech model', () => {
    const ranked = rankChatModels([
      'meta-llama/llama-4-maverick-17b-128e-instruct',
      'llama-3.3-70b-versatile',
      'llama-3.1-8b-instant',
      'whisper-large-v3-turbo',
      'openai/gpt-oss-20b',
    ])
    expect(ranked).toEqual(['openai/gpt-oss-20b'])
    for (const model of ranked) expect(model).not.toMatch(/llama/i)
  })
})

describe('message building', () => {
  it('sends the system prompt, the recent turns and then the question', () => {
    const c = new Conversation()
    c.addUser('다낭 날씨 어때?', 1)
    c.addAssistant('낮에는 더워요.', 2)
    const msgs = buildMessages('그럼 저녁은?', c.all(), NOW)
    expect(msgs[0].role).toBe('system')
    expect(msgs[0].content).toContain('Even AI Voice')
    expect(msgs.slice(1).map((m) => `${m.role}:${m.content}`)).toEqual([
      'user:다낭 날씨 어때?',
      'assistant:낮에는 더워요.',
      'user:그럼 저녁은?',
    ])
  })

  it('caps a runaway question', () => {
    const msgs = buildMessages('가'.repeat(5000), [], NOW)
    expect((msgs[msgs.length - 1].content as string).length).toBe(MAX_QUESTION_CHARS)
  })

  it('builds a Groq request with the chosen model and a roomy token budget', () => {
    const body = buildGroqRequest('안녕', [], GROQ_CHAT_MODEL, NOW)
    expect(body.model).toBe(GROQ_CHAT_MODEL)
    expect(body.max_completion_tokens).toBe(MAX_ANSWER_TOKENS)
    expect(body.temperature).toBeGreaterThan(0)
    expect(Array.isArray(body.messages)).toBe(true)
  })

  it('builds Gemini contents that alternate and end with the question', () => {
    const c = new Conversation()
    c.addUser('q1', 1)
    c.addAssistant('a1', 2)
    const body = buildGeminiRequest('q2', c.all(), NOW) as {
      systemInstruction: { parts: { text: string }[] }
      contents: { role: string; parts: { text: string }[] }[]
    }
    expect(body.systemInstruction.parts[0].text).toContain('해요체')
    expect(body.contents.map((x) => x.role)).toEqual(['user', 'model', 'user'])
    expect(body.contents[2].parts[0].text).toBe('q2')
  })
})

describe('parseAnswer', () => {
  it('reads the three blocks', () => {
    const a = parseAnswer(GOOD)
    expect(a.headline).toBe('다낭은 지금 선선해요')
    expect(a.lines).toEqual(['낮에는 27도까지 올라가요', '저녁엔 22도로 떨어져요', '바람이 조금 불어요'])
    expect(a.detail).toBe('요즘 다낭은 낮이 덥고 저녁이 선선해요. 얇은 긴팔을 하나 챙기면 좋아요.')
  })

  it('accepts 요약: without brackets and numbered steps', () => {
    const a = parseAnswer('요약: 지하철이 빨라요\n핵심:\n1. 1호선을 타요\n2) 환승해요\n본문: 지하철이 가장 빨라요.')
    expect(a.headline).toBe('지하철이 빨라요')
    expect(a.lines).toEqual(['1호선을 타요', '환승해요'])
    expect(a.detail).toBe('지하철이 가장 빨라요.')
  })

  it('drops a thinking block and a code fence', () => {
    const a = parseAnswer('```\n<think>음…</think>\n' + GOOD + '\n```')
    expect(a.headline).toBe('다낭은 지금 선선해요')
    expect(a.detail).not.toContain('음…')
  })

  it('reads bold labels a model added anyway', () => {
    const a = parseAnswer('**[요약]** 다낭은 선선해요\n**[핵심]**\n낮에는 27도예요\n**[본문]** 긴팔을 챙기세요.')
    expect(a.headline).toBe('다낭은 선선해요')
    expect(a.lines).toEqual(['낮에는 27도예요'])
    expect(a.detail).toBe('긴팔을 챙기세요.')
  })

  it('turns a prose answer into a headline, lines and a detail', () => {
    const a = parseAnswer('다낭은 지금 선선해요. 낮에는 27도까지 올라가요. 저녁엔 긴팔이 좋아요.')
    expect(a.headline).toBe('다낭은 지금 선선해요')
    expect(a.lines.length).toBe(2)
    expect(a.detail).toContain('긴팔')
  })

  it('still fills the detail when the body block is missing', () => {
    const a = parseAnswer('[요약] 결론이에요\n[핵심]\n첫째 줄\n둘째 줄')
    expect(a.detail).toBe('결론이에요\n첫째 줄\n둘째 줄')
    expect(a.lines).toEqual(['첫째 줄', '둘째 줄'])
  })

  it('derives lines from the body when the points block is empty', () => {
    const a = parseAnswer('[요약] 요약\n[핵심]\n[본문] 첫 문장이에요. 둘째 문장이에요. 셋째 문장이에요.')
    expect(a.lines.length).toBe(2)
  })

  it('never returns more than six lens lines and removes duplicates', () => {
    const points = Array.from({ length: 9 }, (_, i) => `줄${i + 1}`).join('\n')
    const a = parseAnswer(`[요약] 요약\n[핵심]\n${points}\n[본문] 본문이에요.`)
    expect(a.lines).toHaveLength(6)
    const dup = parseAnswer('[요약] 요약\n[핵심]\n같은 줄\n같은 줄\n[본문] 본문이에요.')
    expect(dup.lines).toEqual(['같은 줄'])
  })

  it('returns an empty answer for empty text', () => {
    expect(parseAnswer('   ')).toEqual({ headline: '', lines: [], detail: '' })
  })
})

describe('narrationFor', () => {
  it('reads the headline and then the spoken sentences', () => {
    expect(
      narrationFor({ headline: '선선해요', lines: ['27도'], detail: '얇은 긴팔을 챙기세요.' }),
    ).toBe('선선해요. 얇은 긴팔을 챙기세요.')
  })

  it('does not repeat a detail that already opens with the headline', () => {
    expect(narrationFor({ headline: '선선해요', lines: [], detail: '선선해요. 좋아요.' })).toBe(
      '선선해요. 좋아요.',
    )
  })

  it('falls back to the lines when there is no spoken part', () => {
    expect(narrationFor({ headline: '요약', lines: ['하나', '둘'], detail: '' })).toBe('요약. 하나. 둘')
  })
})

describe('askGroq', () => {
  it('posts the messages and reads the answer', async () => {
    const { fn, calls } = makeFetch(() => chat(GOOD))
    const a = await askGroq('다낭 날씨?', [], 'gsk_test', GROQ_CHAT_MODEL, fn, NOW)
    expect(a.headline).toBe('다낭은 지금 선선해요')
    expect(a.model).toBe(GROQ_CHAT_MODEL)
    const sent = bodyOf(calls[0].init)
    expect(sent.model).toBe(GROQ_CHAT_MODEL)
    expect((sent.messages as { content: string }[])[0].content).toContain('해요체')
  })

  it('discovers a model the account offers when the saved one is refused', async () => {
    let chatCalls = 0
    const { fn, calls } = makeFetch((url) => {
      if (url.endsWith('/models')) {
        return json({ data: [{ id: 'qwen/qwen3-32b' }, { id: 'llama-3.3-70b-versatile' }] })
      }
      chatCalls++
      if (chatCalls === 1) return json({ error: { message: 'model_not_found' } }, 404)
      return chat(GOOD)
    })
    const a = await askGroq('질문', [], 'gsk_test', GROQ_CHAT_MODEL, fn, NOW)
    expect(a.model).toBe('qwen/qwen3-32b')
    expect(calls.some((c) => c.url.endsWith('/models'))).toBe(true)
  })

  it('retries an empty answer once and then says so', async () => {
    const { fn } = makeFetch(() => chat('   '))
    await expect(askGroq('질문', [], 'gsk_test', GROQ_CHAT_MODEL, fn, NOW)).rejects.toThrow(AskError)
  })

  it('turns a refused key into an actionable message', async () => {
    const { fn } = makeFetch(() => json({ error: { message: 'Invalid API Key' } }, 401))
    await expect(askGroq('질문', [], 'bad', GROQ_CHAT_MODEL, fn, NOW)).rejects.toMatchObject({
      fatal: true,
    })
  })

  it('reports a rate limit without pretending the key is wrong', async () => {
    const { fn } = makeFetch(() => json({ error: { message: 'rate limit' } }, 429))
    await expect(askGroq('질문', [], 'gsk', GROQ_CHAT_MODEL, fn, NOW)).rejects.toThrow(/한도/)
  })
})

describe('askGemini', () => {
  it('reads the first candidate', async () => {
    const { fn } = makeFetch(() =>
      json({ candidates: [{ content: { parts: [{ text: GOOD }] } }] }),
    )
    const a = await askGemini('질문', [], 'AIza', 'gemini-2.5-flash', fn, NOW)
    expect(a.headline).toBe('다낭은 지금 선선해요')
  })

  it('falls back to gemini-flash-latest when the picked model is gone', async () => {
    const { fn, calls } = makeFetch((url) => {
      if (url.includes('gemini-2.5-flash')) return json({ error: { message: 'not found' } }, 404)
      return json({ candidates: [{ content: { parts: [{ text: GOOD }] } }] })
    })
    const a = await askGemini('질문', [], 'AIza', 'gemini-2.5-flash', fn, NOW)
    expect(a.model).toBe('gemini-flash-latest')
    expect(calls).toHaveLength(2)
  })

  it('explains the Vietnam region block', async () => {
    const { fn } = makeFetch(() =>
      json({ error: { message: 'User location is not supported for the API use.' } }, 400),
    )
    await expect(askGemini('질문', [], 'AIza', 'gemini-2.5-flash', fn, NOW)).rejects.toThrow(/베트남/)
  })
})

describe('askQuestion', () => {
  it('answers with Groq when the key is there', async () => {
    const { fn } = makeFetch(() => chat(GOOD))
    const r = await askQuestion('질문', [], { ...DEFAULT_SETTINGS, groqKey: 'gsk' }, fn, NOW)
    expect(r.provider).toBe('groq')
    expect(r.headline).toContain('선선')
  })

  it('falls back to Gemini when Groq fails', async () => {
    const { fn } = makeFetch((url) =>
      url.includes('api.groq.com')
        ? json({ error: { message: 'server exploded' } }, 500)
        : json({ candidates: [{ content: { parts: [{ text: GOOD }] } }] }),
    )
    const r = await askQuestion(
      '질문',
      [],
      { ...DEFAULT_SETTINGS, groqKey: 'gsk', geminiKey: 'AIza' },
      fn,
      NOW,
    )
    expect(r.provider).toBe('gemini')
  })

  it('uses Gemini alone when only its key is saved', async () => {
    const { fn, calls } = makeFetch(() =>
      json({ candidates: [{ content: { parts: [{ text: GOOD }] } }] }),
    )
    const r = await askQuestion('질문', [], { ...DEFAULT_SETTINGS, geminiKey: 'AIza' }, fn, NOW)
    expect(r.provider).toBe('gemini')
    expect(calls[0].url).toContain('generativelanguage')
  })

  it('refuses an empty question and a missing key with plain Korean', async () => {
    const { fn } = makeFetch(() => chat(GOOD))
    await expect(askQuestion('   ', [], { ...DEFAULT_SETTINGS, groqKey: 'g' }, fn, NOW)).rejects.toThrow(
      /질문이 비어/,
    )
    await expect(askQuestion('질문', [], DEFAULT_SETTINGS, fn, NOW)).rejects.toThrow(NO_KEY_MESSAGE)
  })

  it('says which engine is missing when one is picked by hand', async () => {
    const { fn } = makeFetch(() => chat(GOOD))
    await expect(
      askQuestion('질문', [], { ...DEFAULT_SETTINGS, llm: 'gemini', groqKey: 'gsk' }, fn, NOW),
    ).rejects.toThrow(/Gemini 엔진/)
    await expect(
      askQuestion('질문', [], { ...DEFAULT_SETTINGS, llm: 'groq', geminiKey: 'AIza' }, fn, NOW),
    ).rejects.toThrow(/Groq 엔진/)
  })
})

describe('key checks', () => {
  it('names the models a Groq key can use', async () => {
    const { fn } = makeFetch(() =>
      json({
        data: [
          { id: 'whisper-large-v3-turbo' },
          { id: 'openai/gpt-oss-120b' },
          { id: 'llama-3.3-70b-versatile' },
        ],
      }),
    )
    const r = await checkGroqKey('gsk', fn)
    expect(r.ok).toBe(true)
    expect(r.model).toBe('openai/gpt-oss-120b')
    expect(r.message).toContain('음성인식 whisper-large-v3-turbo')
    expect(r.message).not.toContain('llama')
  })

  it('reports a bad Groq key', async () => {
    const { fn } = makeFetch(() => json({ error: { message: 'Invalid API Key' } }, 401))
    const r = await checkGroqKey('bad', fn)
    expect(r.ok).toBe(false)
    expect(r.message).toMatch(/키/)
  })

  it('asks Gemini for the model description', async () => {
    const { fn } = makeFetch(() => json({ displayName: 'Gemini 2.5 Flash' }))
    const r = await checkGeminiKey('AIza', 'gemini-2.5-flash', fn)
    expect(r.ok).toBe(true)
    expect(r.message).toContain('Gemini 2.5 Flash')
  })

  it('needs a key before it asks anything', async () => {
    const spy = vi.fn() as unknown as typeof fetch
    expect((await checkGroqKey('  ', spy)).ok).toBe(false)
    expect((await checkGeminiKey('', 'gemini-2.5-flash', spy)).ok).toBe(false)
    expect(spy).not.toHaveBeenCalled()
  })
})
