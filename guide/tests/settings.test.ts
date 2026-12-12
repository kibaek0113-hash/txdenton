import { describe, expect, it } from 'vitest'
import {
  DEFAULT_SETTINGS,
  RETIRED_GROQ_VISION_MODELS,
  DEFAULT_TTS_RATE,
  MAX_TTS_RATE,
  MIN_TTS_RATE,
  SETTINGS_KEY,
  clampTtsRate,
  engineLabel,
  hasKey,
  parseSettings,
} from '../src/settings'
import { GEMINI_VISION_MODEL, GROQ_VISION_MODEL } from '../src/vision'

describe('defaults', () => {
  it('starts as 만능 해설 with the photo button and the voice on', () => {
    expect(DEFAULT_SETTINGS.mode).toBe('auto')
    expect(DEFAULT_SETTINGS.capture).toBe('photo')
    expect(DEFAULT_SETTINGS.ttsOn).toBe(true)
    expect(DEFAULT_SETTINGS.ttsRate).toBe(DEFAULT_TTS_RATE)
  })

  it('ships no keys at all', () => {
    expect(DEFAULT_SETTINGS.groqKey).toBe('')
    expect(DEFAULT_SETTINGS.geminiKey).toBe('')
    expect(hasKey(DEFAULT_SETTINGS)).toBe(false)
  })

  it('uses the two vision models the brief named', () => {
    expect(DEFAULT_SETTINGS.groqModel).toBe(GROQ_VISION_MODEL)
    expect(DEFAULT_SETTINGS.geminiModel).toBe(GEMINI_VISION_MODEL)
    expect(GROQ_VISION_MODEL).toBe('qwen/qwen3.8-27b')
    expect(GEMINI_VISION_MODEL).toBe('gemini-2.5-flash')
  })

  it('keeps the storage key stable so an update finds the saved settings', () => {
    expect(SETTINGS_KEY).toBe('ai-lens-guide.settings.v1')
  })
})

describe('parseSettings', () => {
  it('returns the defaults for nothing saved', () => {
    expect(parseSettings(null)).toEqual(DEFAULT_SETTINGS)
    expect(parseSettings('')).toEqual(DEFAULT_SETTINGS)
    expect(parseSettings(undefined)).toEqual(DEFAULT_SETTINGS)
  })

  it('returns the defaults for broken JSON', () => {
    expect(parseSettings('{oops')).toEqual(DEFAULT_SETTINGS)
    expect(parseSettings('null')).toEqual(DEFAULT_SETTINGS)
    expect(parseSettings('[]')).toEqual(DEFAULT_SETTINGS)
  })

  it('round-trips a saved object', () => {
    const saved = {
      ...DEFAULT_SETTINGS,
      engine: 'gemini' as const,
      groqKey: 'gsk_x',
      geminiKey: 'AIza_y',
      mode: 'art' as const,
      capture: 'live' as const,
      ttsOn: false,
      ttsRate: 1.2,
    }
    expect(parseSettings(JSON.stringify(saved))).toEqual(saved)
  })

  it('trims the keys and never invents one', () => {
    const s = parseSettings(JSON.stringify({ groqKey: '  gsk_x  ', geminiKey: 7 }))
    expect(s.groqKey).toBe('gsk_x')
    expect(s.geminiKey).toBe('')
  })

  it('rejects an unknown engine, mode or capture', () => {
    const s = parseSettings(
      JSON.stringify({ engine: 'openai', mode: 'poetry', capture: 'video' }),
    )
    expect(s.engine).toBe('auto')
    expect(s.mode).toBe('auto')
    expect(s.capture).toBe('photo')
  })

  it('keeps a saved "automatic reading off" off', () => {
    expect(parseSettings(JSON.stringify({ ttsOn: false })).ttsOn).toBe(false)
    expect(parseSettings(JSON.stringify({ ttsOn: true })).ttsOn).toBe(true)
    // Anything but an explicit false means the fresh-install default: on.
    expect(parseSettings(JSON.stringify({})).ttsOn).toBe(true)
    expect(parseSettings(JSON.stringify({ ttsOn: 'no' })).ttsOn).toBe(true)
  })

  it('clamps a speaking rate that is outside the slider', () => {
    expect(parseSettings(JSON.stringify({ ttsRate: 3 })).ttsRate).toBe(MAX_TTS_RATE)
    expect(parseSettings(JSON.stringify({ ttsRate: 0.1 })).ttsRate).toBe(MIN_TTS_RATE)
    expect(parseSettings(JSON.stringify({ ttsRate: 'fast' })).ttsRate).toBe(DEFAULT_TTS_RATE)
    expect(parseSettings(JSON.stringify({ ttsRate: Number.NaN })).ttsRate).toBe(DEFAULT_TTS_RATE)
  })

  it('carries over the older "rate" name for the same switch', () => {
    expect(parseSettings(JSON.stringify({ rate: 1.25 })).ttsRate).toBe(1.25)
  })

  it('moves an engine with no key to auto instead of looking broken', () => {
    const s = parseSettings(JSON.stringify({ engine: 'groq', groqKey: '', geminiKey: 'AIza_y' }))
    expect(s.engine).toBe('auto')
    const t = parseSettings(JSON.stringify({ engine: 'gemini', groqKey: 'gsk_x', geminiKey: '' }))
    expect(t.engine).toBe('auto')
  })

  it('keeps a chosen engine when its key is there', () => {
    const s = parseSettings(JSON.stringify({ engine: 'gemini', geminiKey: 'AIza_y' }))
    expect(s.engine).toBe('gemini')
  })

  it('moves a saved model Groq has retired to the current one', () => {
    for (const old of RETIRED_GROQ_VISION_MODELS) {
      const s = parseSettings(JSON.stringify({ groqModel: old }))
      expect(s.groqModel).toBe(GROQ_VISION_MODEL)
    }
  })

  it('keeps a model name the wearer typed', () => {
    const s = parseSettings(JSON.stringify({ groqModel: 'qwen/qwen3-vl-32b' }))
    expect(s.groqModel).toBe('qwen/qwen3-vl-32b')
  })

  it('fills an empty model name with the default', () => {
    const s = parseSettings(JSON.stringify({ groqModel: '  ', geminiModel: '' }))
    expect(s.groqModel).toBe(GROQ_VISION_MODEL)
    expect(s.geminiModel).toBe(GEMINI_VISION_MODEL)
  })
})

describe('clampTtsRate', () => {
  it('keeps a usable rate and pulls the rest into range', () => {
    expect(clampTtsRate(1)).toBe(1)
    expect(clampTtsRate(5)).toBe(MAX_TTS_RATE)
    expect(clampTtsRate(0)).toBe(MIN_TTS_RATE)
    expect(clampTtsRate(Number.POSITIVE_INFINITY)).toBe(DEFAULT_TTS_RATE)
  })
})

describe('hasKey and engineLabel', () => {
  it('knows which key will answer', () => {
    expect(hasKey(parseSettings(JSON.stringify({ groqKey: 'gsk_x' })))).toBe(true)
    expect(hasKey(parseSettings(JSON.stringify({ geminiKey: 'AIza_y' })))).toBe(true)
    expect(hasKey(parseSettings(JSON.stringify({ groqKey: '   ' })))).toBe(false)
  })

  it('names the engine that will actually run', () => {
    expect(engineLabel(parseSettings(JSON.stringify({ engine: 'groq', groqKey: 'k' })))).toBe('Groq')
    expect(engineLabel(parseSettings(JSON.stringify({ engine: 'gemini', geminiKey: 'k' })))).toBe('Gemini')
    expect(engineLabel(parseSettings(JSON.stringify({ groqKey: 'k' })))).toBe('Groq')
    expect(engineLabel(parseSettings(JSON.stringify({ geminiKey: 'k' })))).toBe('Gemini')
    expect(engineLabel(parseSettings(null))).toBe('키 없음')
  })
})
