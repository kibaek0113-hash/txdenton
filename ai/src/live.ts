// Gemini Live (1.1.4, model `gemini-live-1` from 1.4.9): the real-time voice engine.
//
// Instead of recording a question, sending it to Whisper and waiting for a text
// answer, this streams the microphone straight to `gemini-live-1` over one
// stateful WebSocket (BidiGenerateContent). The model hears the wearer, answers
// in its own voice, and sends both transcripts back — so the lens and the phone
// fill in while the wearer is still listening.
//
// The spec, read from the Gemini API docs (December 2026):
//   WSS /ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent
//   first message  { setup: { model, generationConfig, systemInstruction, tools,
//                              inputAudioTranscription, outputAudioTranscription,
//                              realtimeInputConfig } }
//   voice          generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName
//                  (+ speechConfig.languageCode)
//
// 1.4.8: `speechConfig` was sent at the top of `setup`, where
// `BidiGenerateContentSetup` has no such field (it is a `GenerationConfig`
// field). The API could not parse the message, so every session closed with
// 1007 before `setupComplete` and the wearer only ever saw "Gemini Live가 이
// 요청을 거절했어요". Verified against ai.google.dev/api/live (the setup schema
// and `GenerationConfig`) and the Live API capabilities guide (voice, language,
// VAD, transcription), then moved beside `responseModalities`. The close reason
// is now shown too, so a refused field names itself on the phone.
//
// 1.4.9: the model moved from `gemini-4-live` to the GA `gemini-live-1`
// (released 2026-12-16). On BidiGenerateContent the setup schema is unchanged.
// `thinkingLevel` is left out, so the model runs its fast default (minimal).
// History seeding (`historyConfig`, `role: "model"` turns in clientContent) is
// not supported on `gemini-live-1` over BidiGenerateContent; the recent turns
// stay in `systemInstruction` (`historyBlock`) as before, which still works.
//   client         { realtimeInput: { audio: { data: base64, mimeType } } }
//                  { realtimeInput: { audioStreamEnd: true } }
//   server         { setupComplete }
//                  { serverContent: { modelTurn.parts[].inlineData, inputTranscription,
//                                     outputTranscription, turnComplete, interrupted } }
//                  { toolCall } { usageMetadata } { goAway }
//
// Audio is raw little-endian 16-bit PCM: 16 kHz in, 24 kHz out. The Google
// Search tool is attached so a question about today is looked up before it is
// answered, exactly like the Gemini text route.
//
// Everything above the socket (what the lens says, when a tap ends the turn, the
// fallback to Groq/Gemini) lives in main.ts; this file is the transport, the
// message reader and the 24 kHz player, so all of it can be tested without a
// microphone or a network.

import { buildSystemPrompt, parseAnswer, type Answer } from './ask'
import { clampTurn, contextMessages, type Turn } from './conversation'
import { extractPlacesFromLines, navPlaces, type NavPlace } from './navigation'
import type { GeoFix } from './location'
import { looksLocal } from './ask'
import type { Settings } from './settings'
import { shortPlaceName } from './weather'

/** The model id, as the Live API names it (`models/gemini-live-1` in setup). */
export const LIVE_MODEL = 'gemini-live-1'

/** The one endpoint that carries a live session. */
export const LIVE_WS =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent'

export const LIVE_INPUT_RATE = 16000
export const LIVE_OUTPUT_RATE = 24000
export const LIVE_INPUT_MIME = `audio/pcm;rate=${LIVE_INPUT_RATE}`
export const LIVE_OUTPUT_MIME = `audio/pcm;rate=${LIVE_OUTPUT_RATE}`

/** What the setup message asks for when the wearer saved no voice. */
export const DEFAULT_LIVE_VOICE = 'Kore'

/** One prebuilt Gemini Live voice the settings screen offers. */
export interface LiveVoiceChoice {
  id: string
  label: string
}

/**
 * 1.4.7: the Gemini Live voices the wearer can pick, each with a Korean word for
 * its tone. The id is the API's case-sensitive `prebuiltVoiceConfig.voiceName`.
 */
export const LIVE_VOICES: readonly LiveVoiceChoice[] = [
  { id: 'Kore', label: 'Kore · 여성 · 차분함' },
  { id: 'Aoede', label: 'Aoede · 여성 · 밝음' },
  { id: 'Charon', label: 'Charon · 남성 · 차분함' },
  { id: 'Puck', label: 'Puck · 남성 · 또렷함' },
  { id: 'Fenrir', label: 'Fenrir · 남성 · 묵직함' },
  { id: 'Orus', label: 'Orus · 남성 · 단단함' },
]

/** True when the name is one of the offered voices. A typed name from an older install still works. */
export function isLiveVoice(id: unknown): boolean {
  return typeof id === 'string' && LIVE_VOICES.some((v) => v.id === id)
}

/** The Korean label for a voice id, or the id itself when it is not one of the offered ones. */
export function liveVoiceLabel(id: string): string {
  return LIVE_VOICES.find((v) => v.id === id)?.label ?? id
}

/** A handshake that has not finished by now is not going to. */
export const LIVE_SETUP_TIMEOUT_MS = 10000
/**
 * After the socket's `error` event, how long the `close` that carries the code and
 * reason is waited for before the generic message is used (1.4.8).
 */
export const LIVE_ERROR_GRACE_MS = 1500
/** After the tap that ends the question, the answer must start within this. */
export const LIVE_TURN_TIMEOUT_MS = 30000
/** A session that failed is left alone for this long, then tried again. */
export const LIVE_COOLDOWN_MS = 10 * 60 * 1000
/** The pause after the last word that ends the question by itself. */
export const LIVE_SILENCE_MS = 900

/**
 * Words speech recognition should spell right in the input transcript ("쌀국수"
 * not "쌀구수"). 1.4.3: the trip's names are no longer fixed here — the live setup
 * appends the place the phone reports (see `liveVocabulary`), and the rest is what
 * the wearer says any day: the clock, the weather, the news, the bus, prices.
 */
export const LIVE_VOCABULARY = [
  '날씨',
  '일정',
  '뉴스',
  '버스',
  '지하철',
  '길찾기',
  '맛집',
  '주식',
  '환율',
  '통역',
  '번역',
  '쌀국수',
  '이븐 G2',
]

/**
 * The vocabulary for one session: the everyday words plus the place the wearer is
 * in, so a neighbourhood name they say comes back spelled as the map spells it.
 */
export function liveVocabulary(place?: string): string[] {
  const name = shortPlaceName(place)
  if (!name || LIVE_VOCABULARY.includes(name)) return [...LIVE_VOCABULARY]
  return [...LIVE_VOCABULARY, name]
}

/** The voice and language a live answer comes back in. */
export interface LiveVoiceOptions {
  /** A prebuilt voice name from Google's library. */
  voice?: string
  /** BCP-47 locale for the voice. Korean, because the wearer is Korean. */
  language?: string
  /** The pause that ends the question (server-side VAD). */
  silenceMs?: number
}

export interface LiveSetupOptions extends LiveVoiceOptions {
  now?: Date
  /** Where the wearer is standing, when the phone or the relay said so. */
  location?: GeoFix | null
  /** The question is about a place around the wearer. */
  local?: boolean
  /** Look things up with Google Search (the 실시간 검색 switch). */
  search?: boolean
  /** The recent turns, so a follow-up ("그럼 2번은?") makes sense. */
  turns?: readonly Turn[]
}

/** The socket URL for one API key. WebSocket URLs take no headers. */
export function liveUrl(apiKey: string): string {
  const key = apiKey.trim()
  return `${LIVE_WS}?key=${encodeURIComponent(key)}`
}

/**
 * The recent turns, written into the instructions. A live session is a new
 * connection with no memory of the last one, and the wearer expects "그럼 2번은?"
 * to work across taps exactly as it does on the text route.
 */
export function historyBlock(turns: readonly Turn[] = []): string {
  const messages = contextMessages(turns, 6)
  if (!messages.length) return ''
  const lines = messages.map(
    (m) => `${m.role === 'user' ? 'wearer' : 'you'}: ${clampTurn(m.content).replace(/\s+/g, ' ')}`,
  )
  return `\n\nRecent turns of this conversation, oldest first. Use them for follow-ups; never read them out or mention them:\n${lines.join('\n')}`
}

/**
 * The first message of the session. `models/gemini-live-1` is the resource name
 * the API expects; the response is audio only, because the transcripts come back
 * as `inputTranscription`/`outputTranscription` and the lens is built from them.
 */
export function buildLiveSetup(opts: LiveSetupOptions = {}): Record<string, unknown> {
  const now = opts.now ?? new Date()
  const search = opts.search !== false
  const language = opts.language || 'ko-KR'
  const prompt =
    buildSystemPrompt(now, {
      search,
      spoken: true,
      location: opts.location ?? null,
      local: opts.local === true,
    }) + historyBlock(opts.turns)
  return {
    setup: {
      model: `models/${LIVE_MODEL}`,
      generationConfig: {
        responseModalities: ['AUDIO'],
        temperature: 0.6,
        // 1.4.8: the voice lives inside generationConfig (`GenerationConfig.
        // speechConfig`). At the top of `setup` it is an unknown field and the
        // whole message is refused with 1007.
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName: opts.voice || DEFAULT_LIVE_VOICE },
          },
          // Without this the prebuilt voices are conditioned on en-US, which
          // pulls a Korean answer into an English accent.
          languageCode: language,
        },
      },
      systemInstruction: { parts: [{ text: prompt }] },
      // Google Search is the same tool the text route uses; without it the model
      // would refuse the weather, prices and today's news it cannot know.
      ...(search ? { tools: [{ googleSearch: {} }] } : {}),
      inputAudioTranscription: {
        languageCodes: [language],
        customVocabulary: liveVocabulary(opts.location?.label),
      },
      outputAudioTranscription: {},
      // End of speech is the server's call; the pause is the wearer's.
      realtimeInputConfig: {
        automaticActivityDetection: {
          prefixPaddingMs: 200,
          silenceDurationMs: opts.silenceMs ?? LIVE_SILENCE_MS,
          startOfSpeechSensitivity: 'START_SENSITIVITY_HIGH',
          endOfSpeechSensitivity: 'END_SENSITIVITY_HIGH',
        },
      },
    },
  }
}

// ── Bytes ───────────────────────────────────────────────────────────────────

/** Raw PCM bytes as the base64 string a realtimeInput carries. */
export function pcmToBase64(bytes: Uint8Array): string {
  let bin = ''
  // Chunked so a long recording cannot blow the argument limit of String.fromCharCode.
  const step = 0x8000
  for (let i = 0; i < bytes.length; i += step) {
    bin += String.fromCharCode(...bytes.subarray(i, i + step))
  }
  return btoa(bin)
}

export function base64ToPcm(b64: string): Uint8Array {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

/** Little-endian PCM s16le to the float samples an AudioBuffer takes. */
export function pcm16ToFloat(bytes: Uint8Array): Float32Array {
  const n = Math.floor(bytes.length / 2)
  const out = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const v = (bytes[i * 2] | (bytes[i * 2 + 1] << 8)) & 0xffff
    out[i] = (v >= 0x8000 ? v - 0x10000 : v) / 0x8000
  }
  return out
}

/** Milliseconds of sound in one PCM chunk at `rate`. */
export function pcmMs(bytes: Uint8Array, rate = LIVE_OUTPUT_RATE): number {
  return Math.round((bytes.length / 2 / rate) * 1000)
}

// ── Messages ────────────────────────────────────────────────────────────────

export interface LiveUpdate {
  /** The server accepted the setup; audio may flow. */
  setupComplete: boolean
  /** One 24 kHz PCM chunk of the model's voice. */
  audio: Uint8Array | null
  /** What the wearer said (fragments, in order). */
  inputText: string
  /** What the model said (fragments, in order). */
  outputText: string
  /** The model finished this turn. */
  turnComplete: boolean
  /** The wearer spoke over the model; its answer was cut. */
  interrupted: boolean
  /** The model asked for a tool (Google Search is server-side, so only noted). */
  toolCall: boolean
  /** An error the server reported in-band. */
  error: { code: number; message: string } | null
}

const EMPTY_UPDATE: LiveUpdate = {
  setupComplete: false,
  audio: null,
  inputText: '',
  outputText: '',
  turnComplete: false,
  interrupted: false,
  toolCall: false,
  error: null,
}

function textOf(v: unknown): string {
  if (typeof v === 'string') return v
  if (v && typeof v === 'object') {
    const t = (v as { text?: unknown }).text
    if (typeof t === 'string') return t
  }
  return ''
}

/**
 * Reads one server message. The Live API sends JSON text frames, but a binary
 * frame (or a Blob) is decoded as UTF-8 too, so no message is silently lost.
 * `null` means "not a live message" — a keep-alive or half-written frame.
 */
export function parseLiveMessage(raw: unknown): LiveUpdate | null {
  let json: unknown = raw
  if (typeof raw === 'string') {
    try {
      json = JSON.parse(raw)
    } catch {
      return null
    }
  } else if (raw instanceof Uint8Array) {
    try {
      json = JSON.parse(new TextDecoder().decode(raw))
    } catch {
      return null
    }
  } else if (raw instanceof ArrayBuffer) {
    try {
      json = JSON.parse(new TextDecoder().decode(new Uint8Array(raw)))
    } catch {
      return null
    }
  }
  if (!json || typeof json !== 'object' || Array.isArray(json)) return null
  const msg = json as Record<string, unknown>
  const update: LiveUpdate = { ...EMPTY_UPDATE }

  const err = msg.error as { code?: unknown; message?: unknown; status?: unknown } | undefined
  if (err && typeof err === 'object') {
    update.error = {
      code: typeof err.code === 'number' ? err.code : 0,
      message: typeof err.message === 'string' ? err.message : typeof err.status === 'string' ? err.status : '',
    }
  }

  if (msg.setupComplete) update.setupComplete = true
  if (msg.toolCall) update.toolCall = true

  const content = msg.serverContent as Record<string, unknown> | undefined
  if (content && typeof content === 'object') {
    if (content.turnComplete === true) update.turnComplete = true
    if (content.interrupted === true) update.interrupted = true
    update.inputText = textOf(content.inputTranscription) || textOf(content.interimInputTranscription)
    update.outputText = textOf(content.outputTranscription)

    const turn = content.modelTurn as { parts?: unknown } | undefined
    const parts = Array.isArray(turn?.parts) ? (turn!.parts as Record<string, unknown>[]) : []
    const chunks: Uint8Array[] = []
    for (const part of parts) {
      const inline = part?.inlineData as { data?: unknown; mimeType?: unknown } | undefined
      if (!inline || typeof inline.data !== 'string') continue
      const mime = typeof inline.mimeType === 'string' ? inline.mimeType : ''
      // Anything that is not audio (a thought, an image) is not for the earphones.
      if (mime && !mime.startsWith('audio/')) continue
      try {
        chunks.push(base64ToPcm(inline.data))
      } catch {
        /* a cut frame: the next one carries the rest */
      }
    }
    if (chunks.length) {
      const total = chunks.reduce((n, c) => n + c.length, 0)
      const all = new Uint8Array(total)
      let off = 0
      for (const c of chunks) {
        all.set(c, off)
        off += c.length
      }
      update.audio = all
    }
  }
  return update
}

/** Joins transcript fragments into one clean sentence-spaced string. */
export function joinTranscript(parts: readonly string[]): string {
  let out = ''
  for (const part of parts) {
    if (!part) continue
    if (!out) {
      out = part
      continue
    }
    // The API sends fragments that usually carry their own spaces; a missing one
    // between two Korean words would glue them, so add one only at a boundary.
    const glue = /[\s.!?,…]$/.test(out) || /^[\s.!?,…]/.test(part) ? '' : ' '
    out += glue + part
  }
  return out.replace(/\s+/g, ' ').trim()
}

// ── Errors ──────────────────────────────────────────────────────────────────

export class LiveError extends Error {
  constructor(
    message: string,
    /** The free quota is spent: a retry in a minute will not help either. */
    readonly rateLimited = false,
    /** The key or the account cannot use the model at all. */
    readonly fatal = false,
  ) {
    super(message)
  }
}

/**
 * Google's close reason, made safe for one line and short enough for the lens.
 * The reason is the diagnosis ("Unknown name \"speechConfig\" at 'setup'"), so
 * it is kept as it came instead of being replaced by a guess.
 */
export function shortReason(reason = '', max = 90): string {
  const clean = String(reason || '')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!clean) return ''
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean
}

/**
 * What a failed session means in the wearer's words. The interesting cases are
 * the free-tier limit (429), the Vietnam region block, and a model the key cannot
 * use — the three that decide whether the fallback to Groq matters.
 *
 * 1.4.8: a socket close code is the server's own verdict and is read before the
 * text, so a 1007 whose reason happens to say "not supported" is not mistaken for
 * a dead model; and 1007/1008 carry the reason the server gave, because that is
 * what names the field the setup got wrong.
 */
export function describeLiveError(code: number, message = ''): LiveError {
  const text = message || ''
  if (code === 1007 || code === 1008) {
    const why = shortReason(text)
    return new LiveError(
      `Gemini Live가 이 요청을 거절했어요.${why ? ` 서버: ${why}` : ''} 잠시 뒤 다시 시도해 주세요.`,
    )
  }
  if (code === 1011) {
    return new LiveError('Gemini Live 서버가 응답하지 않아요. 잠시 뒤 다시 시도해 주세요.')
  }
  if (code === 429 || /RESOURCE_EXHAUSTED|quota|rate limit/i.test(text)) {
    return new LiveError('Gemini Live 무료 사용량 한도에 걸렸어요. 잠시 뒤 다시 물어봐 주세요.', true)
  }
  if (/User location is not supported|location is not supported/i.test(text)) {
    return new LiveError('Gemini Live가 이 지역(베트남)에서는 막혀 있어요.', true)
  }
  if (
    code === 401 ||
    code === 403 ||
    /API key not valid|API_KEY_INVALID|API key expired|PERMISSION_DENIED|UNAUTHENTICATED/i.test(text)
  ) {
    return new LiveError('Gemini 키가 올바르지 않아요. 설정에서 키를 확인해 주세요.', false, true)
  }
  if (code === 404 || /model[^.\n]*not found|does not exist|model is not supported|unsupported model/i.test(text)) {
    return new LiveError('이 Gemini 키로는 Gemini Live를 쓸 수 없어요.', false, true)
  }
  return new LiveError(
    text ? `Gemini Live 오류: ${text}` : 'Gemini Live에 연결하지 못했어요. 인터넷을 확인해 주세요.',
  )
}

/** The one line the phone shows when the live route steps aside. */
export function liveFailureNote(error: unknown): string {
  const base =
    error instanceof LiveError
      ? error.message
      : 'Gemini Live가 지금 응답하지 않아요. 잠시 뒤 다시 시도해 주세요.'
  return `${base} 이번에는 원래대로(Groq·Gemini) 답할게요.`
}

// ── Socket ──────────────────────────────────────────────────────────────────

/**
 * The little of `WebSocket` this module uses, so a fake one can drive the
 * session in a test (the browser preview and the Even WebView both give the real
 * one, with the same members).
 */
export interface LiveSocket {
  send(data: string): void
  close(code?: number, reason?: string): void
  onopen: (() => void) | null
  onmessage: ((ev: { data: unknown }) => void) | null
  onclose: ((ev: { code?: number; reason?: string }) => void) | null
  onerror: ((ev: unknown) => void) | null
}

export type LiveSocketFactory = (url: string) => LiveSocket

/** The real socket. `binaryType` keeps a binary frame readable. */
export function browserSocket(url: string): LiveSocket {
  const ws = new WebSocket(url)
  ws.binaryType = 'arraybuffer'
  return ws as unknown as LiveSocket
}

export interface LiveTurn {
  /** What the wearer said, as the model heard it. */
  heard: string
  /** What the model said, from its own output transcription. */
  said: string
  /** How much audio came back (0 means nothing was played). */
  audioMs: number
  /** The wearer talked over the answer. */
  interrupted: boolean
}

export interface LiveSessionOptions extends LiveSetupOptions {
  apiKey: string
  /** Injected in tests; the real WebSocket otherwise. */
  socket?: LiveSocketFactory
  /** Each 24 kHz chunk, as it arrives: the player queues it. */
  onAudio?: (pcm: Uint8Array) => void
  /** The wearer's words while they speak (`final` after the turn ends). */
  onHeard?: (text: string, final: boolean) => void
  /** The model's spoken words, as they come. */
  onSaid?: (text: string) => void
}

/**
 * One live session: one socket, one question, one answer. A new question opens a
 * new session — the API keeps its own history per connection, and the app's
 * conversation is handed over in the prompt already.
 */
export class LiveSession {
  private socket: LiveSocket | null = null
  private readonly options: LiveSessionOptions
  private readonly heardParts: string[] = []
  private readonly saidParts: string[] = []
  private audioMs = 0
  private ready = false
  private completed = false
  private interrupted = false
  private closed = false
  private error: LiveError | null = null
  private resolveTurn: ((turn: LiveTurn) => void) | null = null
  private rejectTurn: ((e: unknown) => void) | null = null

  constructor(options: LiveSessionOptions) {
    this.options = options
  }

  /** True once the setup was accepted and audio can be sent. */
  get isReady(): boolean {
    return this.ready
  }

  /** What the wearer has said so far, joined. */
  get heard(): string {
    return joinTranscript(this.heardParts)
  }

  /** What the model has said so far, joined. */
  get said(): string {
    return joinTranscript(this.saidParts)
  }

  get audioLengthMs(): number {
    return this.audioMs
  }

  /**
   * Connects, sends the setup and waits for `setupComplete`. A rejection is a
   * `LiveError` the caller can turn into a fallback.
   */
  async open(): Promise<void> {
    const factory = this.options.socket ?? browserSocket
    let socket: LiveSocket
    try {
      socket = factory(liveUrl(this.options.apiKey))
    } catch {
      throw new LiveError('Gemini Live에 연결하지 못했어요. 인터넷을 확인해 주세요.')
    }
    this.socket = socket

    const settled = new Promise<void>((resolve, reject) => {
      let done = false
      const finish = (err?: LiveError) => {
        if (done) return
        done = true
        clearTimeout(timer)
        if (err) reject(err)
        else resolve()
      }
      const timer = setTimeout(
        () => this.fail(new LiveError('Gemini Live가 응답하지 않아요. 잠시 뒤 다시 시도해 주세요.')),
        LIVE_SETUP_TIMEOUT_MS,
      )
      this.settleOpen = (err) => finish(err)
    })

    socket.onopen = () => {
      try {
        socket.send(JSON.stringify(buildLiveSetup(this.options)))
      } catch {
        this.fail(new LiveError('Gemini Live에 질문을 보내지 못했어요.'))
      }
    }
    socket.onmessage = (ev) => this.handle(ev?.data)
    socket.onerror = () => {
      // A handshake refusal (a bad key, a blocked region, a setup field the API
      // cannot read) arrives here first and the `close` that follows carries the
      // code and reason. Failing here at once would hide that 1007/1008 behind
      // "check the internet", so the close gets a moment to arrive.
      if (this.ready || this.closed || this.errorTimer) return
      this.errorTimer = setTimeout(() => {
        this.errorTimer = null
        // The setup may have been accepted while this waited.
        if (this.ready || this.closed) return
        this.fail(new LiveError('Gemini Live에 연결하지 못했어요. 인터넷과 키를 확인해 주세요.'))
      }, LIVE_ERROR_GRACE_MS)
    }
    socket.onclose = (ev) => {
      this.clearErrorTimer()
      if (this.closed || this.completed) {
        this.closed = true
        return
      }
      const code = typeof ev?.code === 'number' ? ev.code : 0
      const reason = typeof ev?.reason === 'string' ? ev.reason : ''
      this.fail(describeLiveError(code, reason || this.lastInBandError))
    }

    return settled
  }

  /** Resolver for the handshake; set inside `open`. */
  private settleOpen: (err?: LiveError) => void = () => {}

  /** An error the server sent in a message, kept for the close that follows. */
  private lastInBandError = ''

  /** The wait for `close` after `error`, so the close code is not lost. */
  private errorTimer: ReturnType<typeof setTimeout> | null = null

  private clearErrorTimer(): void {
    if (this.errorTimer) {
      clearTimeout(this.errorTimer)
      this.errorTimer = null
    }
  }

  /**
   * Streams one chunk of the microphone. Chunks that arrive before the setup is
   * complete are dropped: the API refuses realtime input before `setupComplete`,
   * and a dropped syllable at the very start is better than a dead session.
   */
  sendAudio(pcm: Uint8Array): void {
    if (!this.ready || this.completed || this.closed || !this.socket) return
    if (!pcm.length) return
    try {
      this.socket.send(
        JSON.stringify({
          realtimeInput: { audio: { data: pcmToBase64(pcm), mimeType: LIVE_INPUT_MIME } },
        }),
      )
    } catch {
      /* a socket closing under us: the turn timeout reports it */
    }
  }

  /**
   * Ends the question (a tap, or the pause the recorder heard) and waits for the
   * answer. `audioStreamEnd` tells the server the microphone is off, so its VAD
   * commits the end of speech instead of waiting for more sound.
   */
  async endTurn(): Promise<LiveTurn> {
    if (this.error) throw this.error
    if (this.completed) return this.turn()
    // A tap while the handshake is still running: say so now instead of leaving
    // the lens on "답하는 중" for the whole turn timeout.
    if (!this.ready) throw new LiveError('Gemini Live 연결이 아직 끝나지 않았어요. 다시 시도해 주세요.')
    const socket = this.socket
    if (socket && this.ready && !this.closed) {
      try {
        socket.send(JSON.stringify({ realtimeInput: { audioStreamEnd: true } }))
      } catch {
        /* the wait below reports a dead socket */
      }
    }
    const turn = new Promise<LiveTurn>((resolve, reject) => {
      this.resolveTurn = resolve
      this.rejectTurn = reject
    })
    const timer = setTimeout(() => {
      this.fail(new LiveError('답이 너무 늦어요. 잠시 뒤에 다시 물어봐 주세요.'))
    }, LIVE_TURN_TIMEOUT_MS)
    try {
      return await turn
    } finally {
      clearTimeout(timer)
    }
  }

  /** The transcript so far, even when the session failed midway. */
  get partial(): LiveTurn {
    return this.turn()
  }

  private turn(): LiveTurn {
    return {
      heard: this.heard,
      said: this.said,
      audioMs: this.audioMs,
      interrupted: this.interrupted,
    }
  }

  /** The answer as the lens and the phone show it: headline, lines, detail. */
  answer(): Answer & { places?: NavPlace[] } {
    const said = this.said.trim()
    const heard = this.heard.trim()
    if (!said) return { headline: '', lines: [], detail: '' }
    const parsed = parseAnswer(said)
    const local = looksLocal(heard)
    const places = parsed.places?.length
      ? navPlaces(parsed.places)
      : extractPlacesFromLines(parsed.lines, { local })
    return { ...parsed, ...(places.length ? { places } : {}) }
  }

  /** The wearer stopped the answer (double tap): close and stay quiet. */
  cancel(): void {
    this.closed = true
    this.completed = true
    this.clearErrorTimer()
    this.rejectTurn?.(new LiveError('정지했어요.'))
    this.resolveTurn = null
    this.rejectTurn = null
    try {
      this.socket?.close(1000, 'cancelled')
    } catch {
      /* already gone */
    }
    this.socket = null
  }

  /** Closes after a finished answer. */
  close(): void {
    this.closed = true
    this.clearErrorTimer()
    try {
      this.socket?.close(1000, 'done')
    } catch {
      /* already gone */
    }
    this.socket = null
  }

  private handle(raw: unknown): void {
    const update = parseLiveMessage(raw)
    if (!update) return
    if (update.error) {
      this.lastInBandError = update.error.message
      this.fail(describeLiveError(update.error.code, update.error.message))
      return
    }
    if (update.setupComplete) {
      this.ready = true
      // An `error` event that came before the setup finished is moot now.
      this.clearErrorTimer()
      this.settleOpen()
    }
    if (update.inputText) {
      this.heardParts.push(update.inputText)
      this.options.onHeard?.(this.heard, false)
    }
    if (update.audio) {
      this.audioMs += pcmMs(update.audio)
      this.options.onAudio?.(update.audio)
    }
    if (update.outputText) {
      this.saidParts.push(update.outputText)
      this.options.onSaid?.(this.said)
    }
    if (update.interrupted) this.interrupted = true
    if (update.turnComplete) {
      this.completed = true
      this.options.onHeard?.(this.heard, true)
      if (this.resolveTurn) {
        this.resolveTurn(this.turn())
        this.resolveTurn = null
        this.rejectTurn = null
      }
    }
  }

  private fail(error: LiveError): void {
    if (this.closed) return
    this.clearErrorTimer()
    if (!this.error) this.error = error
    this.closed = true
    this.settleOpen(error)
    this.rejectTurn?.(this.error)
    this.resolveTurn = null
    this.rejectTurn = null
    try {
      this.socket?.close(1000, 'error')
    } catch {
      /* already gone */
    }
    this.socket = null
  }
}

// ── The player ──────────────────────────────────────────────────────────────

export interface LivePlayer {
  /** Queues one 24 kHz PCM chunk; playback is gapless across chunks. */
  enqueue(pcm: Uint8Array): void
  /** Cuts the queued voice, keeping the context for the next chunk. */
  stop(): void
  /** Stops and closes the audio context (a new question opens a new player). */
  close(): void
  /** Milliseconds of audio handed to the speakers. */
  readonly playedMs: number
}

/**
 * Plays the model's 24 kHz PCM through the phone, so the wearer hears it in the
 * Bluetooth earphones while the lens shows the same words. `null` when this
 * WebView has no AudioContext — the caller then reads the transcript through the
 * MacroDroid webhook or the phone's own speech engine instead.
 */
export function createLivePlayer(rate = LIVE_OUTPUT_RATE): LivePlayer | null {
  if (typeof window === 'undefined') return null
  const Ctor =
    (window as unknown as { AudioContext?: typeof AudioContext }).AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!Ctor) return null
  let ctx: AudioContext
  try {
    ctx = new Ctor({ sampleRate: rate })
  } catch {
    try {
      ctx = new Ctor()
    } catch {
      return null
    }
  }
  const sources = new Set<AudioBufferSourceNode>()
  let nextAt = 0
  let playedMs = 0
  const resume = () => {
    if (ctx.state === 'suspended') void ctx.resume().catch(() => {})
  }
  resume()
  try {
    document.addEventListener('pointerdown', resume)
  } catch {
    /* a host without events: the first click already resumed it */
  }

  return {
    get playedMs() {
      return playedMs
    },
    enqueue(pcm: Uint8Array) {
      const samples = pcm16ToFloat(pcm)
      if (!samples.length) return
      resume()
      const buffer = ctx.createBuffer(1, samples.length, rate)
      buffer.copyToChannel(samples as Float32Array<ArrayBuffer>, 0)
      const source = ctx.createBufferSource()
      source.buffer = buffer
      source.connect(ctx.destination)
      // A small lead keeps the first chunk from starting on top of a busy graph;
      // after that each chunk is placed where the previous one ends.
      const at = Math.max(ctx.currentTime + 0.05, nextAt)
      try {
        source.start(at)
      } catch {
        return
      }
      nextAt = at + buffer.duration
      playedMs += Math.round(buffer.duration * 1000)
      sources.add(source)
      source.onended = () => sources.delete(source)
    },
    stop() {
      for (const source of sources) {
        try {
          source.stop()
        } catch {
          /* already finished */
        }
      }
      sources.clear()
      nextAt = 0
    },
    close() {
      this.stop()
      try {
        document.removeEventListener('pointerdown', resume)
      } catch {
        /* no document events */
      }
      void ctx.close().catch(() => {})
    },
  }
}

// ── Settings helpers (pure, so the UI and the flow cannot disagree) ──────────

/** True when the wearer chose the live voice mode. */
export function liveMode(settings: Settings): boolean {
  return settings.llm === 'live'
}

/**
 * True when a live question can be tried now: a Gemini key is saved and the
 * route is not in its cooldown after a quota or socket failure.
 */
export function liveAvailable(settings: Settings, downUntil = 0, now = Date.now()): boolean {
  return !!settings.geminiKey.trim() && now >= downUntil
}

/** Said while the microphone is open in live mode. */
export const LIVE_HINT =
  '그냥 말하면 돼요. 잠깐 멈추면 바로 답해요 · 다시 톡: 말 끝내기 · 두 번 톡: 정지.'

/** What the lens says while the live microphone is open. */
export const LIVE_LENS_BODY = '말씀하세요…\n실시간으로 듣고 있어요.'
