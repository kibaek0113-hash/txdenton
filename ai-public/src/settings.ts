import { GEMINI_CHAT_MODEL, GROQ_CHAT_MODEL } from './ask'
import { DEFAULT_AUTO_CLEAR_SEC, clampAutoClearSec } from './autoclear'
import {
  DEFAULT_DOUBLE_TAP_ACTION,
  DEFAULT_TAP_ACTION,
  isDoubleTapAction,
  isTapAction,
  type DoubleTapAction,
  type TapAction,
} from './gestures'
import { DEFAULT_LIVE_VOICE } from './live'
import { DEFAULT_TARGET_LANG, isLanguageCode } from './trans/languages'
import { isTransEngine, type Engine as TransEngine } from './trans/settings'
import { DEFAULT_NEWS_CAT, isNewsCat, type NewsCat } from './news'
import { DEFAULT_NOTIFY_SEC, clampNotifySec } from './notify'
import {
  DEFAULT_DASH_CITY,
  DEFAULT_DASH_MODE,
  DEFAULT_RELAY_URL,
  DEFAULT_STOCK_LINES,
  isDashboardMode,
  type DashboardMode,
} from './stocks'
import { DEEPGRAM_STT_MODEL, GROQ_STT_MODEL } from './stt'
import { DEFAULT_TTS_RATE, MAX_TTS_RATE, MIN_TTS_RATE } from './tts'
import { DEFAULT_LEFT_ITEMS, DEFAULT_WORLD_ZONE, leftItemsValue, parseLeftItems, WORLD_ZONES } from './dashleft'
import { normalizeWebhookUrl } from './webhook'

export type MicSource = 'phone' | 'glasses' | 'browser'

/** Which service turns the recording into text. */
export type SttEngine = 'auto' | 'groq' | 'deepgram' | 'browser'

/** Which service turns the question (and the recent turns) into an answer. */
export type LlmEngine = 'auto' | 'groq' | 'gemini' | 'live'

/**
 * The live voice engine (1.1.4): Gemini Live hears the microphone directly and
 * answers in its own voice, while its transcript fills the lens and the phone.
 */

export interface Settings {
  /** Speech recognition: auto picks Groq, then Deepgram, then the phone's own. */
  stt: SttEngine
  /** Answer engine: auto picks Groq, then Gemini. `live` is Gemini Live. */
  llm: LlmEngine
  /** Groq key (console.groq.com/keys). Free, no card; does Whisper and answers. */
  groqKey: string
  groqSttModel: string
  groqChatModel: string
  /** Deepgram key (console.deepgram.com). Optional live-quality recognition. */
  deepgramKey: string
  deepgramModel: string
  /** Google AI Studio key (Gemini). Stored on this device only. */
  geminiKey: string
  geminiModel: string
  /** The voice a Gemini Live answer comes back in (a prebuilt voice name). */
  liveVoice: string
  micSource: MicSource
  /**
   * Let the answer use live data for things that change day to day: weather,
   * news, prices, opening hours. On by default. Weather is answered by the
   * keyless Open-Meteo lookup; the rest by Gemini's Google Search, then by Groq's
   * web-search model. Off means no live data at all.
   */
  web: boolean
  /** Send the question by itself when the wearer stops talking. */
  autoStop: boolean
  /**
   * 연속 대화 (1.4.4): open the microphone again by itself once the answer is
   * done, so a conversation needs no tap for every turn. Off by default — the
   * temple tap stays the only thing that opens the mic until the wearer asks.
   */
  handsFree: boolean
  /** A pause this long (ms) ends the question. */
  silenceMs: number
  /**
   * Seconds the answer stays on the lens before the lens is emptied (0 = off).
   * Only the lens: the phone's answer card and the conversation stay.
   */
  autoClearSec: number
  /** Read the answer aloud through the phone's Korean voice (earphones). */
  ttsOn: boolean
  /** Speaking rate for the answer. */
  ttsRate: number
  /**
   * MacroDroid trigger URL that speaks the answer when this WebView cannot
   * (the Even app blocks `speechSynthesis`). '' = the webhook is off.
   */
  ttsWebhookUrl: string
  /** 📈 Idle lens: clock, weather, the wearer's stocks and the exchange rates. */
  dashMode: DashboardMode
  /** The wearer's stock list, one per line: `삼성전자(005930.KS)@56000`. */
  dashStocks: string
  /** The place the dashboard's first line shows the weather for. */
  dashCity: string
  // ── 1.4.6: what the left box holds ────────────────────────────────────
  /** The left card's lines, as a comma list of `LeftItem` ids (`time,weather,battery`). */
  leftItems: string
  /** The world clock's city (`Asia/Ho_Chi_Minh` …); only drawn when `world` is on. */
  leftWorld: string
  /** The wearer's own one-line note (only drawn when `memo` is on). */
  leftMemo: string
  /** D-Day's name and date (`YYYY-MM-DD`), drawn when `dday` is on. */
  leftDdayLabel: string
  leftDdayDate: string
  /** 💬 Ask the relay for MacroDroid notifications while this screen is open. */
  notifyOn: boolean
  /** The secret this device's notifications arrive under (in the notify URL). */
  notifyToken: string
  /** Seconds a notification stays on the lens before the dashboard returns. */
  notifySec: number
  /** The relay that serves quotes and notifications. '' = dashboard and popups off. */
  relayUrl: string
  // ── 1.2.0: one app, four tabs ──────────────────────────────────────────
  /** The tab that was open last (assistant · photo · news · sound). */
  mode: string
  /** What one temple tap (or R1 ring tap) does: ask, cycle the tabs, or wait for a photo. */
  tap: TapAction
  /** What two quick taps do — 정지 first while a voice is reading. */
  doubleTap: DoubleTapAction
  /**
   * The room name the photo relay is armed under. Empty means this device's own
   * notification secret is used, so nobody has to type anything to get photos.
   */
  photoToken: string
  /** The news category the 📰 tab opens on. */
  newsCat: NewsCat
  // ── 1.3.0: 🌐 통역 ──────────────────────────────────────────────────────
  /** Which translation engine the 통역 tab runs. */
  transEngine: TransEngine
  /** The language the other person speaks (`vi`, `en`, `ja`, `zh`, `auto` …). */
  transLang: string
  /** Conversation at the table, or a TV/stage heard from far away. */
  transScene: 'conversation' | 'broadcast'
  /** The lens shows the original above its Korean translation. */
  transBilingual: boolean
  /** Translate the wearer's own Korean for the other person (both ways). */
  transBoth: boolean
  /** Append `(약 1.8만 원)` after a price on the phone's transcript. */
  transKrw: boolean
  /**
   * Read the Korean translation aloud through the earphones. Its own switch, off by default:
   * the 통역 tab shares the phone with a live conversation, and a voice in the
   * wearer's ear mid-sentence is worse than a silent subtitle.
   */
  transTts: boolean
}

export const SETTINGS_KEY = 'even-ai-voice.settings.v1'

export const DEFAULT_SETTINGS: Settings = {
  stt: 'auto',
  llm: 'auto',
  groqKey: '',
  groqSttModel: GROQ_STT_MODEL,
  groqChatModel: GROQ_CHAT_MODEL,
  deepgramKey: '',
  deepgramModel: DEEPGRAM_STT_MODEL,
  geminiKey: '',
  geminiModel: GEMINI_CHAT_MODEL,
  liveVoice: DEFAULT_LIVE_VOICE,
  // The glasses mic struggles in a noisy street; the phone mic is the safe default.
  micSource: 'phone',
  // Real-time questions (날씨·뉴스·값) are half the reason the wearer asks: with
  // a Gemini key the answer is looked up before it is spoken.
  web: true,
  autoStop: true,
  // 1.4.4: the mic opens only on a tap unless the wearer turns 연속 대화 on
  // (battery, and a mic that opens by itself is a surprise the first time).
  handsFree: false,
  // 1.0.2 shortened this from 1.2 s: the extra pause was Bluetooth hiss that
  // Whisper turned into repeated phrases.
  silenceMs: 800,
  // An old answer left in the eye while walking is glare, so the lens empties
  // itself after half a minute; the answer stays on the phone (1.0.6).
  autoClearSec: DEFAULT_AUTO_CLEAR_SEC,
  // The wearer asked for the answer to arrive in their earphones by default.
  ttsOn: true,
  ttsRate: DEFAULT_TTS_RATE,
  // Empty: the MacroDroid route is opt-in, like the guide app's.
  ttsWebhookUrl: '',
  // The idle lens is where the wearer waits: a glance at their stocks, the two
  // rates they spend in, the clock and the sky beats a blank screen (1.1.0).
  // 1.1.1 lets them choose the shape, two columns first.
  dashMode: DEFAULT_DASH_MODE,
  dashStocks: DEFAULT_STOCK_LINES,
  dashCity: DEFAULT_DASH_CITY,
  // 1.4.6: the clock with its lunar date, the detailed sky and both batteries —
  // the rates and the extras stay off until the wearer asks for them.
  leftItems: leftItemsValue(DEFAULT_LEFT_ITEMS),
  leftWorld: DEFAULT_WORLD_ZONE,
  leftMemo: '',
  leftDdayLabel: '',
  leftDdayDate: '',
  // Notifications reach the lens only when the wearer set the trigger up.
  notifyOn: false,
  // Made here on first run (a long random token — never a word) and kept.
  notifyToken: '',
  notifySec: DEFAULT_NOTIFY_SEC,
  relayUrl: DEFAULT_RELAY_URL,
  mode: 'assistant',
  tap: DEFAULT_TAP_ACTION,
  doubleTap: DEFAULT_DOUBLE_TAP_ACTION,
  // Empty: the photo room uses this device's notification secret (see photo.ts).
  photoToken: '',
  newsCat: DEFAULT_NEWS_CAT,
  // 1.3.0: the Vietnamese interpreter this app grew out of is the default, on
  // the free Groq key the wearer already has; nothing new has to be typed.
  transEngine: 'groq',
  transLang: DEFAULT_TARGET_LANG,
  transScene: 'conversation',
  transBilingual: true,
  transBoth: false,
  transKrw: true,
  transTts: false,
}

/**
 * A relay address that can actually be called: https, with no trailing slash.
 * '' means the wearer turned the relay features off (or typed nonsense).
 */
export function normalizeRelayUrl(value: unknown): string {
  const s = typeof value === 'string' ? value.trim() : ''
  if (!s) return ''
  try {
    const url = new URL(s)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return ''
    return url.toString().replace(/\/+$/, '')
  } catch {
    return ''
  }
}

/**
 * Models older builds may have saved. Groq shut the Llama 4 names down in 2026
 * (Maverick 2026-03-09, Scout 2026-07-17) and this app never answers with a
 * Llama 3 model, so a saved value that matches one is moved to the current
 * default instead of failing at the first question.
 */
const RETIRED_CHAT_MODELS = [
  'llama-3.3-70b-versatile',
  'llama-3.1-8b-instant',
  'llama-3.1-70b-versatile',
  'meta-llama/llama-4-maverick-17b-128e-instruct',
  'meta-llama/llama-4-scout-17b-16e-instruct',
]

/**
 * Gemini chat models older builds saved that Gemini has since shut down
 * (1.5.1). `gemini-2.5-flash` was turned off on 2026-12-01, so a key that never
 * called it gets a 404 for the name; a saved value that matches one moves to the
 * current default instead of being asked before every question.
 */
const RETIRED_GEMINI_CHAT_MODELS = ['gemini-2.5-flash']

/** The pause 1.0.1 shipped as its default; 1.0.2 shortens it (see DEFAULT_SETTINGS). */
const LEGACY_SILENCE_MS = 1200

/**
 * 1.4.2 pinned 다낭 for everyone as the dashboard's city, because the wearer was
 * on that trip. 1.4.3 lets an empty value mean "where I am now", so a stored
 * 다낭 is the old default rather than a choice and is moved to auto — otherwise
 * coming home would still show the trip's sky (see `DEFAULT_DASH_CITY`).
 */
const LEGACY_DASH_CITY = '다낭'

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

export function parseSettings(raw: string | null | undefined): Settings {
  if (!raw) return { ...DEFAULT_SETTINGS }
  try {
    const obj = JSON.parse(raw) as Partial<Settings>
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return { ...DEFAULT_SETTINGS }
    const s = { ...DEFAULT_SETTINGS, ...obj }
    if (!['auto', 'groq', 'deepgram', 'browser'].includes(s.stt)) s.stt = 'auto'
    if (!['auto', 'groq', 'gemini', 'live'].includes(s.llm)) s.llm = 'auto'
    s.groqKey = text(obj.groqKey)
    s.deepgramKey = text(obj.deepgramKey)
    s.geminiKey = text(obj.geminiKey)
    // A voice name is a plain string; the default voice is used when it is blank.
    s.liveVoice = text(obj.liveVoice) || DEFAULT_LIVE_VOICE
    s.groqSttModel = text(obj.groqSttModel) || GROQ_STT_MODEL
    s.groqChatModel = text(obj.groqChatModel) || GROQ_CHAT_MODEL
    if (RETIRED_CHAT_MODELS.includes(s.groqChatModel)) s.groqChatModel = GROQ_CHAT_MODEL
    s.deepgramModel = text(obj.deepgramModel) || DEEPGRAM_STT_MODEL
    s.geminiModel = text(obj.geminiModel) || GEMINI_CHAT_MODEL
    if (RETIRED_GEMINI_CHAT_MODELS.includes(s.geminiModel.toLowerCase())) s.geminiModel = GEMINI_CHAT_MODEL
    if (!['phone', 'glasses', 'browser'].includes(s.micSource)) s.micSource = 'phone'
    // A saved false stays false; anything else means "on", which is a fresh install.
    s.web = s.web !== false
    s.autoStop = s.autoStop !== false
    // 연속 대화 is opt-in: anything but a saved true is off.
    s.handsFree = obj.handsFree === true
    if (typeof s.silenceMs !== 'number' || !Number.isFinite(s.silenceMs)) s.silenceMs = DEFAULT_SETTINGS.silenceMs
    s.silenceMs = Math.min(3000, Math.max(500, Math.round(s.silenceMs / 100) * 100))
    // 1.0.1 saved the old 1.2 s pause for everyone, so a stored 1200 is moved to
    // the new default instead of keeping the hiss this version removed.
    if (s.silenceMs === LEGACY_SILENCE_MS) s.silenceMs = DEFAULT_SETTINGS.silenceMs
    // A build before 1.0.6 has no value saved; the default (30 s) applies then.
    s.autoClearSec = clampAutoClearSec(obj.autoClearSec ?? DEFAULT_AUTO_CLEAR_SEC)
    s.ttsOn = s.ttsOn !== false
    if (typeof s.ttsRate !== 'number' || !Number.isFinite(s.ttsRate)) s.ttsRate = DEFAULT_TTS_RATE
    s.ttsRate = Math.min(MAX_TTS_RATE, Math.max(MIN_TTS_RATE, s.ttsRate))
    s.ttsWebhookUrl = normalizeWebhookUrl(obj.ttsWebhookUrl)
    // 1.0.x never stored this; a fresh install starts with the two-column
    // dashboard. 1.1.0's on/off switch is read once, so a wearer who turned the
    // dashboard off stays off.
    const legacyDashOn = (obj as { dashOn?: unknown }).dashOn
    s.dashMode = isDashboardMode(obj.dashMode) ? obj.dashMode : legacyDashOn === true ? 'cols2' : legacyDashOn === false ? 'off' : DEFAULT_DASH_MODE
    s.dashStocks = typeof obj.dashStocks === 'string' ? obj.dashStocks : DEFAULT_STOCK_LINES
    s.dashCity = text(obj.dashCity) === LEGACY_DASH_CITY ? DEFAULT_DASH_CITY : text(obj.dashCity)
    // 1.4.6: an install from 1.4.5 has no left-box value and gets the default set;
    // a wearer who unchecked every line saved an empty string and keeps it empty.
    s.leftItems =
      obj.leftItems === undefined ? leftItemsValue(DEFAULT_LEFT_ITEMS) : leftItemsValue(parseLeftItems(obj.leftItems))
    s.leftWorld = typeof obj.leftWorld === 'string' && WORLD_ZONES[obj.leftWorld] ? obj.leftWorld : DEFAULT_WORLD_ZONE
    s.leftMemo = text(obj.leftMemo).slice(0, 40)
    s.leftDdayLabel = text(obj.leftDdayLabel).slice(0, 14)
    const dday = text(obj.leftDdayDate)
    s.leftDdayDate = /^\d{4}-\d{2}-\d{2}$/.test(dday) ? dday : ''
    s.notifyOn = obj.notifyOn === true
    s.notifyToken = text(obj.notifyToken)
    s.notifySec = clampNotifySec(obj.notifySec ?? DEFAULT_NOTIFY_SEC)
    s.relayUrl = obj.relayUrl === undefined ? DEFAULT_RELAY_URL : normalizeRelayUrl(obj.relayUrl)
    // 1.2.0. A value saved by a newer or a broken build never wins over the default.
    s.mode = ['assistant', 'airport', 'news', 'trans', 'photo', 'sound'].includes(String(obj.mode)) ? String(obj.mode) : 'assistant'
    s.tap = isTapAction(obj.tap) ? obj.tap : DEFAULT_TAP_ACTION
    s.doubleTap = isDoubleTapAction(obj.doubleTap) ? obj.doubleTap : DEFAULT_DOUBLE_TAP_ACTION
    s.photoToken = text(obj.photoToken)
    s.newsCat = isNewsCat(obj.newsCat) ? obj.newsCat : DEFAULT_NEWS_CAT
    // 1.3.0 🌐 통역. An install from 1.2.x has none of these and gets the
    // defaults, so the tab works the moment it is opened.
    s.transEngine = isTransEngine(obj.transEngine) ? obj.transEngine : DEFAULT_SETTINGS.transEngine
    s.transLang = isLanguageCode(obj.transLang) ? String(obj.transLang) : DEFAULT_TARGET_LANG
    s.transScene = obj.transScene === 'broadcast' ? 'broadcast' : 'conversation'
    s.transBilingual = obj.transBilingual !== false
    s.transBoth = obj.transBoth === true
    s.transKrw = obj.transKrw !== false
    s.transTts = obj.transTts === true
    return s
  } catch {
    return { ...DEFAULT_SETTINGS }
  }
}

/** True when at least one saved key can make an answer. */
export function hasAnswerKey(s: Settings): boolean {
  return !!(s.groqKey || s.geminiKey)
}

/** True when at least one saved key can recognise speech. */
export function hasSpeechKey(s: Settings): boolean {
  return !!(s.groqKey || s.deepgramKey)
}

/**
 * The speech route that will actually be used, or 'none' when nothing can
 * listen (no key and no Web Speech API). Kept out of UI code so the label and
 * the real route can never disagree.
 */
export function sttRoute(s: Settings, webSpeech = true): 'groq' | 'deepgram' | 'browser' | 'none' {
  if (s.stt === 'browser') return webSpeech ? 'browser' : 'none'
  if (s.stt === 'groq') return s.groqKey ? 'groq' : webSpeech ? 'browser' : 'none'
  if (s.stt === 'deepgram') return s.deepgramKey ? 'deepgram' : webSpeech ? 'browser' : 'none'
  if (s.groqKey) return 'groq'
  if (s.deepgramKey) return 'deepgram'
  return webSpeech ? 'browser' : 'none'
}

export function sttLabel(route: ReturnType<typeof sttRoute>): string {
  if (route === 'groq') return 'Groq Whisper'
  if (route === 'deepgram') return 'Deepgram'
  if (route === 'browser') return '폰 음성인식'
  return '음성인식 없음'
}

export function engineLabel(s: Settings): string {
  if (s.llm === 'live') return 'Gemini Live'
  if (s.llm === 'groq') return 'Groq'
  if (s.llm === 'gemini') return 'Gemini'
  if (s.groqKey) return 'Groq'
  if (s.geminiKey) return 'Gemini'
  return 'AI 없음'
}
