import { describe, expect, it } from 'vitest'
import { DEFAULT_RELAY } from '../src/news'
import {
  DEFAULT_SETTINGS,
  SETTINGS_KEY,
  aiLabel,
  aiProvider,
  clampTtsRate,
  hasSpeechWebhook,
  parseSettings,
} from '../src/settings'
import { GEMINI_SUMMARY_MODEL, GROQ_SUMMARY_MODEL } from '../src/summary'

describe('parseSettings', () => {
  it('빈 값이면 기본값', () => {
    expect(parseSettings('')).toEqual(DEFAULT_SETTINGS)
    expect(parseSettings(null)).toEqual(DEFAULT_SETTINGS)
    expect(parseSettings('{ 깨진 json')).toEqual(DEFAULT_SETTINGS)
    expect(DEFAULT_SETTINGS.cat).toBe('top')
    expect(DEFAULT_SETTINGS.relayUrl).toBe(DEFAULT_RELAY)
    expect(aiProvider(DEFAULT_SETTINGS)).toBeNull()
  })

  it('모르는 카테고리는 기본으로', () => {
    expect(parseSettings(JSON.stringify({ cat: 'vietnam' })).cat).toBe('top')
    expect(parseSettings(JSON.stringify({ cat: 'tech' })).cat).toBe('tech')
  })

  it('중계 주소는 다듬고, 비면 기본 주소', () => {
    expect(parseSettings(JSON.stringify({ relayUrl: 'https://mine.vercel.app/api/relay' })).relayUrl).toBe(
      'https://mine.vercel.app',
    )
    expect(parseSettings(JSON.stringify({ relayUrl: '   ' })).relayUrl).toBe(DEFAULT_RELAY)
    expect(parseSettings(JSON.stringify({ relayUrl: 'javascript:alert(1)' })).relayUrl).toBe(DEFAULT_RELAY)
  })

  it('웹훅은 경로·쿼리를 지키고 공백만 다듬는다', () => {
    const s = parseSettings(
      JSON.stringify({ ttsWebhookUrl: ' https://trigger.macrodroid.com/abc/def?x=1 ' }),
    )
    expect(s.ttsWebhookUrl).toBe('https://trigger.macrodroid.com/abc/def?x=1')
    expect(hasSpeechWebhook(s)).toBe(true)
    expect(hasSpeechWebhook(parseSettings('{}'))).toBe(false)
  })

  it('읽기 속도는 0.6~1.4 로 자른다', () => {
    expect(clampTtsRate(3)).toBe(1.4)
    expect(clampTtsRate(0.1)).toBe(0.6)
    expect(clampTtsRate(Number.NaN)).toBe(1)
    expect(parseSettings(JSON.stringify({ ttsRate: 9 })).ttsRate).toBe(1.4)
  })

  it('키·모델 기본값', () => {
    const s = parseSettings('{}')
    expect(s.groqKey).toBe('')
    expect(s.groqModel).toBe(GROQ_SUMMARY_MODEL)
    expect(s.geminiModel).toBe(GEMINI_SUMMARY_MODEL)
    expect(parseSettings(JSON.stringify({ groqModel: '  ' })).groqModel).toBe(GROQ_SUMMARY_MODEL)
  })

  it('고른 엔진의 키가 없으면 auto 로', () => {
    expect(parseSettings(JSON.stringify({ aiEngine: 'groq' })).aiEngine).toBe('auto')
    expect(parseSettings(JSON.stringify({ aiEngine: 'groq', geminiKey: 'g' })).aiEngine).toBe('auto')
    expect(parseSettings(JSON.stringify({ aiEngine: 'groq', groqKey: 'k' })).aiEngine).toBe('groq')
    expect(parseSettings(JSON.stringify({ aiEngine: 'off', groqKey: 'k' })).aiEngine).toBe('off')
  })
})

describe('aiProvider', () => {
  it('auto 는 있는 키를 고른다(Groq 먼저)', () => {
    const s = parseSettings(JSON.stringify({ groqKey: 'g', geminiKey: 'm' }))
    expect(aiProvider(s)).toBe('groq')
  })

  it('gemini 만 있으면 gemini', () => {
    const s = parseSettings(JSON.stringify({ geminiKey: 'm' }))
    expect(aiProvider(s)).toBe('gemini')
    expect(aiLabel(s)).toBe('AI 요약 Gemini')
  })

  it('끄면 키가 있어도 null', () => {
    const s = parseSettings(JSON.stringify({ aiEngine: 'off', groqKey: 'g' }))
    expect(aiProvider(s)).toBeNull()
    expect(aiLabel(s)).toBe('키 없이')
  })

  it('저장 키 이름은 바뀌지 않는다(업데이트해도 설정 유지)', () => {
    expect(SETTINGS_KEY).toBe('even-news.settings.v1')
  })
})
