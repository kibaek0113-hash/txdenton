import { describe, expect, it } from 'vitest'
import {
  Conversation,
  MAX_CONTEXT_CHARS,
  MAX_CONTEXT_TURNS,
  MAX_KEPT,
  clampTurn,
  contextMessages,
  isTurn,
  parseTurns,
  sanitizeTurns,
  serializeTurns,
} from '../src/conversation'

describe('Conversation', () => {
  it('keeps the question and the answer in order', () => {
    const c = new Conversation()
    expect(c.isEmpty).toBe(true)
    c.addUser('다낭 날씨 어때?', 1)
    c.addAssistant('낮에는 더워요.', 2, 'Groq · openai/gpt-oss-120b')
    expect(c.size).toBe(2)
    expect(c.all().map((t) => t.role)).toEqual(['user', 'assistant'])
    expect(c.lastUser()?.text).toBe('다낭 날씨 어때?')
    expect(c.lastAssistant()?.text).toBe('낮에는 더워요.')
    expect(c.lastAssistant()?.meta).toBe('Groq · openai/gpt-oss-120b')
  })

  it('ignores an empty question or answer', () => {
    const c = new Conversation()
    expect(c.addUser('   ')).toBeNull()
    expect(c.addAssistant('')).toBeNull()
    expect(c.size).toBe(0)
  })

  it('hands the newest turns to the model, oldest first', () => {
    const c = new Conversation()
    for (let i = 1; i <= 12; i++) c.addUser(`q${i}`, i)
    const recent = c.recent(MAX_CONTEXT_TURNS)
    expect(recent).toHaveLength(MAX_CONTEXT_TURNS)
    expect(recent[recent.length - 1].text).toBe('q12')
    expect(c.recent(0)).toEqual([])
  })

  it('forgets everything on 새 대화', () => {
    const c = new Conversation()
    c.addUser('q')
    c.addAssistant('a')
    c.clear()
    expect(c.isEmpty).toBe(true)
    expect(c.lastAssistant()).toBeUndefined()
  })

  it('keeps the phone log bounded', () => {
    const c = new Conversation()
    for (let i = 0; i < 60; i++) c.addUser(`q${i}`, i)
    expect(c.size).toBe(MAX_KEPT)
    expect(c.all()[0].text).toBe('q20')
  })
})

describe('saving the conversation (1.0.7)', () => {
  it('writes the turns and reads them back unchanged', () => {
    const c = new Conversation()
    c.addUser('다낭 날씨 어때?', 1)
    c.addAssistant('낮에는 더워요.', 2, 'Groq · openai/gpt-oss-120b')
    const raw = serializeTurns(c.all())
    const restored = new Conversation()
    restored.restore(parseTurns(raw))
    expect(restored.all()).toEqual(c.all())
    expect(restored.lastAssistant()?.meta).toBe('Groq · openai/gpt-oss-120b')
    expect(restored.recent()).toEqual(c.recent())
  })

  it('treats unreadable storage as no history', () => {
    expect(parseTurns('')).toEqual([])
    expect(parseTurns(null)).toEqual([])
    expect(parseTurns(undefined)).toEqual([])
    expect(parseTurns('not json')).toEqual([])
    expect(parseTurns('"a string"')).toEqual([])
    expect(parseTurns('{"role":"user"}')).toEqual([])
  })

  it('drops only the broken entries and keeps the good ones', () => {
    const raw = JSON.stringify([
      { role: 'user', text: '첫 질문', at: 1 },
      null,
      { role: 'system', text: '역할이 이상해요', at: 2 },
      { role: 'assistant', text: '   ', at: 3 },
      { role: 'assistant', text: '답', at: '어제' },
      { role: 'assistant', text: '  좋아요  ', at: 4, meta: 7 },
      { role: 'assistant', text: '두 번째 답', at: 5, meta: ' Groq · m ' },
    ])
    expect(parseTurns(raw)).toEqual([
      { role: 'user', text: '첫 질문', at: 1 },
      { role: 'assistant', text: '좋아요', at: 4 },
      { role: 'assistant', text: '두 번째 답', at: 5, meta: 'Groq · m' },
    ])
  })

  it('keeps at most MAX_KEPT turns, newest last', () => {
    const many = Array.from({ length: MAX_KEPT + 5 }, (_, i) => ({
      role: i % 2 ? 'assistant' : 'user',
      text: `t${i}`,
      at: i,
    }))
    const kept = parseTurns(JSON.stringify(many))
    expect(kept).toHaveLength(MAX_KEPT)
    expect(kept[0].text).toBe('t5')
    expect(kept[kept.length - 1].text).toBe(`t${MAX_KEPT + 4}`)
  })

  it('restores nothing from a non-list, and never throws', () => {
    const c = new Conversation()
    c.addUser('지우지 않을 말', 1)
    c.restore('garbage')
    expect(c.isEmpty).toBe(true)
    c.restore(undefined)
    expect(c.isEmpty).toBe(true)
    expect(sanitizeTurns({ role: 'user' })).toEqual([])
  })

  it('accepts a turn only when it is well formed', () => {
    expect(isTurn({ role: 'user', text: 'q', at: 1 })).toBe(true)
    expect(isTurn({ role: 'user', text: 'q', at: 1, meta: 'm' })).toBe(true)
    expect(isTurn({ role: 'user', text: 'q' })).toBe(false)
    expect(isTurn({ role: 'user', text: '', at: 1 })).toBe(false)
    expect(isTurn({ role: 'system', text: 'q', at: 1 })).toBe(false)
    // A stray meta is dropped by sanitizeTurns, not a reason to lose the text.
    expect(isTurn({ role: 'user', text: 'q', at: 1, meta: 2 })).toBe(true)
    expect(isTurn({ role: 'user', text: 'q', at: Number.NaN })).toBe(false)
    expect(isTurn([])).toBe(false)
    expect(isTurn(null)).toBe(false)
  })
})

describe('contextMessages', () => {
  it('drops an answer that has no question before it', () => {
    const c = new Conversation()
    c.addAssistant('먼저 하던 답', 1)
    c.addUser('그럼 2번은?', 2)
    const msgs = contextMessages(c.all())
    expect(msgs).toHaveLength(1)
    expect(msgs[0]).toEqual({ role: 'user', content: '그럼 2번은?' })
  })

  it('keeps the alternation so a follow-up reads naturally', () => {
    const c = new Conversation()
    c.addUser('다낭 호텔 추천해 줘', 1)
    c.addAssistant('미케비치 쪽이 좋아요.', 2)
    c.addUser('2번은 뭐야?', 3)
    expect(contextMessages(c.all()).map((m) => m.role)).toEqual([
      'user',
      'assistant',
      'user',
    ])
  })

  it('cuts an enormous turn before it goes back to the model', () => {
    const long = '가'.repeat(MAX_CONTEXT_CHARS + 50)
    expect([...clampTurn(long)].length).toBe(MAX_CONTEXT_CHARS + 1)
    expect(clampTurn(long).endsWith('…')).toBe(true)
    expect(clampTurn('  짧아요  ')).toBe('짧아요')
  })
})
