import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  AskError,
  GEMINI_CHAT_CURRENT,
  GEMINI_CHAT_LITE,
  GEMINI_CHAT_MODEL,
  GEMINI_SEARCH_TOOL,
  GROQ_CHAT_ALT,
  GROQ_CHAT_MODEL,
  GROQ_SEARCH_MODELS,
  MAX_ANSWER_TOKENS,
  MAX_QUESTION_CHARS,
  NO_KEY_MESSAGE,
  answerMeta,
  askGemini,
  askGroq,
  askGroqSearch,
  askQuestion,
  buildGeminiRequest,
  buildGroqRequest,
  buildMessages,
  buildSystemPrompt,
  checkGeminiKey,
  checkGroqKey,
  geminiChatModels,
  geminiChatThinkingAttempts,
  geminiChatThinkingConfig,
  looksLocal,
  looksRealTime,
  narrationFor,
  parseAnswer,
  rankChatModels,
  resetGeminiChatModelCache,
  resetGroqSearchProbe,
  stampNow,
} from '../src/ask'
import { Conversation } from '../src/conversation'
import { DEFAULT_SETTINGS } from '../src/settings'
import { clearWeatherCache } from '../src/weather'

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

// 1.5.1 remembers the Gemini name that answered across questions, so every test
// starts from a fresh session.
beforeEach(() => {
  resetGeminiChatModelCache()
})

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
    // 1.4.3: no fixed trip in the persona — the wearer is a Korean speaker, and
    // the clock is their phone's, not Vietnam's.
    expect(prompt).not.toContain('Da Nang')
    expect(prompt).not.toContain('traveling in')
    expect(prompt).toContain('a Korean speaker')
  })

  it('talks like a friend and bans manual-speak by name (1.0.4)', () => {
    // Warm spoken Korean, not report grammar.
    expect(prompt).toMatch(/soft, easy endings/)
    expect(prompt).toContain('…거든요')
    expect(prompt).toContain('…해 보세요')
    expect(prompt).toMatch(/Never report-style Korean/)
    // The phrasing the wearer complained about is forbidden outright.
    for (const banned of [
      '스마트폰 앱을 확인하세요',
      '확인 바랍니다',
      '문의해 주세요',
      '안내드립니다',
      '제공됩니다',
      '하시기 바랍니다',
      '도움이 필요하시면 말씀해 주세요',
    ]) {
      expect(prompt).toContain(banned)
    }
    expect(prompt).toMatch(/Never point at a screen or a button/)
    // The lens and the ear each get their own natural-reading rule.
    expect(prompt).toContain('Say it, don\'t write it')
    expect(prompt).toMatch(/no parentheses, slashes, arrows, colons/)
    expect(prompt).toMatch(/is something you would say, not a label/)
    // A stiff/natural pair calibrates the tone.
    expect(prompt).toContain('현재 기온은 28도이며')
    expect(prompt).toContain('지금 28도인데 바람이 약해서 꽤 따뜻해요')
    // The three-block format is untouched.
    expect(prompt).toContain('[요약]')
    expect(prompt).toContain('[핵심]')
    expect(prompt).toContain('[본문]')
  })

  it('reads a sound-alike typo as what the wearer meant (1.0.5)', () => {
    // The question is dictated through the glasses, so the prompt has to forgive
    // "단학" for 다낭 and "쌀구수" for 쌀국수 without scolding the wearer.
    expect(prompt).toContain('voice recognition')
    expect(prompt).toContain('단학')
    expect(prompt).toContain('쌀구수')
    expect(prompt).toMatch(/never point out the mistake/)
  })

  it('writes the wearer’s own clock, not a fixed time zone (1.4.3)', () => {
    // 10:30 on this device is 10:30 in the answer the ear hears, wherever the
    // phone is — the trip's UTC+7 is gone.
    const at = new Date(2026, 11, 16, 10, 30)
    const stamp = stampNow(at)
    expect(stamp).toContain('2026')
    expect(stamp).toContain('12월')
    expect(stamp).toContain('16일')
    expect(stamp).toContain('10:30')
    expect(buildSystemPrompt(at)).toContain(stamp)
  })

  it('names the wearer’s place when the phone sent one, and no place otherwise (1.4.3)', () => {
    const inGwangju = buildSystemPrompt(NOW, {
      location: { lat: 35.1595, lon: 126.8526, label: '광주광역시 서구 치평동', source: 'relay', updatedAt: NOW.getTime() },
    })
    expect(inGwangju).toContain('a Korean speaker in 광주 right now')
    // Without a fix the persona assumes no city at all — they may be home.
    expect(buildSystemPrompt(NOW)).toContain('The wearer is a Korean speaker, and you talk with them in Korean.')
  })

  it('says it can search only when the search tool is attached', () => {
    expect(prompt).not.toContain('look things up on Google')
    const searched = buildSystemPrompt(NOW, { search: true })
    expect(searched).toContain('look things up on Google')
    expect(searched).not.toMatch(/no internet, no live data and no tools/)
    // The lens still gets the same three blocks, without URLs or citations.
    expect(searched).toContain('[요약]')
    expect(searched).toMatch(/never a URL/)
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

  it('moves a shut-down saved name to the end instead of asking it first (1.5.1)', async () => {
    const { fn, calls } = makeFetch((url) => {
      if (url.includes('gemini-2.5-flash')) return json({ error: { message: 'not found' } }, 404)
      return json({ candidates: [{ content: { parts: [{ text: GOOD }] } }] })
    })
    const a = await askGemini('질문', [], 'AIza', 'gemini-2.5-flash', fn, NOW)
    expect(a.model).toBe(GEMINI_CHAT_MODEL)
    // One request: the retired name is not spent before the answer.
    expect(calls).toHaveLength(1)
    expect(calls[0].url).toContain('gemini-3.5-flash-lite')
  })

  it('explains the Vietnam region block', async () => {
    const { fn } = makeFetch(() =>
      json({ error: { message: 'User location is not supported for the API use.' } }, 400),
    )
    await expect(askGemini('질문', [], 'AIza', 'gemini-2.5-flash', fn, NOW)).rejects.toThrow(/베트남/)
  })
})

describe('fast everyday Gemini chat (1.5.1)', () => {
  it('asks the fastest live Flash once, with minimal thinking', async () => {
    const { fn, calls } = makeFetch(() =>
      json({ candidates: [{ content: { parts: [{ text: GOOD }] } }] }),
    )
    const a = await askGemini('질문', [], 'AIza', GEMINI_CHAT_MODEL, fn, NOW)
    // The name the shut-down 2.5 Flash now routes to, so no 404 comes first.
    expect(GEMINI_CHAT_MODEL).toBe('gemini-3.5-flash-lite')
    expect(a.model).toBe('gemini-3.5-flash-lite')
    expect(calls).toHaveLength(1)
    const cfg = bodyOf(calls[0].init).generationConfig as { thinkingConfig?: unknown }
    expect(cfg.thinkingConfig).toEqual({ thinkingLevel: 'minimal' })
  })

  it('keeps the ladder fast first and the strong Flash last', () => {
    expect(GEMINI_CHAT_CURRENT).toEqual([
      'gemini-3.5-flash-lite',
      'gemini-flash-latest',
      'gemini-3.8-flash',
    ])
    expect(geminiChatModels(GEMINI_CHAT_MODEL)).toEqual([
      'gemini-3.5-flash-lite',
      'gemini-flash-latest',
      'gemini-3.8-flash',
      GEMINI_CHAT_LITE,
    ])
    // A wearer's own strong pick is asked first, the rest of the ladder after it.
    expect(geminiChatModels('gemini-3.8-flash')[0]).toBe('gemini-3.8-flash')
    expect(geminiChatModels('')).toEqual(geminiChatModels(GEMINI_CHAT_MODEL))
  })

  it('never sends minimal thinking to a model that refuses it', () => {
    expect(geminiChatThinkingConfig('gemini-3.5-flash-lite')).toEqual({ thinkingLevel: 'minimal' })
    // 3.8 Flash answers 400 to `minimal`, so its lowest usable level is `low`.
    expect(geminiChatThinkingConfig('gemini-3.8-flash')).toEqual({ thinkingLevel: 'low' })
    expect(geminiChatThinkingConfig('gemini-flash-latest')).toEqual({ thinkingLevel: 'low' })
    expect(geminiChatThinkingConfig('gemini-2.5-flash-lite')).toEqual({ thinkingBudget: 0 })
    expect(geminiChatThinkingAttempts('gemini-3.5-flash-lite')).toEqual([{ thinkingLevel: 'minimal' }, null])
    expect(geminiChatThinkingAttempts('unknown-model')).toEqual([null])
  })

  it('asks again without the thinking config when the model refuses it', async () => {
    const { fn, calls } = makeFetch((_url, init) => {
      const cfg = bodyOf(init).generationConfig as { thinkingConfig?: unknown }
      return cfg?.thinkingConfig
        ? json({ error: { message: 'Thinking level is unsupported: MINIMAL' } }, 400)
        : json({ candidates: [{ content: { parts: [{ text: GOOD }] } }] })
    })
    const a = await askGemini('질문', [], 'AIza', 'gemini-3.8-flash', fn, NOW)
    expect(a.model).toBe('gemini-3.8-flash')
    expect(calls).toHaveLength(2)
    expect((bodyOf(calls[1].init).generationConfig as { thinkingConfig?: unknown }).thinkingConfig).toBeUndefined()
  })

  it('keeps search grounding on the searched route (1.5.1)', async () => {
    const { fn, calls } = makeFetch(() =>
      json({ candidates: [{ content: { parts: [{ text: GOOD }] } }] }),
    )
    const a = await askGemini('오늘 뉴스', [], 'AIza', GEMINI_CHAT_MODEL, fn, NOW, { search: true })
    expect(a.searched).toBe(true)
    expect(bodyOf(calls[0].init).tools).toEqual([GEMINI_SEARCH_TOOL])
    expect((bodyOf(calls[0].init).generationConfig as { thinkingConfig?: unknown }).thinkingConfig).toEqual({
      thinkingLevel: 'minimal',
    })
  })

  it('remembers the name that answered and asks it first next time', async () => {
    const urls: string[] = []
    const { fn } = makeFetch((url) => {
      urls.push(String(url))
      return url.includes('gemini-3.5-flash-lite')
        ? json({ error: { message: 'not found' } }, 404)
        : json({ candidates: [{ content: { parts: [{ text: GOOD }] } }] })
    })
    const first = await askGemini('질문', [], 'AIza', GEMINI_CHAT_MODEL, fn, NOW)
    expect(first.model).toBe('gemini-flash-latest')
    expect(urls).toHaveLength(2)
    urls.length = 0
    const second = await askGemini('두 번째', [], 'AIza', GEMINI_CHAT_MODEL, fn, NOW)
    expect(second.model).toBe('gemini-flash-latest')
    expect(urls).toHaveLength(1)
  })

  it('stops at a wrong key instead of walking the ladder', async () => {
    const { fn, calls } = makeFetch(() => json({ error: { message: 'API key not valid' } }, 401))
    await expect(askGemini('질문', [], 'bad', GEMINI_CHAT_MODEL, fn, NOW)).rejects.toMatchObject({ fatal: true })
    expect(calls).toHaveLength(1)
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

describe('real-time search (Gemini Google Search)', () => {
  it('knows which questions need today rather than memory', () => {
    for (const q of [
      '내일 다낭 날씨 어때?',
      '지금 환율 얼마야?',
      '오늘 뉴스 알려 줘',
      '지금 코스피 어때',
      '이 식당 문 여는 시간 알려 줘',
      "what's the weather tomorrow in Da Nang?",
    ]) {
      expect(looksRealTime(q)).toBe(true)
    }
    for (const q of ['모나리자 누가 그렸어?', '베트남어로 고마워는 뭐야', '이 약 성분 설명해 줘']) {
      expect(looksRealTime(q)).toBe(false)
    }
  })

  it('attaches the search tool only when asked', () => {
    const plain = buildGeminiRequest('질문', [], NOW) as { tools?: unknown }
    expect(plain.tools).toBeUndefined()
    const searched = buildGeminiRequest('질문', [], NOW, { search: true }) as {
      tools?: unknown
    }
    expect(searched.tools).toEqual([GEMINI_SEARCH_TOOL])
  })

  it('marks an answer that came from the search', async () => {
    const { fn, calls } = makeFetch(() =>
      json({ candidates: [{ content: { parts: [{ text: GOOD }] } }] }),
    )
    const a = await askGemini('내일 다낭 날씨', [], 'AIza', 'gemini-2.5-flash', fn, NOW, {
      search: true,
    })
    expect(a.searched).toBe(true)
    expect(bodyOf(calls[0].init).tools).toEqual([GEMINI_SEARCH_TOOL])
  })

  it('drops the tool and still answers when the model refuses it', async () => {
    let n = 0
    const { fn, calls } = makeFetch(() => {
      n++
      if (n === 1) {
        return json({ error: { message: 'Unknown name "tools": Cannot find field.' } }, 400)
      }
      return json({ candidates: [{ content: { parts: [{ text: GOOD }] } }] })
    })
    const a = await askGemini('내일 다낭 날씨', [], 'AIza', 'gemini-2.5-flash', fn, NOW, {
      search: true,
    })
    expect(a.searched).toBe(false)
    expect(calls).toHaveLength(2)
    expect(bodyOf(calls[1].init).tools).toBeUndefined()
  })

  it('starts a real-time question on Gemini with search, not on Groq', async () => {
    const { fn, calls } = makeFetch((url) =>
      url.includes('generativelanguage')
        ? json({ candidates: [{ content: { parts: [{ text: GOOD }] } }] })
        : chat(GOOD),
    )
    const r = await askQuestion(
      '지금 환율 얼마야?',
      [],
      { ...DEFAULT_SETTINGS, groqKey: 'gsk', geminiKey: 'AIza' },
      fn,
      NOW,
    )
    expect(r.provider).toBe('gemini')
    expect(r.searched).toBe(true)
    expect(calls[0].url).toContain('generativelanguage')
    expect(bodyOf(calls[0].init).tools).toEqual([GEMINI_SEARCH_TOOL])
  })

  it('keeps ordinary chat on Groq and out of Gemini', async () => {
    const { fn, calls } = makeFetch(() => chat(GOOD))
    const r = await askQuestion(
      '재밌는 얘기 하나 해 줘',
      [],
      { ...DEFAULT_SETTINGS, groqKey: 'gsk', geminiKey: 'AIza' },
      fn,
      NOW,
    )
    expect(r.provider).toBe('groq')
    expect(r.searched).toBeFalsy()
    expect(calls).toHaveLength(1)
    expect(calls[0].url).toContain('api.groq.com')
  })

  it('looks up a curiosity question instead of answering from memory (1.2.0)', async () => {
    // "누가·언제·얼마" is a fact the model may remember wrong: the search route
    // goes first, exactly as it does for the weather.
    const { fn, calls } = makeFetch((url) =>
      url.includes('generativelanguage')
        ? json({ candidates: [{ content: { parts: [{ text: GOOD }] } }] })
        : chat(GOOD),
    )
    const r = await askQuestion(
      '모나리자 누가 그렸어?',
      [],
      { ...DEFAULT_SETTINGS, groqKey: 'gsk', geminiKey: 'AIza' },
      fn,
      NOW,
    )
    expect(r.provider).toBe('gemini')
    expect(r.searched).toBe(true)
    expect(calls[0].url).toContain('generativelanguage')
    expect(bodyOf(calls[0].init).tools).toEqual([GEMINI_SEARCH_TOOL])
  })

  it('still answers whenever the search route is blocked in Vietnam', async () => {
    const { fn } = makeFetch((url) =>
      url.includes('generativelanguage')
        ? json({ error: { message: 'User location is not supported for the API use.' } }, 400)
        : chat(GOOD),
    )
    const r = await askQuestion(
      '지금 환율 얼마야?',
      [],
      { ...DEFAULT_SETTINGS, groqKey: 'gsk', geminiKey: 'AIza' },
      fn,
      NOW,
    )
    expect(r.provider).toBe('groq')
    expect(r.headline).toContain('선선')
  })

  it('never touches Gemini with only a Groq key', async () => {
    const { fn, calls } = makeFetch(() => chat(GOOD))
    const r = await askQuestion('오늘 뉴스 알려 줘', [], { ...DEFAULT_SETTINGS, groqKey: 'gsk' }, fn, NOW)
    expect(r.provider).toBe('groq')
    expect(calls.every((c) => c.url.includes('api.groq.com'))).toBe(true)
  })

  it('honours the 실시간 검색 switch being off', async () => {
    const { fn, calls } = makeFetch(() => chat(GOOD))
    const r = await askQuestion(
      '내일 다낭 날씨 어때?',
      [],
      { ...DEFAULT_SETTINGS, groqKey: 'gsk', geminiKey: 'AIza', web: false },
      fn,
      NOW,
    )
    expect(r.provider).toBe('groq')
    expect(calls[0].url).toContain('api.groq.com')
  })
})

describe('weather without Gemini (1.0.4)', () => {
  beforeEach(() => clearWeatherCache())
  const GEO = {
    results: [{ name: '다낭', latitude: 16.06778, longitude: 108.22083, timezone: 'Asia/Ho_Chi_Minh' }],
  }
  const FORECAST = {
    current: {
      time: '2026-12-13T09:15',
      temperature_2m: 27.5,
      relative_fhumidity_2m: 80,
      relative_humidity_2m: 80,
      apparent_temperature: 32.8,
      is_day: 1,
      precipitation: 0,
      weather_code: 1,
      wind_speed_10m: 3.8,
    },
    daily: {
      time: ['2026-12-13', '2026-12-14', '2026-12-15'],
      weather_code: [51, 80, 53],
      temperature_2m_max: [29.6, 27.9, 28.0],
      temperature_2m_min: [24.1, 23.8, 24.6],
      precipitation_probability_max: [29, 71, 75],
      precipitation_sum: [0.4, 5.2, 4.5],
    },
  }

  /** Open-Meteo answers; every model provider is down with a 429. */
  function weatherOnly() {
    return makeFetch((url) => {
      if (url.includes('geocoding-api.open-meteo.com')) return json(GEO)
      if (url.includes('api.open-meteo.com/v1/forecast')) return json(FORECAST)
      return json({ error: { message: 'rate limit reached' } }, 429)
    })
  }

  it('answers 다낭 날씨 from Open-Meteo alone when both engines are out of quota', async () => {
    const { fn, calls } = weatherOnly()
    const r = await askQuestion(
      '내일 다낭 날씨 어때?',
      [],
      { ...DEFAULT_SETTINGS, groqKey: 'gsk', geminiKey: 'AIza' },
      fn,
      NOW,
    )
    expect(r.provider).toBe('open-meteo')
    expect(r.model).toBe('Open-Meteo')
    expect(r.searched).toBeFalsy()
    expect(r.headline).toContain('다낭')
    expect(r.headline).toContain('28')
    expect(narrationFor(r)).toContain('비 올 확률은 29%예요')
    // No model was asked at all.
    expect(calls.every((c) => c.url.includes('open-meteo.com'))).toBe(true)
  })

  it('answers a weather question on an install with no key at all', async () => {
    const { fn } = weatherOnly()
    const r = await askQuestion('단항 날씨', [], DEFAULT_SETTINGS, fn, NOW)
    expect(r.provider).toBe('open-meteo')
    // Whisper's "단항" is the wearer's "다낭".
    expect(r.headline).toContain('다낭')
  })

  it('keeps a misheard place on the free weather route (1.0.5)', async () => {
    const { fn } = weatherOnly()
    // "오늘 단학 날씨 어때" is what Whisper wrote for "오늘 다낭 날씨 어때".
    const r = await askQuestion('오늘 단학 날씨 어때', [], DEFAULT_SETTINGS, fn, NOW)
    expect(r.provider).toBe('open-meteo')
    expect(r.headline).toContain('다낭')
    expect(r.headline).toContain('28')
  })

  it('answers about the home city when the geocoder has never heard the word (1.0.5)', async () => {
    // The geocoder knows the last-resort city (광주) but not the misheard word, and
    // the only key on the phone is out of quota: the question must still get a
    // forecast. 1.4.3 moved that city from the trip (다낭) to home.
    const { fn } = makeFetch((url) => {
      if (url.includes('geocoding-api.open-meteo.com')) {
        return url.includes('name=Seoul') ? json(GEO) : json({ generationtime_ms: 0.1 })
      }
      if (url.includes('api.open-meteo.com/v1/forecast')) return json(FORECAST)
      return json({ error: { message: 'rate limit reached' } }, 429)
    })
    const r = await askQuestion('오늘 단하 날씨 어때', [], { ...DEFAULT_SETTINGS, groqKey: 'gsk' }, fn, NOW)
    expect(r.provider).toBe('open-meteo')
    expect(r.headline).toContain('서울')
    expect(narrationFor(r)).toContain('비 올 확률은 29%예요')
  })

  it('never says it cannot check the weather once Open-Meteo answered', async () => {
    const { fn } = weatherOnly()
    for (const q of ['다낭 날씨 어때', '오늘 비 와?', '내일 우산 필요해?', '부산 날씨']) {
      const r = await askQuestion(q, [], { ...DEFAULT_SETTINGS, groqKey: 'gsk' }, fn, NOW)
      expect(r.provider).toBe('open-meteo')
      for (const text of [r.headline, ...r.lines, r.detail]) {
        expect(text).not.toMatch(/확인할 수 없|알 수 없|못 찾/)
      }
    }
  })

  it('falls back to the model when Open-Meteo itself fails', async () => {
    const { fn } = makeFetch((url) =>
      url.includes('open-meteo.com')
        ? json({ error: true }, 500)
        : url.includes('api.groq.com')
          ? chat(GOOD)
          : json({ error: { message: 'nope' } }, 500),
    )
    const r = await askQuestion('다낭 날씨', [], { ...DEFAULT_SETTINGS, groqKey: 'gsk' }, fn, NOW)
    expect(r.provider).toBe('groq')
  })

  it('leaves the weather to the model when the 실시간 switch is off', async () => {
    const { fn, calls } = makeFetch(() => chat(GOOD))
    const r = await askQuestion(
      '다낭 날씨',
      [],
      { ...DEFAULT_SETTINGS, groqKey: 'gsk', web: false },
      fn,
      NOW,
    )
    expect(r.provider).toBe('groq')
    expect(calls.every((c) => c.url.includes('api.groq.com'))).toBe(true)
  })

  it('labels the weather answer as the free route', () => {
    expect(
      answerMeta({ provider: 'open-meteo', model: 'Open-Meteo', headline: '', lines: [], detail: '' }),
    ).toBe('무료 날씨 · Open-Meteo')
    expect(
      answerMeta({ provider: 'gemini', model: 'gemini-2.5-flash', searched: true, headline: '', lines: [], detail: '' }),
    ).toBe('Gemini · gemini-2.5-flash · 웹 검색')
    expect(
      answerMeta({ provider: 'groq', model: 'openai/gpt-oss-120b', headline: '', lines: [], detail: '' }),
    ).toBe('Groq · openai/gpt-oss-120b')
  })
})

describe('out of Gemini quota (1.0.4)', () => {
  beforeEach(() => {
    resetGroqSearchProbe()
    clearWeatherCache()
  })
  it('retries on the light model, which keeps its own free allowance', async () => {
    const { fn, calls } = makeFetch((url) =>
      url.includes('gemini-2.5-flash-lite')
        ? json({ candidates: [{ content: { parts: [{ text: GOOD }] } }] })
        : json({ error: { message: 'You exceeded your current quota' } }, 429),
    )
    const a = await askGemini('오늘 뉴스 알려 줘', [], 'AIza', GEMINI_CHAT_MODEL, fn, NOW, {
      search: true,
    })
    expect(a.model).toBe(GEMINI_CHAT_LITE)
    expect(a.searched).toBe(true)
    // Every live name was out of quota before the 2.5 Lite answered (1.5.1).
    expect(calls).toHaveLength(4)
    expect(calls.map((c) => c.url.includes('flash-lite'))).toEqual([true, false, false, true])
  })

  it('reports the quota when the light model is out too', async () => {
    const { fn } = makeFetch(() => json({ error: { message: 'quota' } }, 429))
    await expect(
      askGemini('오늘 뉴스', [], 'AIza', 'gemini-2.5-flash', fn, NOW),
    ).rejects.toMatchObject({ rateLimited: true })
  })

  it('does not retry the light model after a region block', async () => {
    const { fn, calls } = makeFetch(() =>
      json({ error: { message: 'User location is not supported for the API use.' } }, 400),
    )
    await expect(askGemini('오늘 뉴스', [], 'AIza', 'gemini-2.5-flash', fn, NOW)).rejects.toThrow(/베트남/)
    expect(calls).toHaveLength(1)
  })

  it('asks Groq’s own web-search model before plain Groq', async () => {
    const { fn, calls } = makeFetch((url) => {
      if (url.includes('generativelanguage')) return json({ error: { message: 'quota' } }, 429)
      return chat(GOOD)
    })
    const r = await askQuestion(
      '오늘 환율 얼마야?',
      [],
      { ...DEFAULT_SETTINGS, groqKey: 'gsk', geminiKey: 'AIza' },
      fn,
      NOW,
    )
    expect(r.provider).toBe('groq')
    expect(r.searched).toBe(true)
    expect(r.model).toBe(GROQ_SEARCH_MODELS[0])
    const sent = calls.map((c) => bodyOf(c.init)).find((b) => String(b.model).includes('compound'))
    expect((sent?.messages as { content: string }[])[0].content).toContain('look things up on Google')
  })

  it('falls back to plain Groq when the account has no compound model', async () => {
    const { fn, calls } = makeFetch((url, init) => {
      if (url.includes('generativelanguage')) return json({ error: { message: 'quota' } }, 429)
      if (String(bodyOf(init).model).includes('compound')) {
        return json({ error: { message: 'model_not_found' } }, 404)
      }
      return chat(GOOD)
    })
    const r = await askQuestion(
      '오늘 환율 얼마야?',
      [],
      { ...DEFAULT_SETTINGS, groqKey: 'gsk', geminiKey: 'AIza' },
      fn,
      NOW,
    )
    expect(r.provider).toBe('groq')
    expect(r.searched).toBeFalsy()
    expect(r.model).toBe(GROQ_CHAT_MODEL)
    // Every compound name was tried once, then the plain model answered.
    const tried = calls.map((c) => String(bodyOf(c.init).model)).filter((m) => m.includes('compound'))
    expect(tried).toEqual([...GROQ_SEARCH_MODELS])
  })

  it('never picks a compound model for an ordinary answer', () => {
    const ranked = rankChatModels(['groq/compound-mini', 'groq/compound', 'openai/gpt-oss-120b'])
    expect(ranked).toEqual(['openai/gpt-oss-120b'])
  })

  it('answers a search question on Groq search alone', async () => {
    const { fn } = makeFetch(() => chat(GOOD))
    const a = await askGroqSearch('오늘 환율', [], 'gsk', fn, NOW)
    expect(a.model).toBe(GROQ_SEARCH_MODELS[0])
    expect(a.headline).toContain('선선')
  })
})

describe('local questions and the wearer’s location (1.1.2)', () => {
  const HERE = { lat: 16.0544, lon: 108.2472, label: '다낭 미케비치', source: 'gps' as const, updatedAt: NOW.getTime() }

  it('counts a place question as one that needs looking up', () => {
    for (const q of [
      '근처 쌀국수 맛집 알려줘',
      '여기서 가까운 카페 있어?',
      '다낭 호텔 추천해 줘',
      '약국 어디야',
      'pho near me',
    ]) {
      expect(looksLocal(q)).toBe(true)
      expect(looksRealTime(q)).toBe(true)
    }
    // Ordinary questions stay ordinary: no search, no location.
    for (const q of ['모나리자 누가 그렸어?', '베트남어로 고마워는 뭐야', '이 약 성분 설명해 줘']) {
      expect(looksLocal(q)).toBe(false)
    }
  })

  it('puts the coordinates and the neighbourhood in the system prompt', () => {
    const prompt = buildSystemPrompt(NOW, { location: HERE, local: true })
    expect(prompt).toContain('16.0544, 108.2472')
    expect(prompt).toContain('다낭 미케비치')
    expect(prompt).toContain("the phone's GPS")
    expect(prompt).not.toContain('You cannot see the wearer\'s location')
  })

  it('sends the location with a Groq and a Gemini request', () => {
    const groq = buildGroqRequest('근처 맛집', [], GROQ_CHAT_MODEL, NOW, 'max_completion_tokens', { location: HERE }) as {
      messages: { role: string; content: string }[]
    }
    expect(groq.messages[0].content).toContain('16.0544, 108.2472')
    const gemini = buildGeminiRequest('근처 맛집', [], NOW, { location: HERE }) as {
      systemInstruction: { parts: { text: string }[] }
    }
    expect(gemini.systemInstruction.parts[0].text).toContain('다낭 미케비치')
  })

  it('asks for the neighbourhood when a local question has no fix — and only then', () => {
    const local = buildSystemPrompt(NOW, { local: true })
    expect(local).toContain('You cannot see the wearer\'s location')
    // 1.4.3: the example is no longer a beach in Da Nang — nothing is assumed.
    expect(local).toContain('시청 근처')
    expect(local).not.toContain('Da Nang')
    expect(buildSystemPrompt(NOW)).not.toContain('You cannot see the wearer\'s location')
    // A stale fix is not "here" either.
    const stale = { ...HERE, updatedAt: NOW.getTime() - 7 * 3600_000 }
    expect(buildSystemPrompt(NOW, { location: stale, local: true })).toContain('You cannot see the wearer\'s location')
  })

  it('sends the location to the model that answers the question', async () => {
    const { fn, calls } = makeFetch(() => chat(GOOD))
    await askQuestion('근처 쌀국수 맛집', [], { ...DEFAULT_SETTINGS, groqKey: 'gsk' }, fn, NOW, HERE)
    const messages = (bodyOf(calls[0].init).messages ?? []) as { role: string; content: string }[]
    expect(messages[0].content).toContain('16.0544, 108.2472')
  })

  it('drops a fix the wearer has walked away from', async () => {
    const { fn, calls } = makeFetch(() => chat(GOOD))
    const stale = { ...HERE, updatedAt: NOW.getTime() - 7 * 3600_000 }
    await askQuestion('안녕', [], { ...DEFAULT_SETTINGS, groqKey: 'gsk' }, fn, NOW, stale)
    const messages = (bodyOf(calls[0].init).messages ?? []) as { role: string; content: string }[]
    expect(messages[0].content).not.toContain('16.0544, 108.2472')
  })
})

describe('places under an answer and the 길찾기 button (1.1.3)', () => {
  const HERE = { lat: 16.0547, lon: 108.2444, label: '다낭 미케비치', source: 'gps' as const, updatedAt: NOW.getTime() }
  const LOCAL = `[요약] 미케비치 쌀국수는 두 곳이 좋아요
[핵심]
Bánh mì Phượng은 줄이 길어요
Mì Quảng Bà Mua는 현지인이 많아요
둘 다 걸어갈 만해요
[본문] 아침 일찍 가면 덜 붐벼요. 둘 다 미케비치에서 걸어갈 거리예요.`

  it('asks for the [장소] block only when the question is about places', () => {
    expect(buildSystemPrompt(NOW, { local: true })).toContain('[장소]')
    expect(buildSystemPrompt(NOW, { local: true })).toContain('길찾기')
    expect(buildSystemPrompt(NOW)).not.toContain('[장소]')
  })

  it('reads the block into places and keeps it off the lens', () => {
    const raw = `${LOCAL}
[장소]
Bánh mì Phượng | Bánh mì Phượng Đà Nẵng
Mì Quảng Bà Mua`
    const answer = parseAnswer(raw)
    expect(answer.headline).toBe('미케비치 쌀국수는 두 곳이 좋아요')
    expect(answer.lines).toEqual([
      'Bánh mì Phượng은 줄이 길어요',
      'Mì Quảng Bà Mua는 현지인이 많아요',
      '둘 다 걸어갈 만해요',
    ])
    expect(answer.detail).not.toContain('[장소]')
    expect(answer.detail).not.toContain('Đà Nẵng')
    expect(answer.places).toEqual([
      { name: 'Bánh mì Phượng', query: 'Bánh mì Phượng Đà Nẵng' },
      { name: 'Mì Quảng Bà Mua' },
    ])
  })

  it('drops a [장소] block that holds no real place', () => {
    const answer = parseAnswer(`[요약] 두 곳이 좋아요
[본문] 아침 일찍 가면 덜 붐벼요.
[장소]
가격은 조금 비싸요`)
    expect(answer.places).toBeUndefined()
    expect(answer.detail).toBe('아침 일찍 가면 덜 붐벼요.')
    expect(answer.detail).not.toContain('장소')
  })

  it('reads a places array from a model that answered in JSON', () => {
    const answer = parseAnswer(
      '{"요약":"두 곳이 좋아요","places":[{"name":"Bánh mì Phượng","query":"Bánh mì Phượng Đà Nẵng"},{"name":"포 반"}]}',
    )
    expect(answer.places?.map((p) => p.name)).toEqual(['Bánh mì Phượng', '포 반'])
  })

  it('gives a local answer buttons from its own lines when the block is missing', async () => {
    const { fn } = makeFetch(() => chat(LOCAL))
    const answer = await askQuestion(
      '근처 쌀국수 맛집 알려줘',
      [],
      { ...DEFAULT_SETTINGS, groqKey: 'gsk', web: false },
      fn,
      NOW,
      HERE,
    )
    // Every line is advice ("…어요"), so no shop is read out of it.
    expect(answer.places).toBeUndefined()
  })

  it('turns a named place into a button, and leaves a weather answer alone', async () => {
    const named = `[요약] 두 곳이 좋아요
[핵심]
Bánh mì Phượng · 300m
Mì Quảng Bà Mua · 1.2km
둘 다 걸어갈 만해요
[본문] 아침 일찍 가면 덜 붐벼요.`
    const places = makeFetch(() => chat(named))
    const local = await askQuestion(
      '근처 쌀국수 맛집 알려줘',
      [],
      { ...DEFAULT_SETTINGS, groqKey: 'gsk', web: false },
      places.fn,
      NOW,
      HERE,
    )
    expect(local.places?.map((p) => p.name)).toEqual(['Bánh mì Phượng', 'Mì Quảng Bà Mua'])

    // An ordinary answer — no local question, no distance or rating — stays
    // button-free even though a place is named in it.
    const ordinary = await askQuestion(
      '모나리자 누가 그렸어?',
      [],
      { ...DEFAULT_SETTINGS, groqKey: 'gsk', web: false },
      makeFetch(() => chat('Gilroy가 그렸어요')).fn,
      NOW,
      HERE,
    )
    expect(ordinary.places).toBeUndefined()
  })
})

// ── 1.2.3: the wearer's own stocks ──────────────────────────────────────────
// "주식, 시세" in Vietnam used to be answered with "실시간 주식 시세는 확인이
// 어려워요" — Gemini's search is blocked there, Groq's web search failed — while
// the prices of the stocks the wearer had typed into the dashboard were one free
// relay request away. These are that path.
const STOCK_QUOTES = [
  { symbol: '005930.KS', label: '삼성전자', currency: 'KRW', price: 175900, changePercent: -5.9, ok: true },
  { symbol: '^GSPC', label: 'S&P500', currency: 'USD', price: 7301.33, changePercent: 1.46, ok: true },
  { symbol: 'NVDA', label: '엔비디아', currency: 'USD', price: 135.2, changePercent: 0.4, ok: true },
  { symbol: '^KS11', label: '코스피', currency: 'KRW', price: 2480.54, changePercent: 0.3, ok: true },
]

function quotesBody(quotes = STOCK_QUOTES, updatedAt = '2026-12-13T03:00:00Z'): Response {
  return json({ ok: true, quotes, fx: { usdKrw: 1325 }, updatedAt })
}

const STOCK_ANSWER = `[요약] 삼성전자 175,900원 ▼5.9%\n[핵심]\n삼성전자는 175,900원이에요\nS&P500은 7,301.33입니다\n[본문] 삼성전자는 지금 175,900원으로 어제보다 5.9% 내렸어요.`

const isRelay = (url: string) => url.includes('txdenton.vercel.app')

describe('the wearer’s own stocks in an answer (1.2.3)', () => {
  it('answers 주식 시세 from the dashboard list without a search agent', async () => {
    const { fn, calls } = makeFetch((url) => (isRelay(url) ? quotesBody() : chat(STOCK_ANSWER)))
    const r = await askQuestion(
      '주식, 시세',
      [],
      { ...DEFAULT_SETTINGS, groqKey: 'gsk', geminiKey: 'AIza' },
      fn,
      NOW,
    )
    // The relay was asked for the quotes, then one plain Groq call answered.
    expect(calls[0].url).toContain('action=quote')
    expect(calls).toHaveLength(2)
    expect(calls[1].url).toContain('api.groq.com')
    const body = bodyOf(calls[1].init) as { messages: { content: string }[] }
    expect(body.messages[0].content).toContain('[LIVE] 내 종목 시세')
    expect(body.messages[0].content).toContain('삼성전자 (005930.KS): 175,900원 ▼5.9%')
    expect(r.provider).toBe('groq')
    expect(r.liveQuotes).toBe(true)
    expect(r.headline).toContain('175,900')
  })

  it('never sends Gemini a search tool for a question the quotes already answer', async () => {
    const { fn, calls } = makeFetch((url) =>
      isRelay(url)
        ? quotesBody()
        : json({ candidates: [{ content: { parts: [{ text: STOCK_ANSWER }] } }] }),
    )
    const r = await askQuestion(
      '내 종목 시세 알려 줘',
      [],
      { ...DEFAULT_SETTINGS, geminiKey: 'AIza' },
      fn,
      NOW,
    )
    expect(r.provider).toBe('gemini')
    expect(r.searched).toBe(false)
    const body = bodyOf(calls[1].init)
    expect(body.tools).toBeUndefined()
    expect(JSON.stringify(body)).toContain('[LIVE]')
  })

  it('replaces a refusal with the numbers it was handed', async () => {
    // Exactly what the model said in Vietnam before 1.2.3.
    const refusal = '[요약] 실시간 주식 시세는 확인이 어려워요\n[핵심]\n지금은 확인이 어려워요\n[본문] 실시간 시세는 확인이 어려워요.'
    const { fn } = makeFetch((url) => (isRelay(url) ? quotesBody() : chat(refusal)))
    const r = await askQuestion('주식, 시세', [], { ...DEFAULT_SETTINGS, groqKey: 'gsk' }, fn, NOW)
    expect(r.provider).toBe('groq')
    expect(r.headline).toBe('4종목 · 삼성전자 ▼5.9%')
    expect(r.lines.join(' ')).toContain('175,900원')
    expect(r.headline).not.toContain('어려')
  })

  it('answers from the relay alone when every model is out of quota', async () => {
    const { fn } = makeFetch((url) =>
      isRelay(url) ? quotesBody() : json({ error: { message: 'rate limit' } }, 429),
    )
    const r = await askQuestion(
      '삼성전자 주가 어때',
      [],
      { ...DEFAULT_SETTINGS, groqKey: 'gsk', geminiKey: 'AIza' },
      fn,
      NOW,
    )
    expect(r.provider).toBe('relay')
    expect(r.headline).toBe('삼성전자 175,900원 ▼5.9%')
    expect(answerMeta(r)).toBe('내 종목 시세 · 중계 서버')
  })

  it('reuses the dashboard’s snapshot instead of asking the relay again', async () => {
    const { fn, calls } = makeFetch(() => chat(STOCK_ANSWER))
    const r = await askQuestion(
      '내 종목 시세',
      [],
      { ...DEFAULT_SETTINGS, groqKey: 'gsk' },
      fn,
      new Date('2026-12-13T03:00:30Z'),
      null,
      {
        snapshot: { quotes: STOCK_QUOTES.map((q) => ({ ...q, name: null })), fx: null, updatedAt: '2026-12-13T03:00:00Z' },
        refresh: async () => null,
      },
    )
    expect(calls.some((c) => isRelay(c.url))).toBe(false)
    expect(r.liveQuotes).toBe(true)
  })

  it('still searches a stock the wearer does not have, with their list beside it', async () => {
    const { fn, calls } = makeFetch((url) =>
      isRelay(url)
        ? quotesBody()
        : json({ candidates: [{ content: { parts: [{ text: GOOD }] } }] }),
    )
    const r = await askQuestion(
      '테슬라 주가 어때',
      [],
      { ...DEFAULT_SETTINGS, groqKey: 'gsk', geminiKey: 'AIza' },
      fn,
      NOW,
    )
    // Gemini's search still goes first for the stock it does not hold…
    expect(r.provider).toBe('gemini')
    expect(bodyOf(calls[1].init).tools).toEqual([GEMINI_SEARCH_TOOL])
    // …and the dashboard list rides along, so it can say what it does have.
    expect(JSON.stringify(bodyOf(calls[1].init))).toContain('삼성전자 (005930.KS)')
  })

  it('leaves an ordinary question alone', async () => {
    const { fn, calls } = makeFetch(() => chat(GOOD))
    const r = await askQuestion('재밌는 얘기 해 줘', [], { ...DEFAULT_SETTINGS, groqKey: 'gsk' }, fn, NOW)
    expect(r.provider).toBe('groq')
    expect(calls).toHaveLength(1)
    expect(calls.some((c) => isRelay(c.url))).toBe(false)
    expect(r.liveQuotes).toBeUndefined()
  })

  it('respects the 실시간 검색 switch being off', async () => {
    const { fn, calls } = makeFetch(() => chat(STOCK_ANSWER))
    await askQuestion('주식 시세', [], { ...DEFAULT_SETTINGS, groqKey: 'gsk', web: false }, fn, NOW)
    expect(calls.some((c) => isRelay(c.url))).toBe(false)
  })

  it('keeps the refusal when the relay has nothing either', async () => {
    const refusal = '[요약] 실시간 주식 시세는 확인이 어려워요\n[핵심]\n지금은 확인이 어려워요\n[본문] 실시간 시세는 확인이 어려워요.'
    const { fn } = makeFetch((url) =>
      isRelay(url) ? json({ ok: false }, 500) : chat(refusal),
    )
    const r = await askQuestion('주식 시세', [], { ...DEFAULT_SETTINGS, groqKey: 'gsk' }, fn, NOW)
    // The model's answer stands as before: there were no numbers to correct it with.
    expect(r.headline).toContain('어려')
    expect(r.liveQuotes).toBeUndefined()
  })

  it('labels a quote-based answer as the relay’s', () => {
    expect(answerMeta({ provider: 'relay', model: 'x', headline: '', lines: [], detail: '' })).toBe(
      '내 종목 시세 · 중계 서버',
    )
    expect(
      answerMeta({ provider: 'groq', model: 'openai/gpt-oss-120b', liveQuotes: true, headline: '', lines: [], detail: '' }),
    ).toBe('Groq · openai/gpt-oss-120b · 내 종목 시세')
  })
})

describe('a market the wearer does not hold (1.2.3)', () => {
  it('keeps 금 시세 on the search route instead of answering with their stocks', async () => {
    const { fn, calls } = makeFetch((url) =>
      isRelay(url)
        ? quotesBody()
        : json({ candidates: [{ content: { parts: [{ text: GOOD }] } }] }),
    )
    const r = await askQuestion(
      '금 시세 어때',
      [],
      { ...DEFAULT_SETTINGS, groqKey: 'gsk', geminiKey: 'AIza' },
      fn,
      NOW,
    )
    // Someone else's number is not in the list: search, never the dashboard.
    expect(r.provider).toBe('gemini')
    expect(r.liveQuotes).toBeUndefined()
    expect(bodyOf(calls[1].init).tools).toEqual([GEMINI_SEARCH_TOOL])
  })

  it('does not dress a gold question in the dashboard answer when every model fails', async () => {
    const { fn } = makeFetch((url) =>
      isRelay(url) ? quotesBody() : json({ error: { message: 'rate limit' } }, 429),
    )
    await expect(
      askQuestion('금 시세 어때', [], { ...DEFAULT_SETTINGS, groqKey: 'gsk' }, fn, NOW),
    ).rejects.toThrow(/한도/)
  })
})
