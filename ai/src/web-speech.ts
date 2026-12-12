// The phone's own speech recognition, used when no Groq/Deepgram key is saved.
//
// It costs nothing and needs no key, but Android's recogniser finishes on its own
// pause and sometimes needs a network round trip, so it is the fallback rather
// than the default. Everything vendor-specific is wrapped here.

interface SpeechAlternative {
  transcript?: string
}
interface SpeechResult {
  isFinal: boolean
  length: number
  [index: number]: SpeechAlternative
}
interface SpeechResultList {
  length: number
  [index: number]: SpeechResult
}
interface SpeechEvent {
  resultIndex: number
  results: SpeechResultList
}
interface SpeechErrorEvent {
  error?: string
  message?: string
}
interface Recognition {
  lang: string
  continuous: boolean
  interimResults: boolean
  maxAlternatives: number
  start(): void
  stop(): void
  abort(): void
  onresult: ((e: SpeechEvent) => void) | null
  onerror: ((e: SpeechErrorEvent) => void) | null
  onend: (() => void) | null
}
type RecognitionCtor = new () => Recognition

export interface WebSpeechOptions {
  lang?: string
  /** Words as they are being recognised, for the phone screen. */
  onInterim?: (text: string) => void
  /** The finished question. */
  onFinal: (text: string) => void
  /** A reason the microphone or the recogniser failed. */
  onError?: (message: string) => void
  /** The recogniser ended without a final result (silence). */
  onEnd?: () => void
}

export interface WebSpeechHandle {
  stop(): void
  cancel(): void
}

function recognitionCtor(): RecognitionCtor | null {
  if (typeof window === 'undefined') return null
  const w = window as unknown as {
    SpeechRecognition?: RecognitionCtor
    webkitSpeechRecognition?: RecognitionCtor
  }
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null
}

export function webSpeechSupported(): boolean {
  return !!recognitionCtor()
}

const ERROR_MESSAGE: Record<string, string> = {
  // The Even app exposes the phone recogniser and then blocks it at runtime, so
  // "allow the microphone in Even app settings" is not a fix the wearer can
  // carry out — the app manifest already asks for the microphone. Name the route
  // that does work instead.
  'not-allowed': '이 화면에서는 폰 음성인식 마이크를 열 수 없어요. 설정에서 무료 Groq 키를 넣으면 말로 물을 수 있어요.',
  'service-not-allowed': 'Even 앱 화면에서는 폰 음성인식을 쓸 수 없어요. 설정에서 무료 Groq 키를 넣으면 말로 물을 수 있어요.',
  'audio-capture': '마이크를 찾지 못했어요. 설정에서 무료 Groq 키를 넣으면 안경·휴대폰 마이크로 알아들어요.',
  network: '폰 음성인식 서버에 연결하지 못했어요. 인터넷을 확인하거나 Groq 키를 넣어 주세요.',
  'no-speech': '잘 못 들었어요. 한 번만 다시 말해 주세요.',
}

/**
 * Starts the phone's recogniser. Returns null when this WebView has none, so the
 * caller can tell the wearer what to do instead of looking frozen.
 */
export function startWebSpeech(opts: WebSpeechOptions): WebSpeechHandle | null {
  const Ctor = recognitionCtor()
  if (!Ctor) return null
  let rec: Recognition
  try {
    rec = new Ctor()
  } catch {
    return null
  }
  let finished = false
  rec.lang = opts.lang ?? 'ko-KR'
  rec.continuous = false
  rec.interimResults = true
  rec.maxAlternatives = 1

  rec.onresult = (e) => {
    let interim = ''
    let final = ''
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const r = e.results[i]
      const text = r[0]?.transcript ?? ''
      if (r.isFinal) final += text
      else interim += text
    }
    if (interim.trim()) opts.onInterim?.(interim.trim())
    if (final.trim()) {
      finished = true
      try {
        rec.stop()
      } catch {
        /* it may already be stopping */
      }
      opts.onFinal(final.trim())
    }
  }

  rec.onerror = (e) => {
    const code = e.error ?? ''
    // "aborted" is what our own cancel() produces; it is not a failure.
    if (code === 'aborted') return
    finished = true
    opts.onError?.(ERROR_MESSAGE[code] ?? '음성인식을 하지 못했어요. 다시 말해 주세요.')
  }

  rec.onend = () => {
    if (!finished) {
      finished = true
      opts.onEnd?.()
    }
  }

  try {
    rec.start()
  } catch {
    return null
  }

  return {
    stop() {
      try {
        rec.stop()
      } catch {
        /* already stopped */
      }
    },
    cancel() {
      finished = true
      try {
        rec.abort()
      } catch {
        /* already stopped */
      }
    },
  }
}
