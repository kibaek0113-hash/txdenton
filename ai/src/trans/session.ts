// 🌐 통역: one translation session, from the microphone to the lens (1.3.0).
//
// The engines were written for the stand-alone translation app; this file is the
// one place that starts whichever of them the wearer chose, keeps the
// conversation, paints the lens and makes the phone's list — and, just as
// importantly, the one place that stops all of it. Leaving the 통역 tab calls
// `stop()`: the socket closes, the microphone timer and the render timer are
// cleared, and the voice stops, so 🎙️ 비서 and 📷 사진 run as light as they did
// before this tab existed (the Even WebView has one page and one microphone).
//
// The audio comes in through the app's own glasses bridge (`glasses.onAudio`),
// exactly like a question does — the tab has no microphone of its own.

import type { Glasses } from '../glasses'
import { bodyGeometry } from '../glasses'
import type { Settings as AppSettings } from '../settings'
import { startDeepgramStream, makeTextTranslator } from './deepgram'
import { engineLabel, hasEngineKey, missingKeyMessage, translateAudio } from './engine'
import type { GeminiResult } from './gemini'
import { startGeminiLiveStream, createAudioSink } from './gemini-live'
import { annotateKrw } from './currency'
import { lensErrorNote } from '../lenserror'
import { LANGUAGES } from './languages'
import { COMPACT_LINES, renderLens, type LensOptions } from './lens'
import { modeFromCommand, transStopCommand } from '../modes'
import { transSettings, type Settings } from './settings'
import { startLiveStream, type StreamHandlers, type TranslationStream } from './stream'
import { Transcript, MY_LANG, NOISE_LANG } from './transcript'

/** How often the lens may be redrawn while someone keeps talking. */
export const RENDER_DELAY_MS = 120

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
}

export interface TransSession {
  /** Feeds one chunk of PCM s16le from the glasses or phone microphone. */
  pushPcm(chunk: Uint8Array): void
  /** ⏸ 멈춤 / ▶ 다시. Returns true when it is now paused. */
  togglePause(): boolean
  get paused(): boolean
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
export function transStatusLine(paused: boolean, scene: string): string {
  const mode = scene === 'broadcast' ? '방송' : '대화'
  return paused ? `일시정지 · 톡: 다시 (${mode})` : `듣는 중 · 톡: 멈춤 (${mode})`
}

export function startTransSession(opts: TransSessionOptions): TransSession {
  const app = opts.app
  const s = transSettings(app)
  const transcript = new Transcript()
  const geo = bodyGeometry()

  let paused = false
  let closed = false
  let lastStatus = ''
  let renderTimer: ReturnType<typeof setTimeout> | null = null
  let renderQueued = false
  let busy = 0

  const lensOptions = (): LensOptions => ({
    maxWidth: geo.maxWidth,
    maxLines: Math.min(COMPACT_LINES, geo.maxLines),
    showMine: s.showMineOnLens,
    bilingual: s.bilingualLens,
    order: s.lensOrder,
    targetLang: s.targetLang,
    measure: measureLens,
  })

  const lines = (): TransLine[] =>
    transcript.view().map((u) => ({
      id: u.id,
      lang: u.lang,
      original: u.original,
      translation: u.translation,
      krw: s.showKrw && u.lang !== MY_LANG && u.lang !== NOISE_LANG ? annotateKrw(u.translation) : u.translation,
      live: u.live === true,
      who: whoLabel(u.lang),
    }))

  function paint(): void {
    if (closed) return
    opts.onLens(renderLens(transcript.view(), lensOptions()), lastStatus || transStatusLine(paused, s.listenScene))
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
      }
      if (u && r.language !== MY_LANG && r.translation && s.ttsKo && !stream?.handlesOwnVoice) {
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
        lastStatus = transStatusLine(paused, s.listenScene)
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
  let stoppedByVoice = false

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

  paint()

  return {
    engine: engineLabel(s),
    pushPcm(chunk: Uint8Array) {
      if (closed || stoppedByVoice) return
      stream?.sendPcm(chunk)
    },
    togglePause(): boolean {
      if (closed) return paused
      paused = !paused
      stream?.setPaused(paused)
      lastStatus = transStatusLine(paused, s.listenScene)
      opts.onStatus(paused ? 'busy' : 'ok', paused ? '통역을 잠깐 멈췄어요. 톡 하면 다시 듣습니다.' : `통역 중 · ${engineLabel(s)}`)
      paint()
      return paused
    },
    get paused(): boolean {
      return paused
    },
    stop() {
      if (closed) return
      closed = true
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
      lastStatus = transStatusLine(paused, s.listenScene)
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
