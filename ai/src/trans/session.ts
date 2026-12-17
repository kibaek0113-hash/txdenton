// 🌐 통역: one translation session, from the microphone to the lens (1.3.0).
//
// The engines were written for the stand-alone translation app; this file is the
// one place that starts whichever of them the wearer chose, keeps the
// conversation, paints the lens and makes the phone's list — and, just as
// importantly, the one place that stops all of it. Leaving 통역 tab calls
// `stop()`: the socket closes, the microphone timer and the render timer are
// cleared, and the voice stops, so 🎙️ 비서 and 📷 사진 run as light as they did
// before this tab existed (the Even WebView has one page and one microphone).
//
// The audio comes in through the app's own glasses bridge (`glasses.onAudio`),
// exactly like a question does — the tab has no microphone of its own.
//
// 1.5.2 — the HomeLabs-style single conversation window:
//  - the lens is one page for the whole session; only the top line changes
//    (`듣는 중 · 톡: 말하기` / `● 말하세요 · 톡: 끝` / `변환 중…`), while the body
//    piles the conversation lines up and pushes older ones off the top;
//  - one temple/R1 tap enters 말하기 mode. What the wearer says in Korean is
//    captured here (the engine's ear is not fed), translated with the other
//    language, and returned with a `▶ 한글 발음` line under it. A second tap —
//    or simply stopping — sends it;
//  - while the engine runs, the lens is redrawn at most once per 120 ms and the
//    glasses themselves batch textContainerUpgrade writes at 120 ms (glasses.ts).
//
// Every engine result of the wearer's own Korean (`ko` with a translation) also
// gets its pronunciation line, whether it came from 말하기 mode or from the
// engine hearing Korean when “내 말도 통역” is on.

import type { Glasses } from '../glasses'
import { bodyGeometry } from '../glasses'
import type { Settings as AppSettings } from '../settings'
import { startDeepgramStream, makeTextTranslator } from './deepgram'
import { engineLabel, hasEngineKey, missingKeyMessage, translateAudio } from './engine'
import type { GeminiResult } from './gemini'
import { startGeminiLiveStream, createAudioSink } from './gemini-live'
import { annotateKrw } from './currency'
import { lensErrorNote } from '../lenserror'
import { LANGUAGES, koreanTarget } from './languages'
import { renderLens, type LensOptions } from './lens'
import { translateKoreanSpeech, readingAidFor, type KoreanSpeechResult } from './mine'
import { modeFromCommand, transStopCommand } from '../modes'
import { pronunciationFor } from './pronounce'
import { transSettings, type Settings } from './settings'
import { startLiveStream, type StreamHandlers, type TranslationStream } from './stream'
import { Transcript, MY_LANG, NOISE_LANG, type Utterance } from './transcript'
import { Segmenter } from './vad'

/** How often the lens may be redrawn while someone keeps talking. */
export const RENDER_DELAY_MS = 120

/** The three faces of the conversation window (1.5.2). */
export type TransUiState = 'listening' | 'speaking' | 'translating'

/** How long a silence ends the wearer's Korean utterance (a word boundary). */
export const SPEAK_END_SILENCE_MS = 800
/** One 말하기 utterance is cut here so a long monologue still comes back. */
export const SPEAK_MAX_UTTERANCE_MS = 12000
/** Less audio than this is a cough, not a sentence. */
export const SPEAK_MIN_SAMPLES = Math.round(16000 * 0.2)

/** One line of the conversation as the phone shows it. */
export interface TransLine {
  id: number
  lang: string
  original: string
  /** Korean for the other person, the target language for the wearer. */
  translation: string
  /** The translation with local prices turned into won (showKrw). */
  krw: string
  live: boolean
  /** `나`, the language's Korean name, or `소음`. */
  who: string
  /** 1.5.2: Korean-script reading of the wearer's Korean translation (`▶`-less). */
  pronunciation?: string
}

export interface TransSessionOptions {
  /** The app's settings record. */
  app: AppSettings
  glasses: Pick<Glasses, 'setText' | 'stopMic'>
  /** Paint the lens body; the status line is painted beside it. */
  onLens: (body: string, status: string) => void
  onStatus: (kind: 'ok' | 'busy' | 'error', text: string) => void
  onList: (lines: readonly TransLine[]) => void
  /** Read one Korean line through the phone (MacroDroid or the phone's voice). */
  onSpeak: (text: string) => void
  /** The wearer said or pressed "그만": the app leaves the tab. */
  onStopCommand: () => void
  /** Tests replace the engine; the app never passes this. */
  makeStream?: (handlers: StreamHandlers, s: Settings) => TranslationStream
  /** Tests replace the Korean speech translation; the app never passes this. */
  translateSpeech?: (pcm: Int16Array, s: Settings) => Promise<KoreanSpeechResult>
  /** Tests replace the reading-aid lookup; the app never passes this. */
  readingAid?: (text: string, s: Settings) => Promise<string>
}

export interface TransSession {
  /** Feeds one chunk of PCM s16le from the glasses or phone microphone. */
  pushPcm(chunk: Uint8Array): void
  /**
   * 1.5.2: one temple/R1 tap in the conversation window.
   * listening → 말하기 mode (`● 말하세요 · 톡: 끝`); speaking → send what was said
   * (or leave 말하기 mode when nothing was said). While paused it resumes.
   */
  tap(): void
  /** ⏸ 멈춤 / ▶ 다시 (the phone's button). Returns true when it is now paused. */
  togglePause(): boolean
  get paused(): boolean
  /** The face the top line is showing. */
  readonly state: TransUiState
  /** Ends everything this session owns. Safe to call twice. */
  stop(): void
  /** The engine in use, for the phone's status line. */
  readonly engine: string
  /** The conversation so far, for a test or a re-paint. */
  lines(): TransLine[]
  /** Repaints the lens from the conversation kept so far (a switch changed). */
  repaint(): void
  /** 🧹 기록 지우기: empties the conversation and the lens, keeping the session. */
  clear(): void
}

/** The engine's own name for the phone: Groq · Deepgram · Gemini 4 Live. */
export function transEngineLabel(app: AppSettings): string {
  return engineLabel(transSettings(app))
}

/** True when the chosen engine has the key it needs. */
export function transReady(app: AppSettings): boolean {
  return hasEngineKey(transSettings(app))
}

/** What to say when the engine's key is missing. */
export function transMissingKey(app: AppSettings): string {
  return missingKeyMessage(transSettings(app))
}

/** The lens line under the mode bar for a running session. */
export function transStatusLine(paused: boolean, scene: string, state: TransUiState = 'listening'): string {
  if (paused) {
    const mode = scene === 'broadcast' ? '방송' : '대화'
    return `일시정지 · 톡: 다시 (${mode})`
  }
  if (state === 'speaking') return '● 말하세요 · 톡: 끝'
  if (state === 'translating') return '변환 중…'
  return '듣는 중 · 톡: 말하기'
}

export function startTransSession(opts: TransSessionOptions): TransSession {
  const app = opts.app
  const s = transSettings(app)
  const transcript = new Transcript()
  const geo = bodyGeometry()
  const translateSpeech = opts.translateSpeech ?? translateKoreanSpeech
  const askReadingAid = opts.readingAid ?? readingAidFor
  const targetLang = koreanTarget(s.targetLang)

  let paused = false
  let closed = false
  let lastStatus = ''
  let renderTimer: ReturnType<typeof setTimeout> | null = null
  let renderQueued = false
  let busy = 0
  let uiState: TransUiState = 'listening'
  let capture: Segmenter | null = null
  let speakJob = 0
  let stoppedByVoice = false

  const lensOptions = (): LensOptions => ({
    maxWidth: geo.maxWidth,
    // 1.5.2: the whole body is the conversation window; older lines slide off
    // the top as new ones arrive.
    maxLines: geo.maxLines,
    showMine: s.showMineOnLens,
    bilingual: s.bilingualLens,
    order: s.lensOrder,
    targetLang: s.targetLang,
    measure: measureLens,
  })

  const lines = (): TransLine[] =>
    transcript.view().map((u) => {
      const line: TransLine = {
        id: u.id,
        lang: u.lang,
        original: u.original,
        translation: u.translation,
        krw: s.showKrw && u.lang !== MY_LANG && u.lang !== NOISE_LANG ? annotateKrw(u.translation) : u.translation,
        live: u.live === true,
        who: whoLabel(u.lang),
      }
      if (u.pronunciation) line.pronunciation = u.pronunciation
      return line
    })

  const statusNow = (): string => (lastStatus || transStatusLine(paused, s.listenScene, uiState))

  function paint(): void {
    if (closed) return
    opts.onLens(renderLens(transcript.view(), lensOptions()), statusNow())
    opts.onList(lines())
  }

  /** The lens is redrawn at most once per RENDER_DELAY_MS while speech runs. */
  function schedulePaint(): void {
    if (closed) return
    if (renderTimer) {
      renderQueued = true
      return
    }
    paint()
    renderTimer = setTimeout(() => {
      renderTimer = null
      if (renderQueued) {
        renderQueued = false
        schedulePaint()
      }
    }, RENDER_DELAY_MS)
  }

  /** Updates the top status line alone and repaints the lens. */
  function setStatusLine(): void {
    lastStatus = transStatusLine(paused, s.listenScene, uiState)
    schedulePaint()
  }

  /**
   * 1.5.2: the 한글 발음 line for a Korean line that the engine translated
   * (when “내 말도 통역” is on, or Gemini 4 Live heard Korean). Vietnamese and
   * kana-only Japanese are read here on the spot; Japanese kanji, Chinese and
   * other languages ask for the kana / pinyin reading once and repaint.
   */
  function attachPronunciation(u: Utterance): void {
    if (!u || u.lang !== MY_LANG || !u.translation) return
    const known = pronunciationFor(u.translation, targetLang)
    if (known) {
      if (transcript.setPronunciation(u.id, known)) schedulePaint()
      return
    }
    if (targetLang === 'vi') return
    const id = u.id
    const text = u.translation
    void (async () => {
      try {
        const aid = await askReadingAid(text, s)
        if (closed) return
        const pron = pronunciationFor(text, targetLang, aid)
        if (pron && transcript.setPronunciation(id, pron)) schedulePaint()
      } catch {
        /* no reading: the line stays as translated */
      }
    })()
  }

  const handlers: StreamHandlers = {
    onFinal(r: GeminiResult, key: string) {
      if (closed) return
      const u = transcript.commit(key, r.language, r.original, r.translation)
      // The wearer's own Korean is where "그만" arrives: it is recognised long
      // before any phone button is reachable.
      if (u && r.language === MY_LANG) {
        if (transStopCommand(u.original)) {
          stoppedByVoice = true
          // The phone still shows what it heard, so "그만" is not a line that
          // vanished — then the tab closes.
          opts.onList(lines())
          opts.onStopCommand()
          return
        }
        // "비서" alone is the same wish, and the tab command table already knows
        // every way the wearer says it.
        if (modeFromCommand(u.original) === 'assistant') {
          stoppedByVoice = true
          opts.onList(lines())
          opts.onStopCommand()
          return
        }
        attachPronunciation(u)
      }
      if (u && r.translation && s.ttsKo && !stream?.handlesOwnVoice) {
        // The Korean translation of the other person's line, or the other
        // language my own Korean became (to say it aloud when the reading is
        // not the way the wearer wants to speak it).
        opts.onSpeak(r.translation)
      }
      schedulePaint()
    },
    onInterim(r: GeminiResult, key: string) {
      if (closed) return
      transcript.setLive(key, r.language, r.original, r.translation)
      schedulePaint()
    },
    onStatus(status, detail) {
      if (closed) return
      if (status === 'live') {
        lastStatus = transStatusLine(paused, s.listenScene, uiState)
        opts.onStatus('ok', `통역 중 · ${engineLabel(s)}`)
      } else if (status === 'error') {
        // The lens gets the short reading of the error ("한도 초과 · 잠시 후
        // 재시도") while the phone keeps the engine's own sentence.
        const note = lensErrorNote(detail ?? '')
        lastStatus = `${note} · 톡: 다시`
        opts.onLens(renderLens(transcript.view(), lensOptions()), lastStatus)
        opts.onStatus('error', detail || '통역 연결에 문제가 있어요.')
        return
      }
      schedulePaint()
    },
    onBusy(n: number) {
      busy = n
      if (!closed) opts.onStatus(busy > 0 ? 'busy' : 'ok', busy > 0 ? '번역하는 중…' : `통역 중 · ${engineLabel(s)}`)
    },
  }

  let stream: TranslationStream | null = null

  if (opts.makeStream) {
    stream = opts.makeStream(handlers, s)
  } else if (s.engine === 'deepgram') {
    stream = startDeepgramStream(
      {
        apiKey: s.deepgramKey,
        mode: s.mode,
        targetLang: s.targetLang,
        hearKorean: s.mode === 'both' || s.showMineOnLens,
        scene: s.listenScene,
        model: s.deepgramModel,
        translate: makeTextTranslator(s),
        livePreview: s.livePreview,
      },
      handlers,
    )
  } else if (s.engine === 'gemini-live') {
    stream = startGeminiLiveStream(
      {
        apiKey: s.geminiKey,
        model: s.geminiLiveModel,
        targetLang: s.targetLang,
        mode: s.mode,
        // The Live model detects the language itself, so the wearer's own Korean
        // arrives as `ko` at no cost — and that is where the word "그만" is read.
        hearKorean: true,
        playAudio: s.ttsKo,
        livePreview: s.livePreview,
        translateMine: s.mode === 'both' ? makeMineTranslate(s) : undefined,
        audio: s.ttsKo ? createAudioSink() : null,
      },
      handlers,
    )
  } else {
    stream = startLiveStream(
      {
        translate: (pcm, kind) => translateAudio(pcm, s, { partial: kind === 'interim', allowKorean: s.mode === 'both' }),
        hasKey: hasEngineKey(s),
        missingKeyMessage: missingKeyMessage(s),
        sensitivity: s.sensitivity,
        scene: s.listenScene,
        livePreview: s.livePreview,
      },
      handlers,
    )
  }

  // ── 1.5.2: 말하기 mode ─────────────────────────────────────────────────────

  /** Back to listening to the other person (top line: 듣는 중 · 톡: 말하기). */
  function backToListening(note?: string): void {
    capture = null
    uiState = 'listening'
    setStatusLine()
    if (note) opts.onStatus('ok', note)
  }

  function startSpeaking(): void {
    uiState = 'speaking'
    capture = new Segmenter((pcm) => finishSpeaking(pcm), {
      sensitivity: 'high',
      scene: 'conversation',
      endSilenceMs: SPEAK_END_SILENCE_MS,
      minSpeechMs: 140,
      maxUtteranceMs: SPEAK_MAX_UTTERANCE_MS,
    })
    setStatusLine()
    opts.onStatus('ok', '말하세요. 다 말하면 다시 톡 하거나 잠깐 멈추면 보내요.')
  }

  /** The wearer tapped again: send what was said, or just leave 말하기 mode. */
  function stopSpeaking(): void {
    if (!capture) {
      backToListening()
      return
    }
    capture.flush()
    // flush() called finishSpeaking when something was actually spoken; if the
    // state is still 'speaking' nothing was heard and we simply go back.
    if (uiState === 'speaking') backToListening('들을 말이 없었어요.')
  }

  function finishSpeaking(pcm: Int16Array): void {
    capture = null
    if (closed) return
    if (pcm.length < SPEAK_MIN_SAMPLES) {
      backToListening('들을 말이 없었어요.')
      return
    }
    uiState = 'translating'
    setStatusLine()
    opts.onStatus('busy', '변환 중…')
    const job = ++speakJob
    translateSpeech(pcm, s).then(
      (r) => {
        if (closed || job !== speakJob) return
        uiState = 'listening'
        if (!r.korean || !r.translation) {
          setStatusLine()
          opts.onStatus('error', '알아듣지 못했어요. 다시 말해 주세요.')
          return
        }
        transcript.add(MY_LANG, r.korean, r.translation, Date.now(), r.pronunciation || undefined)
        setStatusLine()
        if (s.ttsKo) opts.onSpeak(r.translation)
        opts.onStatus('ok', `통역 중 · ${engineLabel(s)}`)
      },
      (e: unknown) => {
        if (closed || job !== speakJob) return
        uiState = 'listening'
        setStatusLine()
        opts.onStatus('error', e instanceof Error ? e.message : '말한 내용을 옮기지 못했어요. 다시 말해 주세요.')
      },
    )
  }

  /** ⏸ 멈춤 / ▶ 다시 — the phone's button (a tap resumes while paused). */
  function togglePause(): boolean {
    if (closed) return paused
    paused = !paused
    if (paused) {
      // A pause also ends 말하기 mode: the engine is the thing being paused.
      capture?.reset()
      capture = null
      uiState = 'listening'
    }
    stream?.setPaused(paused)
    lastStatus = transStatusLine(paused, s.listenScene, uiState)
    opts.onStatus(paused ? 'busy' : 'ok', paused ? '통역을 잠깐 멈췄어요. 톡 하면 다시 듣습니다.' : `통역 중 · ${engineLabel(s)}`)
    paint()
    return paused
  }

  paint()

  return {
    engine: engineLabel(s),
    get state(): TransUiState {
      return uiState
    },
    pushPcm(chunk: Uint8Array) {
      if (closed || stoppedByVoice) return
      // While the wearer is speaking Korean, the microphone belongs to that
      // sentence — the engine gets no audio (its socket stays open).
      if (uiState === 'speaking') {
        capture?.push(chunk)
        return
      }
      if (uiState === 'translating') return
      stream?.sendPcm(chunk)
    },
    tap() {
      if (closed) return
      if (paused) {
        togglePause()
        return
      }
      if (uiState === 'listening') startSpeaking()
      else if (uiState === 'speaking') stopSpeaking()
    },
    togglePause,
    get paused(): boolean {
      return paused
    },
    stop() {
      if (closed) return
      closed = true
      speakJob++
      capture?.reset()
      capture = null
      if (renderTimer) clearTimeout(renderTimer)
      renderTimer = null
      renderQueued = false
      try {
        stream?.stopAudio?.()
      } catch {
        /* the engine's voice is already gone */
      }
      try {
        stream?.close()
      } catch {
        /* a socket that has already closed needs nothing */
      }
      stream = null
      void opts.glasses.stopMic().catch(() => undefined)
    },
    lines,
    repaint() {
      lastStatus = transStatusLine(paused, s.listenScene, uiState)
      paint()
    },
    clear() {
      transcript.clear()
      paint()
    },
  }
}

/** Korean name for the phone's speaker column. */
function whoLabel(lang: string): string {
  if (lang === MY_LANG) return '나'
  if (lang === NOISE_LANG) return '소음'
  return LANGUAGES.find((l) => l.code === lang)?.nameKo ?? lang.toUpperCase()
}

/** My Korean → the other person's language, for the phone card (both mode). */
function makeMineTranslate(s: Settings): (text: string) => Promise<string> {
  // Reuses the same Groq-key-or-free-translator pair the Deepgram engine uses.
  const translator = makeTextTranslatorForMine(s)
  return (text) => translator(text)
}

/** The lens measures with the same font the answer lens uses. */
let measureLens: (text: string) => number = (text) => text.length * 8

/** The app installs the real width function (`getTextWidth`) before starting. */
export function setLensMeasure(fn: (text: string) => number): void {
  measureLens = fn
}

/** One finished Korean sentence → the other person's language. */
function makeTextTranslatorForMine(s: Settings): (text: string) => Promise<string> {
  // `makeTextTranslator` reads the target language from the settings it is
  // given, exactly what a both-mode translation needs.
  const translate = makeTextTranslator(s)
  return (text) => translate(text, 'final')
}
