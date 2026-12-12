// Reads the docent narration aloud with the phone's own Korean voice
// (Web Speech API `speechSynthesis`). Nothing leaves the device, no key is
// needed, and with Bluetooth earbuds the wearer hears the explanation while the
// lens carries the summary.

export const TTS_LANG = 'ko-KR'
export const DEFAULT_TTS_RATE = 1
export const MIN_TTS_RATE = 0.6
export const MAX_TTS_RATE = 1.4
/** One waiting line: a newer narration replaces the one that was waiting. */
export const MAX_PENDING = 1

export const TTS_SAMPLE = '안녕하세요. 안경 도슨트입니다. 이렇게 해설을 읽어 드립니다.'

/**
 * Said when this host has no speech engine at all — the Even Android WebView is
 * the usual one (it disables `window.speechSynthesis` for security). It is a
 * limit of the screen, not the wearer's mistake, so the line says what still
 * works instead of telling someone already in the Even app to go there.
 */
export const NO_SPEECH_TEXT =
  'Even 앱 화면에서는 기기 보안상 음성 읽기가 지원되지 않아 안경 화면과 폰 텍스트로 해설을 보여 드립니다.'

let current: SpeechSynthesisUtterance | null = null
let pending: { text: string; rate: number } | null = null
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

/** False in a WebView or browser with no speech synthesis at all. */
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

/** The phone's Korean voice; the exact `ko-KR` one wins over a bare `ko`. */
export function koreanVoice(): SpeechSynthesisVoice | undefined {
  const list = voices()
  return (
    list.find((v) => (v.lang ?? '').toLowerCase() === TTS_LANG.toLowerCase()) ??
    list.find((v) => (v.lang ?? '').toLowerCase().startsWith('ko'))
  )
}

export function hasKoreanVoice(): boolean {
  return speechAvailable() && !!koreanVoice()
}

/** True while our own line is being read (not the system's opinion). */
export function isSpeaking(): boolean {
  return current !== null
}

/**
 * Reads one narration. Returns false only when speech synthesis is unavailable;
 * a phone without a Korean voice still reads with the system default.
 */
export function speak(text: string, rate = DEFAULT_TTS_RATE): boolean {
  const trimmed = text.trim()
  if (!trimmed || !speechAvailable()) return false
  const item = { text: trimmed, rate: clampTtsRate(rate) }
  if (current) {
    pending = item
    return true
  }
  return play(item)
}

function play(item: { text: string; rate: number }): boolean {
  const s = synth()
  const Ctor = utteranceCtor()
  if (!s || !Ctor) return false
  let utt: SpeechSynthesisUtterance
  try {
    utt = new Ctor(item.text)
  } catch {
    return false
  }
  utt.lang = TTS_LANG
  utt.rate = item.rate
  const voice = koreanVoice()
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
 * Some Android WebViews never fire `onend` (or drop it when the screen locks),
 * which would leave the queue stuck forever. Estimate the reading time and move
 * on even then.
 */
function arm(utt: SpeechSynthesisUtterance, item: { text: string; rate: number }) {
  clearWatchdog()
  const ms = Math.min(90000, Math.max(4000, item.text.length * 130)) / item.rate + 2000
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

/** Stops the current narration and drops whatever was waiting. */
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

export interface TtsCheck {
  ok: boolean
  message: string
}

/** The “소리 테스트” tap: proves the earbuds work and unlocks WebView audio. */
export function testSpeak(rate = DEFAULT_TTS_RATE): TtsCheck {
  if (!speechAvailable()) {
    return {
      ok: false,
      message: NO_SPEECH_TEXT,
    }
  }
  stopSpeaking()
  if (!speak(TTS_SAMPLE, rate)) {
    return { ok: false, message: '소리를 재생하지 못했습니다. 휴대폰 음량을 확인하세요.' }
  }
  const voice = koreanVoice()
  const name = voice?.name || voice?.lang || ''
  return {
    ok: true,
    message: name
      ? `한국어 음성(${name})으로 읽습니다. 안 들리면 음량과 이어폰을 확인하세요.`
      : '한국어 음성이 기기에 없어 기본 음성으로 읽습니다. 안드로이드 설정 → 언어 및 입력 → 텍스트 음성 변환에서 한국어 음성을 설치하세요.',
  }
}
