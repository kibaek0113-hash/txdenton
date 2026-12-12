import { describe, expect, it } from 'vitest'
import {
  Conversation,
  MAX_CONTEXT_CHARS,
  MAX_CONTEXT_TURNS,
  MAX_KEPT,
  clampTurn,
  contextMessages,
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
