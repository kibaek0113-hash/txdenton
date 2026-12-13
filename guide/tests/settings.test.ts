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
  firstEngine,
  hasKey,
  hasRelay,
  hasSpeechWebhook,
  parseSettings,
} from '../src/settings'
import { DEFAULT_AUTO_CLEAR_SEC } from '../src/autoclear'
import { GEMINI_VISION_MODEL, GROQ_VISION_MODEL } from '../src/vision'

describe('defaults', () => {
  it('starts as 만능 해설 with the photo button and the voice on', () => {
    expect(DEFAULT_SETTINGS.mode).toBe('auto')
    expect(DEFAULT_SETTINGS.capture).toBe('photo')
    expect(DEFAULT_SETTINGS.ttsOn).toBe(true)
    expect(DEFAULT_SETTINGS.ttsRate).toBe(DEFAULT_TTS_RATE)
  })

  it('keeps an explanation on the lens for 30 seconds, then clears it', () => {
    expect(DEFAULT_AUTO_CLEAR_SEC).toBe(30)
    expect(DEFAULT_SETTINGS.autoClearSec).toBe(30)
  })

  it('ships with the relay and the MacroDroid webhook off', () => {
    expect(DEFAULT_SETTINGS.relayUrl).toBe('')
    expect(DEFAULT_SETTINGS.relayToken).toBe('')
    expect(DEFAULT_SETTINGS.ttsWebhookUrl).toBe('')
    expect(hasRelay(DEFAULT_SETTINGS)).toBe(false)
    expect(hasSpeechWebhook(DEFAULT_SETTINGS)).toBe(false)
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

describe('the lens countdown, the relay and the webhook', () => {
  it('round-trips all of them', () => {
    const saved = {
      ...DEFAULT_SETTINGS,
      autoClearSec: 60,
      relayUrl: 'https://txdenton.vercel.app',
      relayToken: 'abcdef123456',
      ttsWebhookUrl: 'https://trigger.macrodroid.com/abc/lens',
    }
    const s = parseSettings(JSON.stringify(saved))
    expect(s.autoClearSec).toBe(60)
    expect(s.relayUrl).toBe('https://txdenton.vercel.app')
    expect(s.relayToken).toBe('abcdef123456')
    expect(s.ttsWebhookUrl).toBe('https://trigger.macrodroid.com/abc/lens')
    expect(hasRelay(s)).toBe(true)
    expect(hasSpeechWebhook(s)).toBe(true)
  })

  it('fixes up a pasted relay link and a schemeless address', () => {
    const s = parseSettings(
      JSON.stringify({
        relayUrl: '  https://txdenton.vercel.app/api/relay?action=arm&token=x  ',
      }),
    )
    expect(s.relayUrl).toBe('https://txdenton.vercel.app')
    expect(parseSettings(JSON.stringify({ relayUrl: 'txdenton.vercel.app' })).relayUrl).toBe(
      'https://txdenton.vercel.app',
    )
  })

  it('drops a relay address that cannot work instead of failing later', () => {
    expect(parseSettings(JSON.stringify({ relayUrl: 'javascript:alert(1)' })).relayUrl).toBe('')
    expect(parseSettings(JSON.stringify({ relayUrl: 7 })).relayUrl).toBe('')
  })

  it('needs both halves of the relay, and six characters of token', () => {
    const urlOnly = parseSettings(JSON.stringify({ relayUrl: 'https://txdenton.vercel.app' }))
    expect(hasRelay(urlOnly)).toBe(false)
    const shortToken = parseSettings(
      JSON.stringify({ relayUrl: 'https://txdenton.vercel.app', relayToken: '12345' }),
    )
    expect(hasRelay(shortToken)).toBe(false)
    const both = parseSettings(
      JSON.stringify({ relayUrl: 'https://txdenton.vercel.app', relayToken: ' 123456 ' }),
    )
    expect(both.relayToken).toBe('123456')
    expect(hasRelay(both)).toBe(true)
  })

  it('keeps the countdown on one of the five offered values', () => {
    expect(parseSettings(JSON.stringify({ autoClearSec: 45 })).autoClearSec).toBe(30)
    expect(parseSettings(JSON.stringify({ autoClearSec: -1 })).autoClearSec).toBe(0)
    expect(parseSettings(JSON.stringify({ autoClearSec: 'soon' })).autoClearSec).toBe(0)
    expect(parseSettings(JSON.stringify({})).autoClearSec).toBe(DEFAULT_AUTO_CLEAR_SEC)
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

  it('says which engine goes first when both keys are saved (1.0.6)', () => {
    const both = { groqKey: 'gsk', geminiKey: 'AIza' }
    expect(engineLabel(parseSettings(JSON.stringify(both)))).toBe('Gemini 우선')
    expect(engineLabel(parseSettings(JSON.stringify({ ...both, priority: 'groq' })))).toBe(
      'Groq 우선',
    )
  })
})

describe('먼저 쓸 엔진 (1.0.6)', () => {
  it('starts with Gemini first, then Groq', () => {
    expect(DEFAULT_SETTINGS.priority).toBe('gemini')
    // A settings blob written by 1.0.5 has no priority: Gemini is the new default.
    expect(parseSettings(JSON.stringify({ engine: 'auto' })).priority).toBe('gemini')
    expect(parseSettings(JSON.stringify({ priority: 'groq' })).priority).toBe('groq')
    expect(parseSettings(JSON.stringify({ priority: 'nope' })).priority).toBe('gemini')
  })

  it('knows which engine auto will ask first, given the keys', () => {
    const both = parseSettings(JSON.stringify({ groqKey: 'g', geminiKey: 'm' }))
    expect(firstEngine(both)).toBe('gemini')
    expect(firstEngine({ ...both, priority: 'groq' })).toBe('groq')
    // With only one key saved, that key is first whatever the picker says.
    expect(firstEngine(parseSettings(JSON.stringify({ groqKey: 'g' })))).toBe('groq')
    expect(
      firstEngine(parseSettings(JSON.stringify({ geminiKey: 'm', priority: 'groq' }))),
    ).toBe('gemini')
    expect(firstEngine(parseSettings(null))).toBe(null)
  })

  it('honours an engine chosen by hand over the picker', () => {
    expect(
      firstEngine(
        parseSettings(JSON.stringify({ engine: 'groq', priority: 'gemini', groqKey: 'g', geminiKey: 'm' })),
      ),
    ).toBe('groq')
    expect(
      firstEngine(parseSettings(JSON.stringify({ engine: 'gemini', priority: 'groq', groqKey: 'g', geminiKey: 'm' }))),
    ).toBe('gemini')
  })
})
