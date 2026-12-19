// Reads the answer aloud with the phone's own Korean voice (Web Speech API
// `speechSynthesis`). Nothing leaves the device and no key is needed: with
// Bluetooth earphones the wearer hears the answer while the lens keeps the short
// version in view.
//
// Only finished answers are ever passed here, so a half-built reply never talks
// over the question. The queue keeps one waiting line at most — a fast second
// question should replace the first answer's tail rather than queue behind it.
//
// 1.4.1: the line is spoken as speech, not as markup — `speechText` drops the
// markdown, links, emoji and the tail past a couple of sentences, so the local
// voice and the MacroDroid route read the same clean line (see spoken.ts).

import { SPEECH_MAX_CHARS, speechText } from './spoken'

export const DEFAULT_TTS_RATE = 1.0
export const MIN_TTS_RATE = 0.6
export const MAX_TTS_RATE = 1.5
/** One waiting line: the newest request wins, older ones are dropped. */
export const MAX_PENDING = 1
export const KOREAN_VOICE_TAG = 'ko-KR'

/** Short sample for the 소리 테스트 button; a tap also unlocks WebView audio. */
export const TTS_SAMPLE = '안녕하세요. 지금부터 답변을 이어폰으로 들려드릴게요.'

/**
 * Said when this host has no speech engine at all — the Even Android WebView is
 * the usual one, where `window.speechSynthesis` is blocked for security. It is
 * the screen's limit, not the wearer's mistake, so the line says what still
 * works instead of sending someone already in the Even app to go there.
 */
export const NO_TTS_TEXT =
  'Even 앱 화면에서는 기기 보안상 음성 읽기가 지원되지 않아 안경과 화면 글자로 답을 보여 드립니다.'

interface Item {
  text: string
  rate: number
}

let current: SpeechSynthesisUtterance | null = null
let pending: Item | null = null
let watchdog: ReturnType<typeof setTimeout> | null = null

function synth(): SpeechSynthesis | null {
  if (typeof window === 'undefined') return null
  try {
    return 'speechSynthesis' in window && window.speechSynthesis ? window.speechSynthesis : null
  } catch {
    return null
  }
}

function utteranceCtor(): typeof SpeechSynthesisUtterance | undefined {
  return (globalThis as { SpeechSynthesisUtterance?: typeof SpeechSynthesisUtterance })
    .SpeechSynthesisUtterance
}

/** False in a WebView or browser that has no speech synthesis at all. */
export function speechAvailable(): boolean {
  return !!synth() && !!utteranceCtor()
}

export function clampTtsRate(rate: number): number {
  if (!Number.isFinite(rate)) return DEFAULT_TTS_RATE
  return Math.min(MAX_TTS_RATE, Math.max(MIN_TTS_RATE, rate))
}

function voices(): SpeechSynthesisVoice[] {
  const s = synth()
  if (!s) return []
  try {
    return s.getVoices() ?? []
  } catch {
    return []
  }
}

/** The Korean voice: exact `ko-KR` first, then any Korean voice. */
export function voiceFor(): SpeechSynthesisVoice | undefined {
  const list = voices()
  const tag = KOREAN_VOICE_TAG.toLowerCase()
  return (
    list.find((v) => (v.lang ?? '').toLowerCase() === tag) ??
    list.find((v) => (v.lang ?? '').toLowerCase().replace('_', '-') === tag) ??
    list.find((v) => (v.lang ?? '').toLowerCase().startsWith('ko'))
  )
}

export function hasKoreanVoice(): boolean {
  return speechAvailable() && !!voiceFor()
}

/** True while a line is being read (our own queue, not the system's). */
export function isSpeaking(): boolean {
  return current !== null
}

/**
 * Reads one finished answer. Returns false only when speech synthesis is
 * unavailable; a missing Korean voice still speaks with the system default
 * rather than swallowing the answer silently. `maxChars` is `SPEECH_MAX_WHOLE`
 * for a line that must be read whole (a translated sentence).
 */
export function speak(text: string, rate = DEFAULT_TTS_RATE, maxChars = SPEECH_MAX_CHARS): boolean {
  const cleaned = speechText(text, maxChars)
  if (!cleaned || !speechAvailable()) return false
  const item: Item = { text: cleaned, rate: clampTtsRate(rate) }
  if (current) {
    // Busy: keep only the newest line waiting. The one already playing finishes.
    pending = item
    return true
  }
  return play(item)
}

function play(item: Item): boolean {
  const s = synth()
  const Ctor = utteranceCtor()
  if (!s || !Ctor) return false
  let utt: SpeechSynthesisUtterance
  try {
    utt = new Ctor(item.text)
  } catch {
    return false
  }
  utt.lang = KOREAN_VOICE_TAG
  utt.rate = item.rate
  const voice = voiceFor()
  if (voice) utt.voice = voice
  current = utt
  utt.onend = () => finish(utt)
  utt.onerror = () => finish(utt)
  try {
    // Clear anything the system still holds from an earlier line.
    s.cancel()
    s.speak(utt)
  } catch {
    finish(utt)
    return false
  }
  arm(utt, item)
  return true
}

/**
 * Some Android WebViews never fire `onend` (or drop it after the screen locks),
 * which would leave the queue stuck forever. Estimate the reading time and move
 * on even then.
 */
function arm(utt: SpeechSynthesisUtterance, item: Item) {
  clearWatchdog()
  const ms = Math.min(60000, Math.max(5000, item.text.length * 220)) / item.rate + 2000
  watchdog = setTimeout(() => finish(utt), ms)
}

function clearWatchdog() {
  if (watchdog) clearTimeout(watchdog)
  watchdog = null
}

function finish(utt: SpeechSynthesisUtterance) {
  if (current !== utt) return
  current = null
  clearWatchdog()
  const next = pending
  pending = null
  if (next) play(next)
}

/** Stops the current answer and drops whatever was waiting. */
export function stopSpeaking(): void {
  pending = null
  current = null
  clearWatchdog()
  try {
    synth()?.cancel()
  } catch {
    /* a host without a working cancel must not throw at the caller */
  }
}

export interface TtsTestResult {
  ok: boolean
  message: string
}

/** Speaks a short sample so the wearer can check volume and earphones. */
export function testSpeak(rate = DEFAULT_TTS_RATE): TtsTestResult {
  if (!speechAvailable()) {
    return {
      ok: false,
      message: NO_TTS_TEXT,
    }
  }
  stopSpeaking()
  if (!speak(TTS_SAMPLE, rate)) {
    return { ok: false, message: '소리를 재생하지 못했어요. 휴대폰 음량을 확인해 주세요.' }
  }
  const voice = voiceFor()
  const name = voice?.name || voice?.lang || ''
  return {
    ok: true,
    message: name
      ? `한국어 음성(${name})으로 읽어요. 안 들리면 음량과 이어폰을 확인해 주세요.`
      : '한국어 음성이 기기에 없어 기본 음성으로 읽어요. 안들리면 안드로이드 설정 → 언어 및 입력 → 텍스트 음성 변환에서 한국어 음성을 설치해 주세요.',
  }
}
