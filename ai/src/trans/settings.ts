// What the 🌐 통역 tab reads out of the one app's settings (1.3.0).
//
// The translation engine modules were written for a stand-alone app with its own
// Settings object; in the all-in-one app there is one settings record (see
// `../settings.ts`) and one storage key, so this file is the only bridge between
// them: no second copy of the wearer's keys, mic choice or storage is made. The
// fields named `trans*` there are exactly the ones this tab added in 1.3.0.
//
// The engine codes are the three the wearer chooses between on the phone —
// Groq (one finished sentence), Deepgram (live recognition + Groq translation)
// and Gemini 4 Live (recognition, translation and Korean voice in one stream) —
// plus `gemini`, which older translation builds could pick and which only reads
// a finished sentence.

import type { Settings as AppSettings } from '../settings'
import { GEMINI_LIVE_MODEL } from './gemini-live'
import { DEFAULT_TARGET_LANG } from './languages'
import type { LensDensity, LensOrder } from './lens'
import type { ListenScene, Sensitivity } from './vad'

/** Which service does speech recognition + translation. */
export type Engine = 'groq' | 'gemini' | 'deepgram' | 'gemini-live'

/** What the lens is allowed to show: the other person only, or both sides. */
export type Mode = 'vnOnly' | 'both'

export type MicSource = 'glasses' | 'phone' | 'browser'

/** The settings the translation engines and renderer need, and nothing else. */
export interface Settings {
  engine: Engine
  /** The language the other person speaks (a catalog code, or `auto`). */
  targetLang: string
  deepgramKey: string
  deepgramModel: string
  groqKey: string
  groqSttModel: string
  groqChatModel: string
  geminiKey: string
  geminiModel: string
  /** Model id for the Gemini 4 Live translation engine. */
  geminiLiveModel: string
  micSource: MicSource
  sensitivity: Sensitivity
  listenScene: ListenScene
  /** Update the lens while someone is still speaking. */
  livePreview: boolean
  mode: Mode
  /** Lens shows the original together with its Korean translation. */
  bilingualLens: boolean
  lensOrder: LensOrder
  /** Also print what the wearer said (Korean) on the lens. */
  showMineOnLens: boolean
  /** Read the other person's Korean translation aloud. */
  ttsKo: boolean
  /** How much of the conversation the lens carries. */
  lensDensity: LensDensity
  /** 💰 Append `(약 1.8만 원)` after a price in the phone card. */
  showKrw: boolean
}

/** The engines the 통역 tab offers on the phone, in the order it lists them. */
export const ENGINE_LABELS: Record<Engine, string> = {
  groq: 'Groq (한 문장씩 · 무료)',
  deepgram: 'Deepgram (실시간 인식)',
  'gemini-live': 'Gemini 4 Live (실시간 통역·음성)',
  gemini: 'Gemini (한 문장씩)',
}

export function isTransEngine(value: unknown): value is Engine {
  return value === 'groq' || value === 'gemini' || value === 'deepgram' || value === 'gemini-live'
}

/**
 * The one adapter: the app's settings record → the translation engines' view of
 * it. Everything the wearer typed once (keys, models, mic) is passed straight
 * through, so an engine can never ask for a key the settings screen did not ask
 * for.
 */
export function transSettings(s: AppSettings): Settings {
  return {
    engine: s.transEngine,
    targetLang: s.transLang || DEFAULT_TARGET_LANG,
    deepgramKey: s.deepgramKey,
    deepgramModel: s.deepgramModel,
    groqKey: s.groqKey,
    groqSttModel: s.groqSttModel,
    groqChatModel: s.groqChatModel,
    geminiKey: s.geminiKey,
    geminiModel: s.geminiModel,
    geminiLiveModel: GEMINI_LIVE_MODEL,
    micSource: s.micSource,
    sensitivity: 'high',
    listenScene: s.transScene,
    livePreview: true,
    mode: s.transBoth ? 'both' : 'vnOnly',
    // The dual subtitle switch is the wearer's; with it off the lens carries the
    // Korean line only.
    bilingualLens: s.transBilingual,
    lensOrder: 'vi-ko',
    showMineOnLens: s.transBoth,
    ttsKo: s.transTts,
    lensDensity: 'compact',
    showKrw: s.transKrw,
  }
}
