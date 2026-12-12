// Everything the wearer can choose, saved on this phone only. The API keys live
// here and nowhere else: they are never in the code, the page or the repository.

import { isGuideMode, type GuideMode } from './modes'
import {
  GEMINI_VISION_MODEL,
  GROQ_VISION_MODEL,
  type GuideProvider,
} from './vision'

/** Which service explains the photo. `auto` tries Groq, then Gemini. */
export type Engine = 'auto' | GuideProvider

/** How a picture is taken. */
export type CaptureMode = 'photo' | 'live'

export interface Settings {
  engine: Engine
  /** Groq key (console.groq.com/keys). Free, no card, works in Vietnam. */
  groqKey: string
  /** Groq vision model; the fallback model is tried automatically. */
  groqModel: string
  /** Google AI Studio key (Gemini). */
  geminiKey: string
  geminiModel: string
  /** Which docent is wearing the glasses. */
  mode: GuideMode
  /** `photo` = the phone's camera button; `live` = live preview + temple/ring shutter. */
  capture: CaptureMode
  /** Read the narration aloud in the earphones as soon as it arrives (default on). */
  ttsOn: boolean
  /** Speaking rate for the narration. */
  ttsRate: number
}

export const SETTINGS_KEY = 'ai-lens-guide.settings.v1'

export const DEFAULT_TTS_RATE = 1
export const MIN_TTS_RATE = 0.6
export const MAX_TTS_RATE = 1.4

export const DEFAULT_SETTINGS: Settings = {
  // Groq is free, needs no card and works in Vietnam, so it goes first; Gemini
  // is the fallback when it refuses or the monthly limit runs out.
  engine: 'auto',
  groqKey: '',
  groqModel: GROQ_VISION_MODEL,
  geminiKey: '',
  geminiModel: GEMINI_VISION_MODEL,
  mode: 'auto',
  // The file input with capture=environment is the one route every Android
  // WebView opens reliably, and it gives the sharpest photo.
  capture: 'photo',
  // The lens is glanced at, the earphones carry the explanation: on by default,
  // which is what the wearer asked for.
  ttsOn: true,
  ttsRate: DEFAULT_TTS_RATE,
}

export function clampTtsRate(rate: number): number {
  if (!Number.isFinite(rate)) return DEFAULT_TTS_RATE
  return Math.min(MAX_TTS_RATE, Math.max(MIN_TTS_RATE, rate))
}

/**
 * Vision models Groq has retired. A saved value that equals one of these is an
 * old default rather than a choice, so it moves to the current model instead of
 * costing a failed request.
 */
export const RETIRED_GROQ_VISION_MODELS = [
  'meta-llama/llama-4-maverick-17b-128e-instruct',
  'meta-llama/llama-4-scout-17b-16e-instruct',
  'meta-llama/llama-4-scout-17b-16e',
]

export function parseSettings(raw: string | null | undefined): Settings {
  if (!raw) return { ...DEFAULT_SETTINGS }
  try {
    const obj = JSON.parse(raw) as Partial<Settings> & { speak?: unknown; rate?: unknown }
    const s: Settings = { ...DEFAULT_SETTINGS, ...obj }
    if (s.engine !== 'auto' && s.engine !== 'groq' && s.engine !== 'gemini') s.engine = 'auto'
    s.groqKey = typeof s.groqKey === 'string' ? s.groqKey.trim() : ''
    s.geminiKey = typeof s.geminiKey === 'string' ? s.geminiKey.trim() : ''
    s.groqModel =
      typeof s.groqModel === 'string' && s.groqModel.trim()
        ? s.groqModel.trim()
        : GROQ_VISION_MODEL
    if (RETIRED_GROQ_VISION_MODELS.includes(s.groqModel)) s.groqModel = GROQ_VISION_MODEL
    s.geminiModel =
      typeof s.geminiModel === 'string' && s.geminiModel.trim()
        ? s.geminiModel.trim()
        : GEMINI_VISION_MODEL
    if (!isGuideMode(s.mode)) s.mode = DEFAULT_SETTINGS.mode
    if (s.capture !== 'live' && s.capture !== 'photo') s.capture = 'photo'
    // A saved false stays false; anything else means "not turned off", which is
    // how a fresh install starts (voice on).
    s.ttsOn = s.ttsOn !== false
    // Older builds called the voice switch "speak" and the rate "rate".
    const oldRate = typeof obj.ttsRate === 'number' ? obj.ttsRate : obj.rate
    if (typeof oldRate === 'number') s.ttsRate = clampTtsRate(oldRate)
    else s.ttsRate = DEFAULT_TTS_RATE
    if (typeof s.ttsRate !== 'number' || !Number.isFinite(s.ttsRate)) s.ttsRate = DEFAULT_TTS_RATE
    // An engine whose key is missing would look broken; auto uses whichever key
    // the wearer actually has.
    if (s.engine === 'groq' && !s.groqKey && s.geminiKey) s.engine = 'auto'
    if (s.engine === 'gemini' && !s.geminiKey && s.groqKey) s.engine = 'auto'
    return s
  } catch {
    return { ...DEFAULT_SETTINGS }
  }
}

/** True when at least one key can explain a photo. */
export function hasKey(s: Settings): boolean {
  return !!s.groqKey.trim() || !!s.geminiKey.trim()
}

/** The status-bar name of the engine that will actually answer. */
export function engineLabel(s: Settings): string {
  if (s.engine === 'groq') return 'Groq'
  if (s.engine === 'gemini') return 'Gemini'
  return s.groqKey ? 'Groq' : s.geminiKey ? 'Gemini' : '키 없음'
}
