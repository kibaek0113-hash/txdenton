// 폰의 한국어 음성(Web Speech API). Even 앱의 WebView 에서는 막혀 있어서 그때는
// MacroDroid 웹훅(webhook.ts)이 이어폰으로 읽는다. 기기 밖으로 나가는 것이 없고
// 키도 필요 없다.

export const TTS_LANG = 'ko-KR'
export const DEFAULT_TTS_RATE = 1
export const MIN_TTS_RATE = 0.6
export const MAX_TTS_RATE = 1.4

export const TTS_SAMPLE = '안녕하세요. 이븐 내비입니다. 이렇게 길을 안내합니다.'

export const NO_SPEECH_TEXT =
  'Even 앱 화면에서는 기기 보안상 음성 읽기가 지원되지 않습니다. 설정에 MacroDroid 웹훅을 넣으면 이어폰으로 안내합니다.'

let current: SpeechSynthesisUtterance | null = null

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

export function speechAvailable(): boolean {
  return !!synth() && !!utteranceCtor()
}

export function clampTtsRate(rate: number): number {
  if (!Number.isFinite(rate)) return DEFAULT_TTS_RATE
  return Math.min(MAX_TTS_RATE, Math.max(MIN_TTS_RATE, rate))
}

export function isSpeaking(): boolean {
  return current !== null
}

/** 기기에 깔린 한국어 음성(있으면 이름을 보여 준다). */
export function koreanVoice(): SpeechSynthesisVoice | undefined {
  const s = synth()
  if (!s) return undefined
  let list: SpeechSynthesisVoice[] = []
  try {
    list = s.getVoices() ?? []
  } catch {
    return undefined
  }
  return (
    list.find((v) => (v.lang ?? '').toLowerCase() === TTS_LANG.toLowerCase()) ??
    list.find((v) => (v.lang ?? '').toLowerCase().startsWith('ko'))
  )
}

/** 한 줄 읽기. 읽을 수 없는 화면이면 false. */
export function speak(text: string, rate = DEFAULT_TTS_RATE): boolean {
  const s = synth()
  const Ctor = utteranceCtor()
  const line = String(text ?? '').trim()
  if (!s || !Ctor || !line) return false
  try {
    s.cancel()
    const u = new Ctor(line)
    u.lang = TTS_LANG
    u.rate = clampTtsRate(rate)
    u.onend = () => {
      current = null
    }
    u.onerror = () => {
      current = null
    }
    current = u
    s.speak(u)
    return true
  } catch {
    current = null
    return false
  }
}

export function stopSpeaking(): void {
  const s = synth()
  current = null
  try {
    s?.cancel()
  } catch {
    /* ignore */
  }
}

export function testSpeak(rate = DEFAULT_TTS_RATE): { ok: boolean; message: string } {
  if (!speechAvailable()) return { ok: false, message: NO_SPEECH_TEXT }
  return speak(TTS_SAMPLE, rate)
    ? { ok: true, message: '이어폰이나 폰 스피커에서 들리는지 확인하세요.' }
    : { ok: false, message: '소리를 재생하지 못했습니다. 휴대폰 음량을 확인하세요.' }
}
