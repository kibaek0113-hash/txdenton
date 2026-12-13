// 폰의 한국어 음성(Web Speech API)으로 기사를 읽는다. 기기 밖으로 나가는 것이
// 없고 키도 필요 없다. Even 앱의 WebView 에서는 이 API 가 막혀 있어서, 그때는
// MacroDroid 웹훅이 읽는다(webhook.ts).

export const TTS_LANG = 'ko-KR'
export const DEFAULT_TTS_RATE = 1
export const MIN_TTS_RATE = 0.6
export const MAX_TTS_RATE = 1.4

export const TTS_SAMPLE = '안녕하세요. 이븐 뉴스입니다. 이렇게 기사를 읽어 드립니다.'

export const NO_SPEECH_TEXT =
  'Even 앱 화면에서는 기기 보안상 음성 읽기가 지원되지 않습니다. 설정에 MacroDroid 웹훅을 넣으면 이어폰으로 읽어 줍니다.'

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
  return (globalThis as { SpeechSynthesisUtterance?: typeof SpeechSynthesisUtterance }).SpeechSynthesisUtterance
}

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

export function koreanVoice(): SpeechSynthesisVoice | undefined {
  const list = voices()
  return (
    list.find((v) => (v.lang ?? '').toLowerCase() === TTS_LANG.toLowerCase()) ??
    list.find((v) => (v.lang ?? '').toLowerCase().startsWith('ko'))
  )
}

export function isSpeaking(): boolean {
  return current !== null
}

/** 한 기사를 읽는다. 음성 엔진이 없으면 false. */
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
    s.cancel()
    s.speak(utt)
  } catch {
    finish(utt)
    return false
  }
  arm(utt, item)
  return true
}

/** 일부 WebView 는 onend 를 안 보낸다(화면 잠금 등). 길이로 시간을 재고 넘어간다. */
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

export function stopSpeaking(): void {
  pending = null
  current = null
  clearWatchdog()
  try {
    synth()?.cancel()
  } catch {
    /* 취소가 없는 호스트에서도 던지지 않는다 */
  }
}

export interface TtsCheck {
  ok: boolean
  message: string
}

/** “소리 테스트” 버튼. */
export function testSpeak(rate = DEFAULT_TTS_RATE): TtsCheck {
  if (!speechAvailable()) return { ok: false, message: NO_SPEECH_TEXT }
  stopSpeaking()
  if (!speak(TTS_SAMPLE, rate)) return { ok: false, message: '소리를 재생하지 못했습니다. 휴대폰 음량을 확인하세요.' }
  const voice = koreanVoice()
  const name = voice?.name || voice?.lang || ''
  return {
    ok: true,
    message: name
      ? `한국어 음성(${name})으로 읽습니다. 안 들리면 음량과 이어폰을 확인하세요.`
      : '한국어 음성이 기기에 없어 기본 음성으로 읽습니다. 안드로이드 설정 → 언어 및 입력 → 텍스트 음성 변환에서 한국어 음성을 설치하세요.',
  }
}
