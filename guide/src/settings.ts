// Everything the wearer can choose, saved on this phone only. The API keys live
// here and nowhere else: they are never in the code, the page or the repository.

import { clampAutoClearSec, DEFAULT_AUTO_CLEAR_SEC } from './autoclear'
import { isGuideMode, type GuideMode } from './modes'
import { isValidToken, normalizeRelayUrl, normalizeWebhookUrl } from './relay'
import {
  GEMINI_VISION_MODEL,
  GROQ_VISION_MODEL,
  type GuideProvider,
} from './vision'

/** Which service explains the photo. `auto` tries the first engine, then the other. */
export type Engine = 'auto' | GuideProvider

/**
 * Which engine `auto` asks first (1.0.6). Gemini reads Korean and Vietnamese
 * signs, menus and labels far better than the Groq vision model, so it goes
 * first by default; a 429 or a region block falls through to Groq.
 */
export type Priority = GuideProvider

/** How a picture is taken. */
export type CaptureMode = 'photo' | 'live'

export interface Settings {
  engine: Engine
  /** The engine `auto` asks first. Gemini by default (1.0.6). */
  priority: Priority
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
  /** Seconds the explanation stays on the lens before it is cleared (0 = off). */
  autoClearSec: number
  /** Vercel relay base, e.g. https://txdenton.vercel.app ('' = 잠금없이 받기 off). */
  relayUrl: string
  /** This phone's room name on the relay; 6+ characters, made on the phone. */
  relayToken: string
  /** MacroDroid trigger URL that speaks the narration when the WebView cannot. */
  ttsWebhookUrl: string
}

export const SETTINGS_KEY = 'ai-lens-guide.settings.v1'

export const DEFAULT_TTS_RATE = 1
export const MIN_TTS_RATE = 0.6
export const MAX_TTS_RATE = 1.4

export const DEFAULT_SETTINGS: Settings = {
  engine: 'auto',
  // Gemini's vision reads 다낭면가-style signs and Vietnamese menus much more
  // accurately than Groq's Qwen, so it goes first (1.0.6). Groq — free, no card,
  // never region-blocked in Vietnam — answers when Gemini is out of quota.
  priority: 'gemini',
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
  // Half a minute is long enough to read a page, short enough that an old
  // summary is not left glowing while the wearer walks on.
  autoClearSec: DEFAULT_AUTO_CLEAR_SEC,
  // Both relay fields start empty: the whole 잠금없이 route is opt-in.
  relayUrl: '',
  relayToken: '',
  ttsWebhookUrl: '',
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
    // A build before 1.0.6 has no priority saved: Gemini first is the new default.
    s.priority = obj.priority === 'groq' ? 'groq' : 'gemini'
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
    s.autoClearSec = clampAutoClearSec(s.autoClearSec)
    s.relayUrl = normalizeRelayUrl(s.relayUrl)
    s.relayToken = typeof s.relayToken === 'string' ? s.relayToken.trim() : ''
    s.ttsWebhookUrl = normalizeWebhookUrl(s.ttsWebhookUrl)
    // An engine whose key is missing would look broken; auto uses whichever key
    // the wearer actually has.
    if (s.engine === 'groq' && !s.groqKey && s.geminiKey) s.engine = 'auto'
    if (s.engine === 'gemini' && !s.geminiKey && s.groqKey) s.engine = 'auto'
    return s
  } catch {
    return { ...DEFAULT_SETTINGS }
  }
}

/** True when the relay has both an address and a usable room name. */
export function hasRelay(s: Settings): boolean {
  return !!normalizeRelayUrl(s.relayUrl) && isValidToken(s.relayToken)
}

/** True when a MacroDroid webhook can speak the narration instead of the phone. */
export function hasSpeechWebhook(s: Settings): boolean {
  return !!normalizeWebhookUrl(s.ttsWebhookUrl)
}

/** True when at least one key can explain a photo. */
export function hasKey(s: Settings): boolean {
  return !!s.groqKey.trim() || !!s.geminiKey.trim()
}

/** The engine `auto` will actually ask first, given the saved keys. */
export function firstEngine(s: Settings): GuideProvider | null {
  const gemini = !!s.geminiKey.trim()
  const groq = !!s.groqKey.trim()
  if (s.engine === 'gemini') return gemini ? 'gemini' : null
  if (s.engine === 'groq') return groq ? 'groq' : null
  if (s.priority === 'groq') return groq ? 'groq' : gemini ? 'gemini' : null
  return gemini ? 'gemini' : groq ? 'groq' : null
}

/** The status-bar name of the engine that will actually answer. */
export function engineLabel(s: Settings): string {
  if (s.engine === 'groq') return 'Groq'
  if (s.engine === 'gemini') return 'Gemini'
  const first = firstEngine(s)
  if (!first) return '키 없음'
  // With both keys saved, say which one goes first; with only one, its name.
  const both = !!s.geminiKey.trim() && !!s.groqKey.trim()
  if (!both) return first === 'gemini' ? 'Gemini' : 'Groq'
  return first === 'gemini' ? 'Gemini 우선' : 'Groq 우선'
}
