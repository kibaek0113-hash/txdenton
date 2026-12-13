// 이 폰에만 저장되는 설정. API 키는 여기에만 있고 코드·저장소에는 없다.

import { DEFAULT_RELAY, isNewsCat, normalizeRelayUrl, type NewsCat } from './news'
import { GEMINI_SUMMARY_MODEL, GROQ_SUMMARY_MODEL, type AiProvider } from './summary'
import { normalizeWebhookUrl } from './webhook'

/** AI 요약을 언제 쓸지. auto = 키가 있으면 쓴다(기본). */
export type AiEngine = 'auto' | 'off' | AiProvider

export interface Settings {
  /** 지금 고른 카테고리. */
  cat: NewsCat
  /** Vercel 중계 주소('' 이면 기본 주소). */
  relayUrl: string
  /** MacroDroid 이어폰 읽기 웹훅('' 이면 폰 음성). */
  ttsWebhookUrl: string
  /** 읽기 속도. */
  ttsRate: number
  aiEngine: AiEngine
  groqKey: string
  groqModel: string
  geminiKey: string
  geminiModel: string
}

export const SETTINGS_KEY = 'even-news.settings.v1'

export const DEFAULT_TTS_RATE = 1
export const MIN_TTS_RATE = 0.6
export const MAX_TTS_RATE = 1.4

export const DEFAULT_SETTINGS: Settings = {
  cat: 'top',
  relayUrl: DEFAULT_RELAY,
  ttsWebhookUrl: '',
  ttsRate: DEFAULT_TTS_RATE,
  // 키가 없으면 AI 없이 그대로 돈다(관련 헤드라인이 3줄이 된다).
  aiEngine: 'auto',
  groqKey: '',
  groqModel: GROQ_SUMMARY_MODEL,
  geminiKey: '',
  geminiModel: GEMINI_SUMMARY_MODEL,
}

export function clampTtsRate(rate: number): number {
  if (!Number.isFinite(rate)) return DEFAULT_TTS_RATE
  return Math.min(MAX_TTS_RATE, Math.max(MIN_TTS_RATE, rate))
}

export function parseSettings(raw: string | null | undefined): Settings {
  if (!raw) return { ...DEFAULT_SETTINGS }
  try {
    const obj = JSON.parse(raw) as Partial<Settings>
    const s: Settings = { ...DEFAULT_SETTINGS, ...obj }
    if (!isNewsCat(s.cat)) s.cat = DEFAULT_SETTINGS.cat
    // 비운 주소는 "기본 주소"를 뜻한다(중계가 필요한 앱이라 빈 값으로 끄지 않는다).
    s.relayUrl = normalizeRelayUrl(s.relayUrl) || DEFAULT_SETTINGS.relayUrl
    s.ttsWebhookUrl = normalizeWebhookUrl(s.ttsWebhookUrl)
    s.ttsRate = clampTtsRate(typeof s.ttsRate === 'number' ? s.ttsRate : DEFAULT_TTS_RATE)
    if (s.aiEngine !== 'auto' && s.aiEngine !== 'off' && s.aiEngine !== 'groq' && s.aiEngine !== 'gemini') {
      s.aiEngine = 'auto'
    }
    s.groqKey = typeof s.groqKey === 'string' ? s.groqKey.trim() : ''
    s.geminiKey = typeof s.geminiKey === 'string' ? s.geminiKey.trim() : ''
    s.groqModel = typeof s.groqModel === 'string' && s.groqModel.trim() ? s.groqModel.trim() : GROQ_SUMMARY_MODEL
    s.geminiModel =
      typeof s.geminiModel === 'string' && s.geminiModel.trim() ? s.geminiModel.trim() : GEMINI_SUMMARY_MODEL
    // 고른 엔진의 키가 없으면 조용히 auto 로: 화면에 "요약 안 됨"만 보이면 고장처럼 보인다.
    if (s.aiEngine === 'groq' && !s.groqKey) s.aiEngine = 'auto'
    if (s.aiEngine === 'gemini' && !s.geminiKey) s.aiEngine = 'auto'
    return s
  } catch {
    return { ...DEFAULT_SETTINGS }
  }
}

/** 지금 설정에서 AI 요약을 실제로 할 수 있는 엔진(없으면 null). */
export function aiProvider(s: Settings): AiProvider | null {
  if (s.aiEngine === 'off') return null
  const groq = !!s.groqKey
  const gemini = !!s.geminiKey
  if (s.aiEngine === 'groq') return groq ? 'groq' : null
  if (s.aiEngine === 'gemini') return gemini ? 'gemini' : null
  if (groq) return 'groq'
  if (gemini) return 'gemini'
  return null
}

export function hasSpeechWebhook(s: Settings): boolean {
  return !!normalizeWebhookUrl(s.ttsWebhookUrl)
}

/** 상태줄에 쓰는 한 마디. */
export function aiLabel(s: Settings): string {
  const p = aiProvider(s)
  if (!p) return '키 없이'
  return p === 'groq' ? 'AI 요약 Groq' : 'AI 요약 Gemini'
}
