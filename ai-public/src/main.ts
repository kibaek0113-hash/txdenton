import { getTextWidth } from '@evenrealities/pretext'
import './styles.css'
import {
  answerMeta,
  askQuestion,
  checkGeminiKey,
  checkGroqKey,
  looksLikePhoto,
  looksLikeSound,
  looksLocal,
  narrationFor,
  type AskResult,
} from './ask'
import { Conversation, MAX_CONTEXT_TURNS, parseTurns, serializeTurns } from './conversation'
import { AutoClearTimer, autoClearLabel } from './autoclear'
import { DASHBOARD_REFRESH_MS, QuoteBoard, loadDashboardWeather, loadDust, type DustNow } from './dashboard'
import {
  BODY_ID,
  LEFT_ID,
  LENS_W,
  LIST_ID,
  PAD,
  RIGHT_ID,
  STATUS_ID,
  boxGeometry,
  bodyGeometry,
  connectGlasses,
  lensContainers,
  type LensLayout,
  type ListSelection,
} from './glasses'
import { buildAnswerDoc, buildFullLensText, lensStatus } from './lens'
import { lensErrorNote } from './lenserror'
import {
  LIVE_COOLDOWN_MS,
  LIVE_HINT,
  LIVE_LENS_BODY,
  LIVE_MODEL,
  LiveSession,
  createLivePlayer,
  liveAvailable,
  liveFailureNote,
  liveMode,
  pcmMs,
  type LivePlayer,
} from './live'
import { currentLocation, isFresh as locationIsFresh, type GeoFix } from './location'
import {
  isMode,
  modeBar,
  modeBarMarked,
  modeFromCommand,
  modeInfo,
  nextMode,
  type Mode,
} from './modes'
import {
  catFromText,
  catInfo,
  fetchNews,
  itemLines,
  looksLikeNews,
  newsArticleLens,
  newsBrief,
  newsCatBar,
  newsListLens,
  newsSpeech,
  newsVoiceCommand,
  nextNewsCat,
  type NewsCat,
  type NewsDigest,
} from './news'
import {
  PHOTO_ARM_SECONDS,
  PHOTO_POLL_MS,
  isPhotoReturnTick,
  waitCountdown,
  armPhotoWait,
  disarmPhotoWait,
  fetchRelayPhoto,
  isValidPhotoToken,
  photoToDataUrl,
  photoTokenOf,
  pollPhotoRoom,
} from './photo'
import { explainPhoto } from './vision'
import {
  CONTINUOUS_ANSWER_HINT,
  CONTINUOUS_HINT,
  CONTINUOUS_LENS_BODY,
  CONTINUOUS_LENS_HINT,
  CONTINUOUS_LENS_STATUS,
  CONTINUOUS_LIVE_HINT,
  CONTINUOUS_STOPPED_NOTE,
  FOLLOWUP_POLL_MS,
  FOLLOWUP_SETTLE_MS,
  FollowUpState,
} from './followup'
import {
  PHOTO_QUESTION_KEY,
  PENDING_PHOTO_BLOCKED,
  parsePendingPhotoQuestion,
  pendingPhotoCheckWaitMs,
  serializePendingPhotoQuestion,
} from './photopending'
import { NO_SOUND_KEY, SOUND_MIN_SECONDS, SOUND_SECONDS, recognizeSound } from './hear'
import { parseNavPlaces } from './navigation'
import {
  NOTIFY_POLL_MS,
  buildNotifyPopup,
  clampNotifySec,
  generateNotifyToken,
  pollNotification,
  type NotifyItem,
} from './notify'
import { Recorder, trimTrailingSilence } from './recorder'
import {
  SETTINGS_KEY,
  engineLabel,
  hasAnswerKey,
  parseSettings,
  sttLabel,
  sttRoute,
  type Settings,
} from './settings'
import {
  buildDashboardStatus,
  buildSlimDashboard,
  buildStockColumn,
  clockText,
  parseStocks,
  type ColumnGeometry,
  type DashboardInput,
} from './stocks'
import { buildLeftBox, parseLeftItems, readPhoneBattery, worldZone, type BatteryNow } from './dashleft'
import { shortPlaceName, type WeatherNow } from './weather'
import {
  NO_SPEECH_MESSAGE,
  checkDeepgramKey,
  pcmSeconds,
  toWav,
  transcribeDeepgram,
  transcribeGroq,
  usableTranscript,
} from './stt'
import { NO_TTS_TEXT, TTS_SAMPLE, isSpeaking, speak, speechAvailable, stopSpeaking, testSpeak } from './tts'
import * as ui from './ui'
import { normalizeWebhookUrl, postWebhook, sendSpeechWebhook, sendStopWebhook } from './webhook'
import {
  CAMERA_BODY,
  MEDIA_BODIES,
  MEDIA_LABELS,
  MEDIA_LENS_BODY,
  MEDIA_NEEDS_WEBHOOK,
  mediaCommand,
  type MediaAction,
} from './media'
import { SPEECH_MAX_CHARS, SPEECH_MAX_WHOLE } from './spoken'
import { startWebSpeech, webSpeechSupported, type WebSpeechHandle } from './web-speech'
import {
  setLensMeasure,
  startTransSession,
  transEngineLabel,
  transMissingKey,
  transReady,
  type TransLine,
  type TransSession,
} from './trans/session'
import { getLang, initLangFromBrowser, L, onLangChange, toggleLang } from './i18n'
import { applyI18n } from './i18n-dom'
import * as ftHud from './ft/hud'
import * as ftUi from './ft/ui'
import { getAirport as ftGetAirport, searchAirports as ftSearchAirports } from './ft/airports'
import {
  fetchArrivals as ftFetchArrivals,
  fetchDepartures as ftFetchDepartures,
  fetchTravelInfo as ftFetchTravelInfo,
  localDateInTz as ftLocalDate,
  localMinutesInTz as ftLocalMinutes,
  type TravelInfo as FtTravelInfo,
} from './ft/api'
import {
  analyzePayload as ftAnalyzeArrivals,
  analyzeDepartures as ftAnalyzeDepartures,
  type ArrivalAnalysis as FtAnalysis,
} from './ft/congestion'
import { nearestAirport as ftNearestAirport, getGuide as ftGetGuide } from './ft/guide'
import * as menuUi from './menu'
import type { AirportInfo } from './ft/airports'

// 🌐 The public build starts in the phone's own language: Korean phone = Korean,
// every other language = English. A manual choice in localStorage wins.
initLangFromBrowser()

const glasses = await connectGlasses()
const conversation = new Conversation()

/**
 * Where the conversation and the last answer are kept (1.0.7). The Even app's
 * WebView is rebuilt when the wearer switches apps, which used to wipe both out
 * of RAM; written as they change, they are here when the screen comes back.
 */
export const HISTORY_KEY = 'even_ai_voice_history_v1'
export const LAST_ANSWER_KEY = 'even_ai_voice_last_answer_v1'

function readBrowserStorage(key = SETTINGS_KEY): string {
  try {
    return localStorage.getItem(key) ?? ''
  } catch {
    return ''
  }
}

// The Even app keeps its own storage; window.localStorage is the fallback (and
// what the browser preview uses). The API keys live only here, on this device.
async function loadSettings(): Promise<Settings> {
  const fromBridge = await glasses.getItem(SETTINGS_KEY)
  return parseSettings(fromBridge || readBrowserStorage())
}

function persist(s: Settings): void {
  const raw = JSON.stringify(s)
  void glasses.setItem(SETTINGS_KEY, raw)
  try {
    localStorage.setItem(SETTINGS_KEY, raw)
  } catch {
    /* private mode */
  }
}

/**
 * The saved value, from the Even app's storage first and this browser's
 * localStorage second: the two are written together, and either surviving is
 * enough to keep the conversation.
 */
async function readSaved(key: string): Promise<string> {
  let fromBridge = ''
  try {
    fromBridge = await glasses.getItem(key)
  } catch {
    fromBridge = ''
  }
  return fromBridge || readBrowserStorage(key)
}

/** Writes to both stores; an empty value means "forget this key". */
function writeSaved(key: string, value: string): void {
  void glasses.setItem(key, value).catch(() => {})
  try {
    if (value) localStorage.setItem(key, value)
    else localStorage.removeItem(key)
  } catch {
    /* private mode */
  }
}

/** Every turn so far, as storage holds it; empty means the key is removed. */
function saveHistory(): void {
  writeSaved(HISTORY_KEY, conversation.isEmpty ? '' : serializeTurns(conversation.all()))
}

/** The answer the lens's double tap brings back, with its engine for the phone. */
function saveLastAnswer(): void {
  writeSaved(LAST_ANSWER_KEY, lastAnswer ? JSON.stringify(lastAnswer) : '')
}

/**
 * Reads a saved answer back, or `null` when the value is from an older build,
 * half-written or not an answer at all. Nothing here is trusted enough to throw.
 */
export function parseLastAnswer(raw: string | null | undefined): AskResult | null {
  if (!raw) return null
  try {
    const v = JSON.parse(raw) as Partial<AskResult> | null
    if (!v || typeof v !== 'object' || Array.isArray(v)) return null
    const provider = v.provider
    if (provider !== 'groq' && provider !== 'gemini' && provider !== 'open-meteo' && provider !== 'news' && provider !== 'relay') return null
    const model = typeof v.model === 'string' ? v.model.trim() : ''
    if (!model) return null
    const headline = typeof v.headline === 'string' ? v.headline.trim() : ''
    const detail = typeof v.detail === 'string' ? v.detail.trim() : ''
    if (!headline && !detail) return null
    const lines = Array.isArray(v.lines)
      ? v.lines.filter((l): l is string => typeof l === 'string' && !!l.trim()).map((l) => l.trim())
      : []
    // The 길찾기 buttons live on the saved answer too (1.1.3), so a reload keeps
    // them; a value from before 1.1.3 simply has none.
    const places = parseNavPlaces(v.places)
    return {
      headline,
      lines,
      detail,
      provider,
      model,
      ...(v.searched === true ? { searched: true } : {}),
      ...(v.liveQuotes === true ? { liveQuotes: true } : {}),
      ...(places.length ? { places } : {}),
    }
  } catch {
    return null
  }
}

/**
 * Puts the saved conversation and last answer back on the phone. The lens stays
 * empty (it is a glance, not a screen to come back to), and a double tap on the
 * glasses brings the same answer up again (1.0.8: one scrollable body).
 */
async function restoreSession(): Promise<void> {
  const [historyRaw, answerRaw] = await Promise.all([readSaved(HISTORY_KEY), readSaved(LAST_ANSWER_KEY)])
  const turns = parseTurns(historyRaw)
  if (turns.length) {
    conversation.restore(turns)
    ui.renderLog(conversation.all())
  }
  const saved = parseLastAnswer(answerRaw)
  if (!saved) return
  lastAnswer = saved
  const meta = answerMeta(saved)
  ui.showAnswer(saved, meta, hereFix)
  ui.noteLensEmpty(dashboardLive())
  ui.setStatus('ok', meta)
  ui.setAskNote(
    dashboardLive()
      ? '앱을 다시 열어도 대화와 지난 답은 그대로예요. 안경 대기 화면에서 두 번 톡은 대쉬보드를 접고 펴요. 한 번 톡은 새 질문이에요.'
      : '앱을 다시 열어도 대화와 지난 답은 그대로예요. 안경 다리를 두 번 톡 하면 이 답이 다시 떠요. 한 번 톡은 새 질문이에요.',
  )
  setPhase('idle')
}

let settings = await loadSettings()

// Every install gets its own notification secret the first time it runs: long,
// random, and kept in settings from then on (never a guessable word).
if (!settings.notifyToken) {
  settings = { ...settings, notifyToken: generateNotifyToken() }
  persist(settings)
}

const geo = bodyGeometry()
const lensGeo = { maxWidth: geo.maxWidth, maxLines: geo.maxLines, measure: getTextWidth }

let answerLensText = ''
/** The shape on the glasses (1.1.1), and every box's text, to skip rewrites. */
let lensLayout: LensLayout | null = null
let lensTexts: Record<number, string> = {}
/**
 * True when an idle screen carries the blank overflow that makes Even G2 report a
 * temple swipe (1.3.1). A page that fits its box gets no scroll event at all (the
 * 1.0.6 lesson), so every screen where the swipe means "next tab" is padded and
 * says so here; the answer, the headline list and the subtitle are not, because
 * their swipe belongs to the firmware's own scrolling.
 */
let swipeSelectsTabs = false
/**
 * The tab a temple swipe has reached, or null (1.3.1). It is a highlight, not a
 * switch: the lens shows that tab's invitation and the bar points at it, and the
 * open tab stays open until the wearer taps. So walking across five tabs costs
 * nothing — no news fetch, no microphone — and a lap back to the open tab lets
 * the choice go.
 */
let tabCursor: Mode | null = null
/** A double tap in the idle dashboard folds it to a clear lens (1.1.1). */
let dashFolded = false
let phase: ui.Phase = 'idle'
let recorder: Recorder | null = null
let webSpeech: WebSpeechHandle | null = null
let busy = false
let lastAnswer: AskResult | null = null
let voiceTimer: ReturnType<typeof setInterval> | null = null
let lastPcmAt = 0
let micStartedAt = 0

// ── 🌐 통역 (1.3.0) ────────────────────────────────────────────────────────
// One live session: the glasses (or phone) microphone in, Korean subtitles on
// the lens and in the phone's list. Everything it owns — socket, segmenter,
// render timer, microphone — is ended by stopTrans(), which is why leaving the
// tab is enough to make 비서 and 사진 light again.
/** The interpreter's invitation, on the lens while nothing is running. */
async function showTransIdleLens(): Promise<void> {
  await paintPage(
    'page',
    { [STATUS_ID]: '', [BODY_ID]: padForSwipe(idleBody('trans'), lensGeo.maxLines) },
    { swipeTabs: true },
  )
}

async function startTrans(): Promise<void> {
  if (trans) return
  stopVoice()
  clearPopup()
  if (phase === 'listening') await cancelListening()
  if (phase === 'answer') await putAnswerAway(false)
  setPhase('idle')
  // The engine's own key is what a session needs; without it the tab says which
  // key to add instead of opening a microphone that can do nothing.
  if (!transReady(settings)) {
    const msg = transMissingKey(settings)
    ui.setTransNote(msg, 'error')
    ui.setStatus('error', '통역 키가 필요해요')
    ui.openSettings()
    await paintPage('page', {
      [STATUS_ID]: lensStatus(['설정이 필요해요']),
      [BODY_ID]: `통역에 쓸 키가 없어요.\n\n${msg}`,
    })
    return
  }
  const engine = transEngineLabel(settings)
  ui.setTransState('listening')
  ui.setTransNote(`${engine}로 듣습니다. 상대에게 말을 걸어 보세요.`, 'ok')
  ui.setStatus('busy', `통역 중 · ${engine}`)
  const session = startTransSession({
    app: settings,
    glasses,
    onLens: (body, status) => {
      void paintPage('page', { [STATUS_ID]: lensStatus([status]), [BODY_ID]: body })
    },
    onStatus: (kind, text) => {
      ui.setTransNote(text, kind === 'error' ? 'error' : undefined)
      ui.setStatus(kind, text)
    },
    onList: (lines: readonly TransLine[]) => ui.showTransLines(lines),
    onSpeak: (text) => speakTransLine(text),
    onStopCommand: () => void leaveTrans(),
  })
  trans = session
  const mic = await glasses.startMic(settings.micSource)
  // The wearer may have ended the tab while the microphone was opening.
  if (!trans) return
  if (!mic.ok) {
    await stopTrans(mic.error ?? '마이크를 열지 못했어요.')
    ui.setTransNote(
      `${mic.error ?? '마이크를 열지 못했어요.'} 설정에서 마이크를 “휴대폰 마이크”로 바꿔 보세요.`,
      'error',
    )
  }
}

/** Ends the session and everything it holds. Safe when nothing is running. */
async function stopTrans(note?: string): Promise<void> {
  const session = trans
  trans = null
  session?.stop()
  stopVoice()
  ui.setTransState('idle')
  if (note) ui.setTransNote(note, 'ok')
  if (idleNow() && mode === 'trans') await restoreIdleLens()
}

/** “그만”, 비서, or two taps: end the interpreter and land back in 비서. */
async function leaveTrans(): Promise<void> {
  await stopTrans('통역을 끝냈어요. 비서로 돌아왔어요.')
  await setMode('assistant', true, { open: true })
}

/** One tap in 통역: pause, or pick the conversation up again. */
async function toggleTransPause(): Promise<void> {
  if (!trans) {
    await startTrans()
    return
  }
  const paused = trans.togglePause()
  ui.setTransState(paused ? 'paused' : 'listening')
}

/** Reads one translated line through the earphones (its own switch). */
function speakTransLine(text: string): void {
  const line = text.trim()
  if (!line || !settings.transTts) return
  stopVoice()
  // A translation is read whole: cutting its end would lose what was said.
  if (speechAvailable() && speak(line, settings.ttsRate, SPEECH_MAX_WHOLE)) {
    watchVoice()
    return
  }
  const hook = normalizeWebhookUrl(settings.ttsWebhookUrl)
  if (hook) void speakThroughWebhook(line, SPEECH_MAX_WHOLE)
}

// ── 🗂️ 네 모드 (1.2.0) ────────────────────────────────────────────────────
/** The tab that is open. It decides what a tap means and what an idle lens shows. */
let mode: Mode = isMode(settings.mode) ? settings.mode : 'assistant'

// ── ✈️ 공항 (FastTrack Radar) ────────────────────────────────────────────────
// Nothing here needs an API key: /api/arrivals · /api/departures · /api/travel-info
// on fasttrackradar.com are public. The chosen airport and the lens page are kept
// on this device.
export const AIRPORT_KEY = 'even-ai-public.airport.v1'
let ftCode = (readBrowserStorage(AIRPORT_KEY) || 'ICN').toUpperCase()
let ftPage = 1
let ftState: ftUi.AirportPhoneState | null = null
let ftSeq = 0
let ftLoadedAt = 0
let quickVoice: { handle: WebSpeechHandle; timer: ReturnType<typeof setTimeout> | null } | null = null

function ftPaintPhone(): void {
  if (!ftState) return
  ftUi.syncAirportChrome()
  ftUi.renderAirport(ftState)
}

async function showAirportLens(): Promise<void> {
  if (mode !== 'airport' || !idleNow() || tabCursor) return
  const ap = ftGetAirport(ftCode) ?? ftGetAirport('ICN')
  if (!ap) return
  const base: ftUi.AirportPhoneState =
    ftState && ftState.airport.iata === ap.iata
      ? ftState
      : {
          airport: ap,
          status: 'loading',
          date: ftLocalDate(ap.tz),
          analysis: null,
          departure: null,
          travel: { weather: null, rates: null, fallback: true },
          source: '',
          nowMinutes: ftLocalMinutes(ap.tz),
        }
  const lensState: ftHud.AirportLensState = {
    airport: base.airport,
    status: base.status,
    page: ftPage,
    date: base.date,
    analysis: base.analysis,
    departure: base.departure,
    travel: base.travel,
    nowMinutes: ftLocalMinutes(base.airport.tz),
    error: base.error,
  }
  answerLensText = ''
  // 네이티브 리스트 개편: 항공 페이지는 7줄 안으로만 두어 펌웨어가 스크롤하지 않는다(밀림 방지).
  await paintPage('page', {
    [STATUS_ID]: ftHud.airportLensStatus(lensState),
    [BODY_ID]: ftHud.airportLensBody(lensState),
  })
}

async function loadAirport(code?: string, opts: { silent?: boolean } = {}): Promise<void> {
  const ap = ftGetAirport(code || ftCode)
  if (!ap) return
  ftCode = ap.iata
  writeSaved(AIRPORT_KEY, ftCode)
  const prev = ftState && ftState.airport.iata === ap.iata ? ftState : null
  const mine = ++ftSeq
  const date = ftLocalDate(ap.tz)
  ftState = {
    airport: ap,
    status: 'loading',
    date,
    analysis: prev?.analysis ?? null,
    departure: prev?.departure ?? null,
    travel: prev?.travel ?? { weather: null, rates: null, fallback: true },
    source: prev?.source ?? '',
    nowMinutes: ftLocalMinutes(ap.tz),
    nearby: prev?.nearby ?? null,
    gpsNote: prev?.gpsNote,
  }
  ftPaintPhone()
  if (mode === 'airport' && idleNow()) await showAirportLens()
  const [arr, dep, ti] = await Promise.all([
    ftFetchArrivals(ap.iata, date),
    ftFetchDepartures(ap.iata, date),
    ftFetchTravelInfo(ap.iata, date),
  ])
  if (mine !== ftSeq) return
  const analysis: FtAnalysis | null = arr.ok ? ftAnalyzeArrivals(arr.payload, ap) : null
  const departure: FtAnalysis | null = dep.ok ? ftAnalyzeDepartures(dep.payload.flights, ap.cap) : null
  const travel: FtTravelInfo = ti
  ftLoadedAt = Date.now()
  ftState = {
    airport: ap,
    status: arr.ok ? 'ready' : 'error',
    error: arr.ok ? undefined : arr.error,
    date,
    analysis: analysis ?? prev?.analysis ?? null,
    departure: departure ?? prev?.departure ?? null,
    travel,
    source: arr.ok ? arr.payload.source : '',
    nowMinutes: ftLocalMinutes(ap.tz),
    nearby: prev?.nearby ?? null,
    gpsNote: prev?.gpsNote,
  }
  ftPaintPhone()
  if (mode === 'airport' && idleNow()) await showAirportLens()
  if (!opts.silent && mode === 'airport' && arr.ok) {
    ui.setAskNote(L(`${ftHud.airportName(ap)} 정보를 불러왔어요.`, `Loaded ${ftHud.airportName(ap)}.`))
  }
}

async function ensureAirport(): Promise<void> {
  if (!ftState || ftState.airport.iata !== ftCode || ftState.status === 'error') {
    await loadAirport(ftCode)
    return
  }
  ftPaintPhone()
  await showAirportLens()
  if (Date.now() - ftLoadedAt > 5 * 60 * 1000) void loadAirport(ftCode)
}

/** Phone GPS → the nearest of the 104 airports. */
async function ftUseGps(): Promise<void> {
  if (!ftState) return
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    ftState = {
      ...ftState,
      gpsNote: L('이 기기에서는 GPS를 쓸 수 없어요. 위 검색창에서 공항을 골라 주세요.', 'GPS is not available here. Search for an airport above.'),
    }
    ftPaintPhone()
    return
  }
  ftState = { ...ftState, gpsNote: L('현재 위치를 확인하는 중…', 'Checking your location…') }
  ftPaintPhone()
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      const near = ftNearestAirport(pos.coords.latitude, pos.coords.longitude)
      if (!near) {
        if (ftState) ftState = { ...ftState, gpsNote: L('가까운 공항을 찾지 못했어요.', 'No nearby airport found.') }
        ftPaintPhone()
        return
      }
      const note = L(
        `GPS 기준 가장 가까운 공항: ${near.airport.ko} (${near.airport.iata}) · 약 ${Math.round(near.km)}km`,
        `Nearest to your GPS: ${near.airport.en} Airport (${near.airport.iata}) · ~${Math.round(near.km)} km`,
      )
      void loadAirport(near.airport.iata, { silent: true }).then(() => {
        if (!ftState) return
        ftState = { ...ftState, nearby: { code: near.airport.iata, km: near.km }, gpsNote: note }
        ftPaintPhone()
      })
    },
    () => {
      if (ftState) {
        ftState = {
          ...ftState,
          gpsNote: L('위치 권한을 허용해 주세요. 또는 위 검색창에서 공항을 골라 주세요.', 'Allow location access, or search for an airport above.'),
        }
      }
      ftPaintPhone()
    },
    { enableHighAccuracy: false, timeout: 9000, maximumAge: 600000 },
  )
}

/** The quick card's 🎤 button: an airport search in the airport tab, otherwise a question. */
function quickVoiceText(text: string): void {
  const q = text.trim()
  if (!q) return
  const airportish = mode === 'airport' || /(공항|airport|flight|항공)/i.test(q)
  if (airportish) {
    const found = ftSearchAirports(q.replace(/공항|airport|flight|항공/gi, ' ').trim(), 1)[0] ?? ftSearchAirports(q, 1)[0]
    if (found) {
      ftPage = 1
      void loadAirport(found.iata).then(() => ui.setAskNote(L(`${found.ko}을(를) 열었어요.`, `Opened ${found.en} Airport.`)))
      return
    }
  }
  void ask(q, true)
}

// ── ▶ 안경 홈 메뉴 (네이티브 리스트: 쓸기=안경 펌웨어 고르기 · 톡=들어가기 · 두 번 톡=상위/종료) ──
let lensMenu: menuUi.MenuState = { screen: 'home', cursor: 0, loungeIndex: 0 }
let menuFlashTimer: ReturnType<typeof setTimeout> | null = null

function menuAirport(): AirportInfo | null {
  return ftGetAirport(ftCode) ?? ftGetAirport('ICN')
}

function menuAirportLabel(): string {
  const ap = menuAirport()
  // Short name: the status line also holds the tab bar, and in English
  // "Seoul Incheon Airport ICN" would push the airport off the line.
  return ap ? `${ftHud.airportShortName(ap)} ${ap.iata}` : ftCode
}

function menuShown(): boolean {
  return mode === 'assistant' && idleNow() && (lensMenu.screen !== 'home' || !dashboardLive())
}

/**
 * 네이티브 리스트 메뉴 화면(홈 · 시설 · 맛집 · 뉴스/통역): 상태줄 1줄 + 리스트 항목들.
 * 안경 펌웨어가 선택 하이라이트와 스크롤을 맡으므로 여기서는 항목 이름만 보낸다.
 * null 이면 page 레이아웃으로 그리는 상세 화면(라운지 · 흡연실 · 교통)이다.
 */
function menuListView(): { status: string; items: string[] } | null {
  const ap = menuAirport()
  const label = menuAirportLabel()
  switch (lensMenu.screen) {
    case 'home':
      return { status: menuUi.homeStatus(label), items: menuUi.homeList() }
    case 'facilities':
      return { status: menuUi.facilitiesStatus(label), items: menuUi.facilityList() }
    case 'food':
      return { status: menuUi.foodStatus(ftCode, ap), items: menuUi.foodList(ftCode, ap) }
    case 'news-trans':
      return { status: menuUi.newsTransStatus(), items: menuUi.newsTransList() }
    default:
      return null
  }
}

/** page 레이아웃으로 남는 상세 화면(7줄 안): 라운지 · 흡연실 · 교통. */
function menuDetailFor(): { body: string; status: string } {
  const ap = menuAirport()
  const label = menuAirportLabel()
  const guide = ap ? ftGetGuide(ap.iata) : null
  switch (lensMenu.screen) {
    case 'lounge':
      return {
        body: menuUi.loungeBody(guide, lensMenu.loungeIndex, label),
        status: menuUi.loungeCursor(guide, lensMenu.loungeIndex, label),
      }
    case 'smoking':
      return {
        body: menuUi.smokingBody(guide, label),
        status: L(`흡연실 위치 · ${label}`, `Smoking rooms · ${label}`),
      }
    default:
      return {
        body: menuUi.transitBody(guide, label),
        status: L(`공항→시내 교통 · ${label}`, `Airport → city transport · ${label}`),
      }
  }
}

async function paintMenu(): Promise<void> {
  if (!idleNow() || mode !== 'assistant' || tabCursor) return
  answerLensText = ''
  const view = menuListView()
  if (view) {
    // `menu`: 상단 상태줄 1줄 + 하단 네이티브 ListContainerProperty. 항목 글자는
    // 바꿀 수 없어(no in-place updates) 바뀌면 paintPage 가 페이지를 다시 만든다.
    await paintPage('menu', { [STATUS_ID]: view.status, [LIST_ID]: view.items.join('\n') })
    return
  }
  const { body, status } = menuDetailFor()
  // 상세 화면은 6~7줄 안으로만 두어 펌웨어가 스크롤하지 않는다(밀림 방지).
  await paintPage('page', { [STATUS_ID]: status, [BODY_ID]: body })
}

/** 한 줄 알림을 안경에 잠깐 띄운 뒤 지금 메뉴 화면으로 돌아온다. */
async function flashMenu(text: string, ms = 1800): Promise<void> {
  if (!idleNow()) return
  if (menuFlashTimer) clearTimeout(menuFlashTimer)
  answerLensText = ''
  await paintPage('page', {
    [STATUS_ID]: L('알림', 'Notice'),
    [BODY_ID]: `${text}\n\n${L('두 번 톡: 메뉴로', '2-tap: menu')}`,
  })
  menuFlashTimer = setTimeout(() => {
    menuFlashTimer = null
    if (mode === 'assistant' && idleNow()) void paintMenu()
  }, ms)
}

/** 폰 브라우저로 구글맵 길안내를 연다 (MacroDroid 웹훅이 있으면 __OPEN__ 도 보낸다). */
function openMapOnPhone(url: string): void {
  try {
    window.open(url, '_blank', 'noopener')
  } catch {
    /* WebView may block popups; the phone card has the same link */
  }
  const hook = normalizeWebhookUrl(settings.ttsWebhookUrl)
  if (hook) void postWebhook(hook, `__OPEN__ ${url}`)
}

/** "다낭공항 보여줘" · "나리타" · "DAD" 처럼 공항을 바꾸는 말을 읽는다. */
function detectAirportSwitch(text: string): AirportInfo | null {
  const raw = String(text || '').trim()
  if (!raw) return null
  const q = raw.replace(/[.!?~,。]+$/gu, '').trim()
  if (!/(공항|airport|에어포트|항공|flight)/i.test(q) && !ftSearchAirports(q, 1).length) return null
  const cleaned = q
    .replace(/(보여\s?줘|보여|열어\s?줘|열어|가\s?줘|바꿔\s?줘|바꿔|선택|으로|로|공항|airports?|flights?|항공|좀|please|show|open|switch to|go to|change to|to)/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!cleaned) return null
  const found = ftSearchAirports(cleaned, 1)[0]
  if (!found) return null
  if (/(공항|airport|에어포트|항공|flight)/i.test(q)) return found
  const low = cleaned.toLowerCase()
  const koName = found.ko.replace(/공항$/, '')
  const exact =
    found.iata.toLowerCase() === low ||
    koName.toLowerCase() === low ||
    found.city.toLowerCase() === low ||
    found.en.toLowerCase() === low ||
    found.en.toLowerCase().startsWith(low + ' ') ||
    found.en.toLowerCase().includes(low)
  return exact ? found : null
}

async function switchAirportByVoice(found: AirportInfo, said: string): Promise<void> {
  ftPage = 1
  lensMenu = { screen: 'home', cursor: 0, loungeIndex: 0 }
  conversation.addUser(said)
  conversation.addAssistant(L(`${found.ko}(${found.iata}) 공항으로 바꿨어요.`, `Switched to ${found.en} Airport (${found.iata}).`), Date.now())
  saveHistory()
  ui.setAskNote(L(`${found.ko}(${found.iata}) 공항으로 바꿨어요.`, `Switched to ${found.en} Airport (${found.iata}).`), 'ok')
  await setMode('airport', true, { open: true })
  await loadAirport(found.iata)
  ui.setAskNote(L(`${found.ko}(${found.iata}) 공항으로 바꿨어요.`, `Switched to ${found.en} Airport (${found.iata}).`), 'ok')
}

/** ▶ 홈 메뉴에서 한 항목을 연다 (index = 안경 리스트가 알려 준 고른 줄). */
async function activateHomeItem(index = lensMenu.cursor): Promise<void> {
  const c = index
  if (c === 0) {
    if (settings.handsFree) followUp.begin()
    await startListening()
    return
  }
  if (c === 1) {
    lensMenu = { screen: 'home', cursor: c, loungeIndex: 0 }
    await setMode('airport', true, { open: true })
    return
  }
  if (c === 2) {
    lensMenu = { screen: 'facilities', cursor: 0, loungeIndex: 0 }
    await paintMenu()
    return
  }
  if (c === 3) {
    lensMenu = { screen: 'food', cursor: 0, loungeIndex: 0 }
    await paintMenu()
    return
  }
  lensMenu = { screen: 'news-trans', cursor: 0, loungeIndex: 0 }
  await paintMenu()
}

async function handleMenuTap(index = lensMenu.cursor): Promise<void> {
  const screen = lensMenu.screen
  lensMenu = { ...lensMenu, cursor: index }
  const ap = menuAirport()
  const guide = ap ? ftGetGuide(ap.iata) : null
  if (screen === 'home') {
    await activateHomeItem(index)
    return
  }
  if (screen === 'facilities') {
    if (index === 0) {
      lensMenu = { screen: 'lounge', cursor: 0, loungeIndex: 0 }
      await paintMenu()
      return
    }
    if (index === 1) {
      lensMenu = { screen: 'smoking', cursor: 0, loungeIndex: 0 }
      await paintMenu()
      return
    }
    if (index === 2) {
      lensMenu = { screen: 'transit', cursor: 0, loungeIndex: 0 }
      await paintMenu()
      return
    }
    openMapOnPhone(menuUi.airportMapsUrl(ap))
    await flashMenu(L('폰에서 구글맵 길안내를 열었어요.', 'Opened Google Maps directions on the phone.'))
    return
  }
  if (screen === 'lounge') {
    const count = Math.max(1, menuUi.loungeCount(guide))
    lensMenu = { ...lensMenu, loungeIndex: menuUi.stepCursor(lensMenu.loungeIndex, 'next', count) }
    await paintMenu()
    return
  }
  if (screen === 'smoking' || screen === 'transit') {
    lensMenu = { screen: 'facilities', cursor: 0, loungeIndex: 0 }
    await paintMenu()
    return
  }
  if (screen === 'food') {
    const spots = menuUi.foodSpots(ftCode)
    const spot = spots[index]
    if (!spot) return
    const view = menuUi.foodItemView(spot, ftCode, index)
    openMapOnPhone(menuUi.foodMapsUrl(spot, ftCode, ap))
    await flashMenu(
      L(`${view.n} — 폰에서 구글맵 도보 길안내를 열었어요.`, `${view.n} — opened walking directions in Google Maps on the phone.`),
    )
    return
  }
  if (screen === 'news-trans') {
    if (index === 0) {
      lensMenu = { screen: 'home', cursor: 4, loungeIndex: 0 }
      await setMode('news', true, { open: true })
      return
    }
    lensMenu = { screen: 'home', cursor: 4, loungeIndex: 0 }
    await setMode('trans', true, { open: true })
  }
}

/**
 * A tap on the native list row the firmware highlight is on (listEvent CLICK +
 * currentSelectItemIndex): the wearer's own tap choice still wins, otherwise it
 * opens that menu row at once — no cursor redraw, no wait.
 */
function handleListSelect(sel: ListSelection): void {
  if (sel.event === 'doubleTap') {
    void handleDoubleTap()
    return
  }
  if (phase !== 'idle' || mode !== 'assistant' || !menuShown() || settings.tap === 'modes' || settings.tap === 'photo') {
    void handleTap()
    return
  }
  void handleMenuTap(Math.max(0, Math.trunc(sel.index)))
}

/** 두 번 톡: 상위 메뉴로 한 단계 올라간다. */
async function menuBackOne(): Promise<void> {
  // 리스트는 다시 그려지면 펌웨어 하이라이트가 첫 줄로 돌아가므로 cursor 는 0.
  if (lensMenu.screen === 'lounge' || lensMenu.screen === 'smoking' || lensMenu.screen === 'transit') {
    lensMenu = { screen: 'facilities', cursor: 0, loungeIndex: 0 }
  } else if (lensMenu.screen === 'facilities' || lensMenu.screen === 'food' || lensMenu.screen === 'news-trans') {
    lensMenu = { screen: 'home', cursor: 0, loungeIndex: 0 }
  } else {
    lensMenu = { screen: 'home', cursor: 0, loungeIndex: 0 }
  }
  ui.setAskNote(L('상위 메뉴로 돌아왔어요.', 'Back to the previous menu.'))
  await paintMenu()
}

// 📷 The relay room, while a photo is awaited or explained.
let photoTimer: ReturnType<typeof setInterval> | null = null
let photoDeadline = 0
let photoPolling = false
let photoPollStartedAt = 0
/**
 * When the wait's poll timer last ticked (1.4.5). A tick that comes back
 * seconds late is the WebView waking up after a freeze, which is a return.
 */
let photoLastTickAt = 0
/** The photo wait's countdown: one lens repaint every ten seconds. */
let photoCountdownTimer: ReturnType<typeof setInterval> | null = null
export const PHOTO_COUNTDOWN_MS = 10_000
/** Tests shorten the countdown; the app keeps ten seconds. */
let photoCountdownMs = PHOTO_COUNTDOWN_MS
export function setPhotoCountdownMs(ms: number): void {
  photoCountdownMs = Math.max(5, Math.round(ms))
}
/** The question the waiting photo will be explained for. */
let photoQuestion = ''
/** When that question was asked: a written one older than ten minutes is dropped. */
let photoAskedAt = 0
/** A startup/return look at the room is talking to the relay right now (1.2.4). */
let pendingPhotoCheckInFlight = false
/** When the last such look started, so a burst of focus events is one request. */
let pendingPhotoCheckAt = 0
/** A look that was throttled away comes back once the throttle is over (1.2.4). */
let pendingPhotoCheckLater: ReturnType<typeof setTimeout> | null = null
/** Counts the looks, so a hung one that times out cannot free a newer lock. */
let pendingPhotoCheckSeq = 0
/** A poll left hanging by a suspended WebView must not block the next one. */
const PHOTO_POLL_STALE_MS = 6000
/**
 * Coming back on screen starts a fresh poll this soon even if the one the
 * Camera app interrupted is still hanging (1.4.2): the wearer is standing with
 * the photo taken, and six seconds of a dead request is six seconds of nothing.
 */
const PHOTO_RETURN_BYPASS_MS = 1000
/** Counts the polls, so a hung one that ends late cannot free a newer lock. */
let photoPollSeq = 0
/** A return poll that had to wait for the in-flight lock to age (1.4.2). */
let photoReturnLater: ReturnType<typeof setTimeout> | null = null

// 🎵 One six-second listen to the room.
let soundRecorder: Recorder | null = null
let soundTimer: ReturnType<typeof setInterval> | null = null
let soundDeadline = 0
let soundQuestion = ''

// 🌐 통역 (1.3.0): one live session, and nothing else while it runs — leaving
// the tab stops its socket and its microphone (see trans/session.ts).
let trans: TransSession | null = null

// 📰 The headlines the tab currently holds.
let newsDigest: NewsDigest | null = null
let newsIndex = 0
let newsBusy = false
/** Counts news requests, so a newer tap on the temple wins over an older fetch. */
let newsSeq = 0

// ── 🔴 Gemini Live (1.1.4) ────────────────────────────────────────────────
/** The open live session, while a question is being heard or answered. */
let live: LiveSession | null = null
/** The phone playing (or about to play) the model's 24 kHz voice. */
let livePlayer: LivePlayer | null = null
/** When the queued live audio runs out: double tap is 정지 until then. */
let liveAudioEndsAt = 0
/** After a quota or socket failure the live route stands down for a while. */
let liveDownUntil = 0
let liveVoiceTimer: ReturnType<typeof setInterval> | null = null

/** The idle screen's quotes, kept between refreshes (see dashboard.ts). */
const board = new QuoteBoard({
  relayUrl: () => settings.relayUrl,
  entries: () => parseStocks(settings.dashStocks),
  onSnapshot: (snapshot) => ui.showDashQuotes(parseStocks(settings.dashStocks), snapshot),
})

/** The sky for the dashboard's first line (Open-Meteo caches it for ten minutes). */
let weatherNow: WeatherNow | null = null
let weatherAt = 0
const WEATHER_REFRESH_MS = 10 * 60 * 1000

/**
 * 1.4.6: the dust at the same coordinates as the sky, and the two batteries the
 * left box can show. Each is allowed to be missing — the box draws what arrived.
 */
let dustNow: DustNow | null = null
let batteryNow: BatteryNow = {}
let batteryAt = 0
const BATTERY_REFRESH_MS = 2 * 60 * 1000

// ── 📍 지금 있는 곳 (1.1.2) ─────────────────────────────────────────────────
// The phone's GPS or the coordinate MacroDroid pushed to the relay. A fix from
// the last ten minutes is still where the wearer is standing; past that a new
// question asks again. Nothing is guessed when both sources are silent.
let hereFix: GeoFix | null = null
const LOCATION_REUSE_MS = 10 * 60 * 1000

/**
 * The wearer's location for this question. A local question (근처·맛집·여기) is
 * worth waiting a few seconds for the phone's GPS; any other question uses the
 * fix this screen already holds, so "모나리자 누가 그렸어" never sits on a
 * satellite fix (or a relay round trip) it will not use.
 */
async function locationFor(question: string): Promise<GeoFix | null> {
  const usable = hereFix && locationIsFresh(hereFix) ? hereFix : null
  if (!looksLocal(question)) return usable
  if (hereFix && Date.now() - hereFix.updatedAt <= LOCATION_REUSE_MS) return hereFix
  const fix = await currentLocation({
    relayUrl: settings.relayUrl,
    token: settings.notifyToken,
    timeoutMs: 3500,
  })
  if (fix) {
    hereFix = fix
    ui.showLocationHere(fix)
    refreshAnswerNav()
    return fix
  }
  // A fix a while old still says where they are, as long as it is the same walk.
  return usable
}

/** One deliberate read for the location card (relay always, GPS when asked). */
async function refreshLocationCard(gps = false): Promise<GeoFix | null> {
  const fix = await currentLocation({
    relayUrl: settings.relayUrl,
    token: settings.notifyToken,
    timeoutMs: 6000,
    gps,
  })
  if (fix) hereFix = fix
  const shown = fix ?? (hereFix && locationIsFresh(hereFix) ? hereFix : null)
  ui.showLocationHere(shown)
  refreshAnswerNav()
  return fix
}

/**
 * The answer card's 길찾기 links (1.1.3) start from where the wearer is now, so
 * a fix that arrives after the answer rewrites them with the walk's origin.
 */
function refreshAnswerNav(): void {
  if (!lastAnswer) return
  ui.showPlaceLinks(lastAnswer.places, hereFix)
}
/** 💬 Notifications this screen has seen, newest first. */
const recentNotifies: NotifyItem[] = []
let notifyTimer: ReturnType<typeof setInterval> | null = null
let popupTimer: ReturnType<typeof setTimeout> | null = null
/** A notification that arrived while the lens was busy; shown when it is free. */
let pendingNotify: NotifyItem | null = null

const HINT =
  '안경 다리 한 번 톡: 메뉴 열기·말하기 · 위아래 쓸기: 메뉴 고르기 · 두 번 톡: 한 단계 위로(홈에선 앱 종료)·답 접기.'

// ── Lens ────────────────────────────────────────────────────────────────────
/** The text area of one box of `layout`, in lens pixels. */
function boxGeo(layout: LensLayout, id: number): ColumnGeometry {
  const boxes = lensContainers(layout)
  const box = boxes.find((c) => c.id === id) ?? boxes[0]
  const g = boxGeometry(box)
  return { maxWidth: g.maxWidth, maxLines: g.maxLines, measure: getTextWidth }
}

/**
 * Puts `layout` on the glasses with these texts, and mirrors it on the phone.
 * A change of shape needs `rebuildPageContainer` (1.1.1); the same shape only
 * rewrites the boxes whose text changed, so a price tick is one small write.
 */
async function paintPage(
  layout: LensLayout,
  texts: Record<number, string>,
  opts: { swipeTabs?: boolean } = {},
): Promise<boolean> {
  const boxes = lensContainers(layout)
  const wanted: Record<number, string> = {}
  for (const box of boxes) wanted[box.id] = texts[box.id] ?? ''
  // 1.2.1: the four tabs ride at the head of the status bar on every screen the
  // wearer can be looking at. The slim strip has no status box — its header
  // carries the bar instead (see `showDashboardLens`).
  if (layout === 'page' || layout === 'menu' || layout === 'cols2') wanted[STATUS_ID] = modeStatus(wanted[STATUS_ID] ?? '')
  // 1.3.1: this screen's swipe is the tab bar's. The answer, the headline list and
  // the subtitle leave it false, so their swipe stays the firmware's scroll.
  swipeSelectsTabs = opts.swipeTabs === true
  // Native list rows cannot be rewritten in place (no in-place updates): when a
  // list box's rows differ from what is on the lens, the page is rebuilt.
  const listChanged = boxes.some((b) => b.kind === 'list' && wanted[b.id] !== lensTexts[b.id])
  if (layout !== lensLayout || listChanged) {
    const ok = await glasses.setPage(layout, wanted)
    // 🔗 The header's badge follows the bridge's own answer (1.3.0): a create or
    // rebuild that comes back false is the glasses not answering.
    ui.setGlassesLink(glasses.isReal ? (ok ? 'connected' : 'disconnected') : 'preview')
    if (ok) {
      lensLayout = layout
      lensTexts = wanted
    } else if (layout !== 'page' && layout !== 'blank') {
      // A rebuild the glasses refused: keep the old page, say so on the phone,
      // and try the shape again at the next refresh.
      ui.setDashNote('안경에 대쉬보드를 그리지 못했어요. 잠시 뒤 다시 시도할게요.', 'error')
    }
    ui.previewLens(ok ? layout : (lensLayout ?? 'page'), lensTexts)
    return ok
  }
  for (const box of boxes) {
    if (box.kind === 'list') continue
    const text = wanted[box.id]
    if (text === lensTexts[box.id]) continue
    await glasses.setText(box.id, box.name, text)
    lensTexts = { ...lensTexts, [box.id]: text }
  }
  if (glasses.isReal) ui.setGlassesLink('connected')
  ui.previewLens(layout, lensTexts)
  return true
}

/**
 * Blank lines under the last visible line, so the body is taller than its box
 * (1.3.1). Even G2 only scrolls text it has to and only reports a swipe on text it
 * can scroll — so without this an idle screen's swipe would never reach the app.
 *
 * The last line carries a single `·`: blank lines below the box are never seen,
 * and a real character means no trimmer (SDK, bridge or firmware) can drop the
 * overflow the gesture depends on. Two lines past the box for a margin, since an
 * overflow of a few pixels may not count as scrollable.
 */
export function padForSwipe(body: string, maxLines: number): string {
  const lines = body ? body.split('\n').length : 0
  // Three lines past the last line that fits: the overflow is unmistakable to the
  // firmware, and the marker that guarantees it sits well below the box, so none
  // of it can peek into what the wearer sees.
  const pad = maxLines + 2 - lines
  if (pad <= 0) return body
  return `${body}${'\n'.repeat(pad)}·`
}

/**
 * The status bar's text room on the lens: 576 wide, 4px of padding each side
 * (the status box of `page` and of `cols2` are both this wide).
 */
const STATUS_ROOM = LENS_W - 2 * PAD

/**
 * The status line with the four tabs in front (1.2.1): `[비서]  사진  뉴스  소리 ·
 * 톡: 또 묻기`. The bar is 189px, so the state that follows keeps 379.
 *
 * When a state is too long for what is left, its tail is dropped instead of
 * running off the lens — and the bar itself is never the part that goes, which
 * is the whole point of putting it there.
 */
function modeStatus(status: string | undefined): string {
  const bar = modeBarMarked(mode, tabCursor)
  const state = String(status ?? '')
    .trim()
    .split(' · ')
    .filter(Boolean)
  const parts = [bar, ...state]
  while (parts.length > 1 && getTextWidth(parts.join(' · ')) > STATUS_ROOM) parts.pop()
  return parts.join(' · ')
}

/**
 * What the temple does in this tab, in the lens's few words (1.2.1). The idle
 * screens carry this line so "how do I get out of here" never needs guessing.
 */
function tabHint(which: Mode): string {
  const run =
    settings.tap === 'modes'
      ? L('톡: 다음 탭', 'Tap: next tab')
      : settings.tap === 'photo' || which === 'photo'
        ? L('톡: 사진 대기', 'Tap: photo wait')
        : which === 'sound'
          ? L('톡: 6초 듣기', 'Tap: listen 6s')
          : which === 'news'
            ? L('톡: 다음 뉴스 탭', 'Tap: next news tab')
            : which === 'airport'
              ? L('톡: 다음 페이지', 'Tap: next page')
              : L('톡: 말하기', 'Tap: speak')
  return `${run} · ${doubleTapHint(which)}`
}

/**
 * What one temple tap does in 📰 뉴스, in the lens's few words (1.2.2): a tap
 * moves the category, unless the wearer made the tap a tab switch.
 */
function newsTapHint(): string {
  const run =
    settings.tap === 'modes' ? '톡: 다음 탭' : settings.tap === 'photo' ? '톡: 사진 대기' : '톡: 다음 뉴스 탭'
  return `${run} · ${doubleTapHint('news')}`
}

/** The double tap in a word: the wearer's own choice, else leave the tab. */
function doubleTapHint(which: Mode): string {
  if (settings.doubleTap === 'sound') return L('두 번 톡: 소리 듣기', '2-tap: listen')
  if (settings.doubleTap === 'photo') return L('두 번 톡: 사진 대기', '2-tap: photo wait')
  if (settings.doubleTap === 'news') return L('두 번 톡: 뉴스 읽기', '2-tap: read news')
  if (which === 'airport') return L('두 번 톡: 종료', '2-tap: exit')
  if (which !== 'assistant') return L('두 번 톡: 나가기', '2-tap: back')
  return dashboardLive() ? L('두 번 톡: 접기', '2-tap: fold') : L('두 번 톡: 방금 답 다시 보기', '2-tap: reopen answer')
}

async function showAnswerLens(): Promise<void> {
  // The answer body stays within seven wrapped lines (lens.ts), so the page fits
  // the lens and the firmware never scrolls it away; there is no page to turn.
  await paintPage('page', {
    [STATUS_ID]: lensStatus(['답변', '톡: 또 묻기']),
    [BODY_ID]: answerLensText,
  })
  // Looking at the answer restarts the countdown to an empty lens.
  if (phase === 'answer') armAutoClear()
}

/** The invitation of the wearer's own tab: the short body and how to move. */
function idleBody(which: Mode): string {
  const info = modeInfo(which)
  return `${info.idle}\n\n${tabHint(which)}`
}

/** The ordinary idle screen of the home tab: the ▶ cursor menu (no dashboard). */
async function showIdleLens(): Promise<void> {
  await paintMenu()
}

// ── 📈 Idle dashboard ────────────────────────────────────────────────────────
// While the wearer waits, the lens is their glance: the clock and the sky, their
// stocks with today's move and (if they typed one) their own return, and the two
// exchange rates they spend in. Off keeps the lens blank as before.
function idleNow(): boolean {
  return phase === 'idle'
}

/** True when the wearer wants prices on the lens at all. */
function dashboardLive(): boolean {
  return settings.dashMode !== 'off'
}

/**
 * What the idle lens shows (1.1.1): the chosen shape built from the last good
 * quotes and the sky, a fully folded lens, or the plain invitation when the
 * dashboard is off.
 */
async function showDashboardLens(): Promise<void> {
  if (!idleNow()) return
  // The dashboard belongs to 🎙️ 비서: the news list, the camera's invitation and
  // the ear's invitation are the other tabs' idle screens (1.2.0). A tab the swipe
  // is pointing at owns the lens too (1.3.1), so a price tick never paints over
  // the choice being made.
  if (mode !== 'assistant' || tabCursor) return
  if (!dashboardLive()) {
    await showIdleLens()
    return
  }
  if (dashFolded) {
    // A folded dashboard is a clear lens, and stays clear (1.1.1): no pad, no
    // swipe — nothing is on the lens to scroll, so the temple does nothing there.
    await paintPage('blank', { [BODY_ID]: '' })
    return
  }
  const snapshot = board.current
  const input: DashboardInput = {
    entries: parseStocks(settings.dashStocks),
    quotes: snapshot?.quotes ?? [],
    fx: snapshot?.fx ?? null,
    now: new Date(),
    weather: weatherNow,
    // 1.4.3: no pinned city means the place the sky came back for — the phone's
    // location, named the way the lens can hold it.
    city: String(settings.dashCity || '').trim() || herePlaceLabel(),
    // The slim strip has no status bar, so the bar opens its header (1.2.1).
    // One space between the four words here: the header also carries the clock,
    // the sky and both rates, and this is the one line that has all of them.
    tabs: modeBar('assistant', ' '),
  }
  if (settings.dashMode === 'cols2') {
    // The right column is the box the temple's gestures land on (`capture`), so
    // it is the one that carries the pad that makes a swipe reach the app.
    const right = boxGeo('cols2', RIGHT_ID)
    const leftItems = parseLeftItems(settings.leftItems)
    await paintPage(
      'cols2',
      {
        // 1.4.6: the left card is whatever the wearer checked in settings — the
        // clock, the sky, the batteries, a rate, a world clock, a memo, a D-Day —
        // fitted into the box here, so the phone's preview and the lens agree.
        [LEFT_ID]: buildLeftBox(
          {
            now: input.now,
            weather: weatherNow
              ? {
                  name: weatherNow.place.name,
                  tempC: weatherNow.tempC,
                  feelsC: weatherNow.feelsC,
                  rain: weatherNow.days[0]?.rain ?? null,
                  code: weatherNow.code,
                }
              : null,
            dust: dustNow,
            city: input.city,
            fx: input.fx,
            battery: batteryNow,
            world: worldZone(settings.leftWorld),
            memo: settings.leftMemo,
            dday: { label: settings.leftDdayLabel, date: settings.leftDdayDate },
          },
          { items: leftItems, geo: boxGeo('cols2', LEFT_ID) },
        ),
        [RIGHT_ID]: padForSwipe(buildStockColumn(input, right), right.maxLines),
        [STATUS_ID]: buildDashboardStatus(tabHint('assistant')),
      },
      { swipeTabs: true },
    )
    return
  }
  const layout: LensLayout = settings.dashMode === 'slimBottom' ? 'slimBottom' : 'slimTop'
  const slim = boxGeo(layout, BODY_ID)
  await paintPage(
    layout,
    { [BODY_ID]: padForSwipe(buildSlimDashboard(input, slim), slim.maxLines) },
    { swipeTabs: true },
  )
}

async function refreshQuotes(force = false): Promise<void> {
  if (!dashboardLive()) return
  const snapshot = await board.refresh(force)
  if (!snapshot) ui.setDashNote(board.error || '시세를 받지 못했어요. 잠시 뒤 다시 시도할게요.', 'error')
  if (idleNow() && mode === 'assistant' && !popupTimer) await showDashboardLens()
}

async function refreshWeather(force = false): Promise<void> {
  if (!dashboardLive()) return
  if (!force && Date.now() - weatherAt < WEATHER_REFRESH_MS) return
  // 1.4.3: with no city pinned, the sky is the weather where the phone says the
  // wearer is (GPS, or the coordinate MacroDroid pushed to the relay). The home
  // city is only what is left when neither source has ever answered.
  const here = String(settings.dashCity || '').trim() ? null : await dashboardLocation()
  const next = await loadDashboardWeather(settings.dashCity || '', fetch, here)
  // A failed lookup is retried at the next dashboard refresh, not in ten
  // minutes: the header keeps the clock either way.
  if (!next) return
  weatherNow = next
  weatherAt = Date.now()
  // 1.4.6: the dust is taken where the sky was, on the same ten-minute clock.
  // It is asked for only when the wearer kept the weather line on the lens.
  if (parseLeftItems(settings.leftItems).includes('weather')) void refreshDust(next)
  if (idleNow() && mode === 'assistant' && !popupTimer) await showDashboardLens()
}

/** The dust at the coordinates the weather came back for, quiet on any failure. */
async function refreshDust(weather: WeatherNow): Promise<void> {
  const place = weather.place
  const next = await loadDust(place.lat, place.lon, fetch)
  if (!next) return
  dustNow = next
  if (idleNow() && mode === 'assistant' && !popupTimer) await showDashboardLens()
}

/**
 * Both batteries for the left box (1.4.6): the glasses' from the Even app, the
 * phone's from the WebView's Battery API. Read at most every two minutes, and
 * only while the wearer keeps the battery line on the lens.
 */
async function refreshBattery(force = false): Promise<void> {
  if (!dashboardLive()) return
  if (!force && Date.now() - batteryAt < BATTERY_REFRESH_MS) return
  if (!parseLeftItems(settings.leftItems).includes('battery')) return
  batteryAt = Date.now()
  const [g2, phone] = await Promise.all([
    glasses.battery ? glasses.battery() : Promise.resolve(null),
    readPhoneBattery(),
  ])
  const same = batteryNow.glasses === g2 && batteryNow.phone === phone
  batteryNow = { glasses: g2, phone }
  if (!same && idleNow() && mode === 'assistant' && !popupTimer) await showDashboardLens()
}

/**
 * The place name the lens and the prompts use for where the wearer is now: the
 * neighbourhood the map gave for the last fix, shortened to what a lens line
 * holds (1.4.3). Empty when there is no fresh fix — nothing is assumed then.
 */
function herePlaceLabel(): string {
  return hereFix && locationIsFresh(hereFix) ? shortPlaceName(hereFix.label) : ''
}

/**
 * The fix the dashboard's sky is taken at. A fix this screen already holds for
 * ten minutes is still where the wearer is standing, so the phone is not asked
 * again for every refresh; a failed read costs nothing, because the weather then
 * falls back to the home city.
 */
async function dashboardLocation(): Promise<GeoFix | null> {
  if (hereFix && Date.now() - hereFix.updatedAt <= LOCATION_REUSE_MS) return hereFix
  const fix = await currentLocation({
    relayUrl: settings.relayUrl,
    token: settings.notifyToken,
    timeoutMs: 3000,
  })
  if (fix) hereFix = fix
  return fix ?? (hereFix && locationIsFresh(hereFix) ? hereFix : null)
}

async function refreshDashboard(force = false): Promise<void> {
  if (!dashboardLive()) return
  await Promise.all([refreshQuotes(force), refreshWeather(force), refreshBattery(force)])
}

/**
 * Idle-screen paints go through this queue (1.3.1): the firmware can deliver one
 * swipe as two events, and two repaints racing would leave the lens showing the
 * tab the wearer already walked past. Each job paints whatever is true when it
 * runs, so the last one always wins.
 */
let idlePaintQueue: Promise<void> = Promise.resolve()
function queueIdlePaint(job: () => Promise<void>): Promise<void> {
  idlePaintQueue = idlePaintQueue.then(job).catch(() => undefined)
  return idlePaintQueue
}

/**
 * What belongs on the idle lens: a notification that was waiting, else the
 * open tab's own screen (the dashboard, the camera's invitation, the headlines,
 * the ear's invitation), else the blank invitation. One place, so every way back
 * to idle (a countdown, 새 대화, a returning notification) lands on the same screen.
 */
async function restoreIdleLens(): Promise<void> {
  if (!idleNow()) return
  clearPopup()
  if (pendingNotify) {
    const item = pendingNotify
    pendingNotify = null
    await showNotification(item)
    return
  }
  // 1.3.1: a tab the swipe has pointed at keeps the lens until it is opened or let
  // go, so a countdown, a notification or a returning screen never loses it.
  if (mode === 'photo') {
    await paintPage(
      'page',
      { [STATUS_ID]: '', [BODY_ID]: padForSwipe(idleBody('photo'), lensGeo.maxLines) },
      { swipeTabs: true },
    )
    return
  }
  if (mode === 'news') {
    await paintNewsLens()
    return
  }
  if (mode === 'airport') {
    if (!ftState || ftState.airport.iata !== ftCode) void loadAirport(ftCode)
    await showAirportLens()
    return
  }
  if (mode === 'trans') {
    // A running session owns the lens; leaving and coming back must not wipe
    // the subtitle that is being read.
    if (trans) {
      trans.repaint()
      return
    }
    await paintPage(
      'page',
      { [STATUS_ID]: '', [BODY_ID]: padForSwipe(idleBody('trans'), lensGeo.maxLines) },
      { swipeTabs: true },
    )
    return
  }
  if (mode === 'sound') {
    await paintPage(
      'page',
      { [STATUS_ID]: '', [BODY_ID]: padForSwipe(idleBody('sound'), lensGeo.maxLines) },
      { swipeTabs: true },
    )
    return
  }
  if (lensMenu.screen !== 'home') {
    await paintMenu()
    if (dashboardLive() && !dashFolded) {
      void refreshQuotes()
      void refreshWeather()
      void refreshBattery()
    }
    return
  }
  await showDashboardLens()
  if (dashboardLive() && !dashFolded) {
    void refreshQuotes()
    void refreshWeather()
    // 1.4.6: the batteries are read on the first frame too — the wearer sees
    // `안경 82%` as soon as the card is up, not two minutes later.
    void refreshBattery()
  }
}

// ── 💬 Important notifications ───────────────────────────────────────────────
// While this screen is open it asks the relay gently (one KV read every few
// seconds). What arrives takes the lens for the wearer's chosen few seconds and
// then the dashboard (or the waiting notification) comes back by itself.
function clearPopup(): void {
  if (popupTimer) clearTimeout(popupTimer)
  popupTimer = null
}

async function showNotification(item: NotifyItem): Promise<void> {
  if (!idleNow()) {
    pendingNotify = item
    return
  }
  clearPopup()
  const popup = buildNotifyPopup(item, lensGeo)
  await paintPage('page', { [STATUS_ID]: popup.status, [BODY_ID]: popup.body })
  ui.setNotifyNote(`안경에 알림을 띄웠어요: ${item.app}`, 'ok')
  popupTimer = setTimeout(() => {
    popupTimer = null
    void restoreIdleLens()
  }, clampNotifySec(settings.notifySec) * 1000)
}

function deliverNotification(item: NotifyItem): void {
  if (recentNotifies.some((n) => n.id === item.id)) return
  recentNotifies.unshift(item)
  recentNotifies.splice(5)
  ui.showNotifyList(recentNotifies)
  if (idleNow() && !popupTimer) {
    void showNotification(item)
    return
  }
  pendingNotify = item
  ui.setNotifyNote('지금은 안경이 다른 일을 하고 있어요. 알림은 폰에 적어 뒀다가 잠시 뒤 보여 줄게요.', 'ok')
}

async function pollNotifyNow(): Promise<void> {
  if (!settings.notifyOn || !settings.notifyToken || !settings.relayUrl) return
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
  const item = await pollNotification(settings.relayUrl, settings.notifyToken)
  if (item) deliverNotification(item)
}

function syncNotifyLoop(): void {
  const on = !!(settings.notifyOn && settings.notifyToken && settings.relayUrl)
  if (!on) {
    if (notifyTimer) clearInterval(notifyTimer)
    notifyTimer = null
    return
  }
  if (!notifyTimer) notifyTimer = setInterval(() => void pollNotifyNow(), NOTIFY_POLL_MS)
  void pollNotifyNow()
}

// ── Auto-clear and putting the answer away ──────────────────────────────────
// The lens empties itself after the wearer's chosen time; `lastAnswer`, the
// phone's answer card and the conversation are never touched by it, and two
// taps bring the same answer back (1.0.6).
const autoClear = new AutoClearTimer(() => {
  void clearLensAfterTimer()
})

function armAutoClear(): void {
  autoClear.start(settings.autoClearSec)
}

async function clearLensAfterTimer(): Promise<void> {
  if (phase !== 'answer') return
  await putAnswerAway(true)
}

/** True while the answer is being read — here, by Gemini's own voice, or by MacroDroid (see below). */
function voiceSpeaking(): boolean {
  return webhookSpeaking || isSpeaking() || liveSpeaking()
}

/**
 * Empties the lens while keeping the answer on the phone. `told` adds the note
 * for a countdown (a double tap needs no explanation: the wearer just did it).
 */
async function putAnswerAway(told: boolean): Promise<void> {
  autoClear.cancel()
  setPhase('idle')
  ui.setStatus('idle', readyStatus())
  // The phone now says where the answer went, instead of "안경에 떠 있어요".
  ui.noteLensEmpty(dashboardLive())
  if (told) {
    ui.setAskNote(
      dashboardLive()
        ? `안경 화면을 비웠어요(${autoClearLabel(settings.autoClearSec)}). 답변은 폰에 그대로 있고, 안경 대기 화면에서 두 번 톡 하면 대쉬보드가 접히거나 펼쳐져요.`
        : `안경 화면을 비웠어요(${autoClearLabel(settings.autoClearSec)}). 답변은 폰에 그대로 있고, 안경 다리를 두 번 톡 하면 다시 떠요.`,
    )
  }
  // The idle lens comes back — the open tab's own screen (1.2.1), or the
  // dashboard when it is on, or the invitation when it is not.
  await restoreIdleLens()
}

/** Puts `lastAnswer` back on the lens, with a fresh countdown. */
async function reopenAnswer(): Promise<void> {
  if (!lastAnswer) return
  clearPopup()
  answerLensText = buildFullLensText(buildAnswerDoc(lastAnswer), lensGeo)
  const meta = answerMeta(lastAnswer)
  setPhase('answer')
  ui.showAnswer(lastAnswer, meta, hereFix)
  ui.setStatus('ok', meta)
  ui.setAskNote(answerHint())
  await showAnswerLens()
}

function answerHint(followUpComing = false): string {
  // 1.4.4: with the loop running, the useful line is that the mic comes back.
  if (followUpComing) return CONTINUOUS_ANSWER_HINT
  // With the dashboard on, the idle lens's double tap belongs to folding it
  // (1.1.1), so only a dashboard-free lens promises the answer back.
  return dashboardLive()
    ? '안경 다리 한 번 톡: 또 묻기 · 두 번 톡: 답 접기(지난 답은 폰에 있어요)'
    : '안경 다리 한 번 톡: 또 묻기 · 두 번 톡: 답 접기(다시 두 번: 다시 보기)'
}

// ── 🗂️ 네 모드 (1.2.0) ────────────────────────────────────────────────────
/**
 * Brings one tab forward, on the phone and in the glasses' behaviour. The lens
 * follows only when nothing is on it to lose: an answer being read stays up.
 *
 * `open` (1.2.1) is the wearer naming a tab out loud — "뉴스 열어줘", "사진" —
 * and it means they want to be looking at that tab now: an answer on the lens is
 * put away (it stays on the phone) and the tab's own screen takes its place.
 */
async function setMode(
  next: Mode,
  announce = false,
  opts: { load?: boolean; open?: boolean; start?: boolean } = {},
): Promise<void> {
  // 1.3.1: any other way of reaching a tab (a word, the phone, a notification)
  // ends whatever the swipe was pointing at.
  tabCursor = null
  const previous = mode
  const changed = mode !== next
  mode = next
  if (next !== 'assistant') lensMenu = { screen: 'home', cursor: lensMenu.cursor, loungeIndex: 0 }
  // 1.4.4: the loop is the 비서 tab's; leaving it ends the wait instead of leaving
  // a mic that would open on a camera or news screen.
  if (next !== 'assistant') stopFollowUp()
  if (changed) {
    settings = { ...settings, mode: next }
    persist(settings)
    // Leaving 📷 closes the room: an armed room lets MacroDroid take a photo
    // nobody is waiting for.
    if (next !== 'photo') stopPhotoWait()
  }
  ui.setMode(next)
  // 🌐 통역 is a live session, not a screen: the moment another tab comes
  // forward its socket, segmenter and microphone go.
  if (previous === 'trans' && next !== 'trans' && trans) {
    await stopTrans('통역을 끝냈어요.')
  }
  if (announce || changed) ui.setAskNote(ui.modeHint(next))
  if (opts.open === true && !idleNow()) {
    // A spoken tab command is a deliberate move: the answer gives the lens up.
    if (phase === 'answer') await putAnswerAway(false)
    else {
      autoClear.cancel()
      setPhase('idle')
    }
  } else if (!changed || !idleNow()) {
    return
  }
  if (!idleNow()) return
  if (next === 'trans') {
    // Opening the tab starts listening (a strap word, a tap on the phone, or
    // “통역” said out loud) — a wearer whose counterpart has begun talking
    // should not have to press anything else.
    if (opts.start === false) await showTransIdleLens()
    else await startTrans()
    return
  }
  if (next === 'news') {
    // Entering the tab opens its own category; a caller that already knows the
    // category asked for ("경제 뉴스 읽어 줘") loads that one instead.
    if (opts.load !== false) await loadNews(settings.newsCat)
    else await paintNewsLens()
    return
  }
  if (next === 'airport') {
    ftPage = 1
    await ensureAirport()
    return
  }
  await restoreIdleLens()
}

/**
 * Can a temple swipe walk the tab bar right now (1.3.1)? Only on a screen with
 * nothing to lose and nothing to scroll: the idle screen, with no room open, no
 * six-second listen running, no interpreter session and no notification on the
 * lens — and only when the body fits its box, because a body taller than the lens
 * is scrolled by the firmware and owns the swipe (an answer, the headline list,
 * the article and the subtitle all keep it).
 */
function swipeWalksTabs(): boolean {
  return idleNow() && !photoTimer && !soundRecorder && !trans && !popupTimer && swipeSelectsTabs
}

/**
 * One swipe on the temple: on the ▶ home menu it moves the cursor (down = next,
 * up = previous); on the airport pages it turns the page. Other tabs' screens
 * keep the swipe for their own scroll.
 */
async function handleTabSwipe(dir: 'next' | 'prev'): Promise<void> {
  if (!swipeWalksTabs()) return
  if (mode === 'assistant') {
    const screen = lensMenu.screen
    if (screen === 'home') {
      lensMenu = { ...lensMenu, cursor: menuUi.stepCursor(lensMenu.cursor, dir, menuUi.HOME_COUNT) }
      ui.setAskNote(L('안경에서 메뉴를 골랐어요 — 톡하면 들어가요.', 'Menu highlighted on the glasses — tap to open.'))
      await queueIdlePaint(() => paintMenu())
      return
    }
    if (screen === 'facilities' || screen === 'news-trans') {
      const count = screen === 'facilities' ? menuUi.FACILITY_COUNT : menuUi.NEWSTRANS_COUNT
      lensMenu = { ...lensMenu, cursor: menuUi.stepCursor(lensMenu.cursor, dir, count) }
      await queueIdlePaint(() => paintMenu())
      return
    }
    if (screen === 'food') {
      const count = Math.max(1, menuUi.foodSpots(ftCode).length)
      lensMenu = { ...lensMenu, cursor: menuUi.stepCursor(lensMenu.cursor, dir, count) }
      await queueIdlePaint(() => paintMenu())
      return
    }
    if (screen === 'lounge') {
      const guide = menuAirport() ? ftGetGuide(ftCode) : null
      const count = Math.max(1, menuUi.loungeCount(guide))
      lensMenu = { ...lensMenu, loungeIndex: menuUi.stepCursor(lensMenu.loungeIndex, dir, count) }
      await queueIdlePaint(() => paintMenu())
      return
    }
    return
  }
  if (mode === 'airport') {
    ftPage = dir === 'next' ? ftHud.nextAirportPage(ftPage) : ftPage <= 1 ? ftHud.AIRPORT_PAGE_COUNT : ftPage - 1
    await queueIdlePaint(() => showAirportLens())
  }
}

/** One temple tap (or one press of the R1 ring). */
async function handleTap(): Promise<void> {
  if (phase === 'listening') {
    if (soundRecorder) {
      await finishSoundCapture()
      return
    }
    await finishListening()
    return
  }
  if (phase === 'thinking') return
  // 🌐 통역 (1.3.0 · 1.5.2): one tap never leaves the window — it switches the
  // top line to 말하기 mode (`● 말하세요 · 톡: 끝`), and the next tap sends what
  // was said. Only the invitation itself (a tab reached by cycling, with nothing
  // running) leaves the tap to the tab.
  if (mode === 'trans' && trans) {
    trans.tap()
    return
  }
  // While the room is open the phone may be in a pocket: a tap asks whether the
  // photo already came (1.4.5) and buys two minutes only when it did not.
  if (photoTimer) {
    await extendPhotoWait()
    return
  }
  // 1.3.1: a tab the swipe has pointed at is opened by this tap, whatever the
  // wearer's own tap gesture says — they picked that tab on purpose, and this is
  // the tap that opens it.
  // A gesture the wearer chose by name wins in every tab; the default (음성 질문)
  // leaves the tap to the tab, so 📷 takes a photo and 🎵 listens.
  if (settings.tap === 'modes') {
    // Cycling is a tab move, so the next tab's own screen comes up even when an
    // answer was being read (1.2.1). 1.3.0: passing through 🌐 shows its
    // invitation rather than opening a live session behind the wearer's back.
    await setMode(nextMode(mode), true, { open: true, start: false })
    return
  }
  if (settings.tap === 'photo') {
    await startPhotoWait()
    return
  }
  if (mode === 'photo') {
    await startPhotoWait()
    return
  }
  if (mode === 'sound') {
    await startSoundCapture()
    return
  }
  if (mode === 'news') {
    // 1.2.2: "뉴스도 탭을 넣어야지 핸드폰에 탭을 넣으면 아무소용없고" — one tap
    // moves the bracket on the glasses itself: [주요] → [경제] → [IT] → [사회].
    await nextNewsCategory()
    return
  }
  // The interpreter's invitation: a tap starts listening.
  if (mode === 'trans') {
    await startTrans()
    return
  }
  // ✈️ 공항: one tap turns to the next lens page (summary → flights → facilities → entry).
  if (mode === 'airport') {
    if (ftState && ftState.status === 'error') {
      await loadAirport(ftCode)
      return
    }
    ftPage = ftHud.nextAirportPage(ftPage)
    await showAirportLens()
    return
  }
  // ▶ assistant home (dashboard off): one tap opens the highlighted menu item.
  if (menuShown()) {
    await handleMenuTap()
    return
  }
  // 1.4.4: the wearer's own tap starts (or restarts) the 연속 대화 loop, with a
  // clean silence count; the loop's own call to startListening keeps its count.
  if (settings.handsFree) followUp.begin()
  await startListening()
}

/**
 * Two quick taps: 정지 first, then whatever zero, one or two of them mean here.
 *
 * 1.2.1 makes the idle tabs a place the wearer can always leave: an answer on
 * the lens is put away first, and the next double tap in 📷 사진·📰 뉴스·🎵 소리
 * steps back to 🎙️ 비서 (home). The wearer's own double-tap choice still wins
 * where they made one.
 */
async function handleDoubleTap(): Promise<void> {
  // 1.4.4: two taps are the way out of 연속 대화. The loop is dropped first, so
  // neither the voice stop below nor the answer that follows can reopen the mic;
  // everything the two taps already meant goes on as before.
  const loop = settings.handsFree && (followUp.active || followUpTimer !== null)
  if (loop) stopFollowUp()
  if (voiceSpeaking()) {
    stopVoice()
    if (loop) ui.setAskNote(CONTINUOUS_STOPPED_NOTE, 'ok')
    return
  }
  if (loop && listening() && !soundRecorder) {
    // Mid-listen: what was already said is still answered, and the microphone
    // stays shut after that answer (the loop is already stopped above).
    await finishListening()
    ui.setAskNote(CONTINUOUS_STOPPED_NOTE, 'ok')
    return
  }
  if (soundRecorder) {
    await finishSoundCapture()
    return
  }
  if (photoTimer) {
    await stopPhotoWait('사진 대기를 껐어요.')
    return
  }
  // 🌐 통역 (1.3.0): two taps are the way out — the session ends and 비서 is
  // back on the lens.
  if (mode === 'trans') {
    await leaveTrans()
    return
  }
  // 1.3.1: a tab the swipe pointed at is let go first — two taps never open a tab
  // and never fold a dashboard the wearer is not looking at.
  if (tabCursor) {
    tabCursor = null
    ui.setAskNote('탭 고르기를 그만뒀어요.')
    await restoreIdleLens()
    return
  }
  // The named gesture wins everywhere.
  if (settings.doubleTap === 'sound') {
    await startSoundCapture()
    return
  }
  if (settings.doubleTap === 'photo') {
    await startPhotoWait()
    return
  }
  if (settings.doubleTap === 'news') {
    await setMode('news', true, { load: false })
    await loadNews(settings.newsCat, { speak: true })
    return
  }
  // An answer being looked at goes away first, whichever tab is open.
  if (phase === 'answer') {
    await putAnswerAway(false)
    if (loop) ui.setAskNote(CONTINUOUS_STOPPED_NOTE, 'ok')
    return
  }
  // ▶ ▶ menu hierarchy: two taps go one level up. From the home menu they close
  // the glasses page (Even Hub shutDownPageContainer(1)).
  if (mode === 'assistant' && menuShown()) {
    if (lensMenu.screen !== 'home') {
      await menuBackOne()
      return
    }
    ui.setAskNote(
      L('안경 페이지를 닫았어요. 다시 쓰려면 앱을 다시 열어 주세요.', 'Closed the glasses page. Reopen the app to continue.'),
      'ok',
    )
    await glasses.exit()
    return
  }
  // ✈️ 공항 pages are children of the home menu: two taps go back to the menu.
  if (mode === 'airport' && idleNow()) {
    lensMenu = { screen: 'home', cursor: 1, loungeIndex: 0 }
    await setMode('assistant', true)
    return
  }
  // 📷·📰·🎵 are tabs, not rooms: two taps come back out to 비서 (home menu).
  if (mode !== 'assistant') {
    await setMode('assistant', true)
    return
  }
  // 비서 with the legacy stock dashboard on: the dashboard folds and unfolds.
  if (dashboardLive()) {
    dashFolded = !dashFolded
    await restoreIdleLens()
  } else if (lastAnswer && (phase === 'idle' || phase === 'error')) {
    await reopenAnswer()
  }
}

// ── Answers that did not start as a typed question (1.2.0) ────────────────
/**
 * The one place an answer reaches the lens, the phone, the conversation and the
 * earphones, whatever made it: a question, a photo, a song or the news.
 */
async function presentResult(
  answer: AskResult,
  opts: {
    speak?: boolean
    here?: GeoFix | null
    lens?: { status: string; body: string }
    /** 1.4.4: 이 답 뒤에 연속 대화로 마이크를 다시 연다(비서 탭의 질문만). */
    followUp?: boolean
  } = {},
): Promise<void> {
  lastAnswer = answer
  const meta = answerMeta(answer)
  conversation.addAssistant(narrationFor(answer), Date.now(), meta)
  saveHistory()
  saveLastAnswer()
  ui.renderLog(conversation.all())
  ui.showAnswer(answer, meta, opts.here ?? hereFix)
  // 1.4.4: the hint promises the next listen only when this answer will really
  // be followed by one (the loop is on and has not been stopped).
  const willFollow = opts.followUp === true && settings.handsFree && followUp.active
  ui.setAskNote(answerHint(willFollow))
  ui.setStatus('ok', meta)
  setPhase('answer')
  if (opts.lens) {
    answerLensText = opts.lens.body
    await paintPage('page', { [STATUS_ID]: opts.lens.status, [BODY_ID]: opts.lens.body })
    if (phase === 'answer') armAutoClear()
  } else {
    answerLensText = buildFullLensText(buildAnswerDoc(answer), lensGeo)
    await showAnswerLens()
  }
  if (opts.speak !== false && settings.ttsOn) speakAnswer(answer)
  else ui.setTtsBusy(false)
  // The last thing: the loop is armed only after the answer owns the screen and
  // the ear, so its wait is measured from a state it can trust.
  if (opts.followUp) armFollowUp('answer')
}

// ── 📷 사진 ─────────────────────────────────────────────────────────────────
// The wearer's visual question becomes a camera request: the room is opened, the
// lens asks for the photo, and the answer is made for the question once the
// photo lands. Nothing about the glasses changes — the camera is still the
// phone's, through MacroDroid.
function photoConfigured(): boolean {
  return !!settings.relayUrl && isValidPhotoToken(photoTokenOf(settings))
}

/**
 * The waiting question goes to storage beside the conversation (1.2.4): the
 * Camera app can have this WebView killed, and a wearer who said "이게 뭐야"
 * should not have to say it again when the app comes back.
 */
function savePendingQuestion(): void {
  writeSaved(
    PHOTO_QUESTION_KEY,
    photoQuestion ? serializePendingPhotoQuestion(photoQuestion, photoAskedAt || Date.now()) : '',
  )
}

/** The question was answered, or its time ran out: storage forgets it too. */
function forgetPendingQuestion(): void {
  photoQuestion = ''
  photoAskedAt = 0
  writeSaved(PHOTO_QUESTION_KEY, '')
}

/** Reads back the question an earlier WebView wrote before Android stopped it. */
async function restorePendingQuestion(): Promise<void> {
  if (photoQuestion) return
  const raw = await readSaved(PHOTO_QUESTION_KEY)
  if (!raw) return
  const saved = parsePendingPhotoQuestion(raw, Date.now())
  if (!saved) {
    // Expired, half-written or from an older build: it is nobody's question now.
    writeSaved(PHOTO_QUESTION_KEY, '')
    return
  }
  photoQuestion = saved.question
  photoAskedAt = saved.askedAt
}

/**
 * Takes a look that the throttle refused, and makes it later (1.2.4).
 */
function schedulePendingPhotoCheck(delayMs: number): void {
  if (pendingPhotoCheckLater) return
  pendingPhotoCheckLater = setTimeout(() => {
    pendingPhotoCheckLater = null
    void checkPendingRelayPhoto()
  }, Math.max(0, delayMs))
}

/**
 * Takes out a photo that arrived while this app was not watching (1.2.4).
 * The phone's Camera app is enough to have this WebView killed, and the timer
 * that watched the room dies with it; until now the photo stayed in the room
 * with the lens saying “(대기 중)” forever. One look at startup, on every return
 * to the screen, and before a new room is opened finds it instead.
 *
 * `true` means a photo was taken out and explained.
 */
async function checkPendingRelayPhoto(opts: { force?: boolean } = {}): Promise<boolean> {
  const now = Date.now()
  // A request left hanging by a suspended WebView must not block every later
  // look — the same lesson `pollPhotoOnce` learned.
  const stuck = pendingPhotoCheckInFlight && now - pendingPhotoCheckAt > PHOTO_POLL_STALE_MS
  const waitMs = pendingPhotoCheckWaitMs(
    {
      configured: photoConfigured(),
      busy,
      phase,
      inFlight: pendingPhotoCheckInFlight && !stuck,
      watching: photoTimer !== null,
      lastStartedAt: pendingPhotoCheckAt,
      now,
    },
    opts,
  )
  if (waitMs === PENDING_PHOTO_BLOCKED) return false
  if (waitMs > 0) {
    // Coming back can be a moment after the startup look: the photo is taken a
    // little later rather than never.
    schedulePendingPhotoCheck(waitMs)
    return false
  }
  const mine = ++pendingPhotoCheckSeq
  pendingPhotoCheckInFlight = true
  pendingPhotoCheckAt = now
  try {
    const token = photoTokenOf(settings)
    const status = await pollPhotoRoom(settings.relayUrl, token)
    if (!status.ok || !status.hasPhoto) return false
    const photo = await fetchRelayPhoto(settings.relayUrl, token)
    if (!photo.ok) {
      // The upload may still be finishing: the next look (or the arm) finds it.
      return false
    }
    // The room is spent: close it before the answer starts, so MacroDroid does
    // not take a photo nobody is waiting for while this one is explained.
    if (photoTimer) await stopPhotoWait(undefined, { restore: false })
    else void disarmPhotoWait(settings.relayUrl, token)
    if (mode !== 'photo') await setMode('photo')
    let dataUrl = photo.dataUrl ?? ''
    if (!dataUrl && photo.blob) {
      try {
        dataUrl = await photoToDataUrl(photo.blob)
      } catch {
        dataUrl = ''
      }
    }
    if (!dataUrl) {
      ui.setPhotoNote('사진이 왔지만 열지 못했어요. 다시 찍어 주세요.', 'error')
      if (idleNow()) await restoreIdleLens()
      return false
    }
    await explainPhotoWith(dataUrl)
    return true
  } finally {
    if (pendingPhotoCheckSeq === mine) pendingPhotoCheckInFlight = false
  }
}

/** What the lens says while the room is open. */
async function paintPhotoWait(extra?: string): Promise<void> {
  const left = waitCountdown(photoDeadline - Date.now())
  const lines = ['카메라로 찍어 주세요', '(대기 중)', '']
  if (photoQuestion) lines.push(`질문: ${photoQuestion}`, '')
  lines.push(`${left} 남음 · 톡: 2분 더`)
  if (extra) lines.unshift(extra, '')
  await paintPage('page', {
    [STATUS_ID]: lensStatus(['대기 중', left, '톡: 2분 더']),
    [BODY_ID]: lines.join('\n'),
  })
}

/**
 * The countdown on the photo wait (1.3.0): the lens says 2:00 → 1:50 → … so a
 * wearer standing in front of a menu can see the app is alive. One repaint per
 * ten seconds, and only the two boxes that changed go over Bluetooth.
 */
function startPhotoCountdown(): void {
  if (photoCountdownTimer) clearInterval(photoCountdownTimer)
  photoCountdownTimer = setInterval(() => {
    if (!photoTimer || !idleNow() || popupTimer) return
    void paintPhotoWait()
  }, photoCountdownMs)
}

function stopPhotoCountdown(): void {
  if (photoCountdownTimer) clearInterval(photoCountdownTimer)
  photoCountdownTimer = null
}

/** Opens the room for two minutes, and watches it. */
async function startPhotoWait(question?: string): Promise<void> {
  if (question !== undefined) {
    photoQuestion = question.trim()
    photoAskedAt = photoQuestion ? Date.now() : 0
    savePendingQuestion()
  }
  if (photoTimer) {
    await extendPhotoWait()
    return
  }
  if (mode !== 'photo') await setMode('photo')
  if (!photoConfigured()) {
    ui.setPhotoWaiting(false, '중계 꺼짐')
    ui.setPhotoNote('사진 중계를 쓸 수 없어요. 설정에서 중계 서버 주소와 사진 토큰을 확인해 주세요.', 'error')
    ui.setAskNote('사진으로 답하려면 중계 서버 주소와 사진 토큰이 필요해요. 지금은 📷 사진 탭에서 앨범 사진을 골라 주세요.', 'error')
    await paintPage('page', {
      [STATUS_ID]: lensStatus(['사진 중계 꺼짐']),
      [BODY_ID]: '사진 중계가 꺼져 있어요.\n폰의 📷 사진 탭에서\n앨범 사진을 골라 주세요.',
    })
    return
  }
  // 1.2.4: the room may already hold the photo — an earlier WebView armed it and
  // Android stopped this app before it landed. That photo is taken and answered
  // now, rather than opening a second room nobody stands behind the camera for.
  if (await checkPendingRelayPhoto({ force: true })) return
  stopVoice()
  clearPopup()
  const token = photoTokenOf(settings)
  const armed = await armPhotoWait(settings.relayUrl, token, PHOTO_ARM_SECONDS)
  if (!armed.ok) {
    ui.setPhotoNote(armed.message ?? '사진 대기를 켜지 못했어요.', 'error')
    await paintPage('page', {
      [STATUS_ID]: lensStatus(['사진 중계 실패']),
      [BODY_ID]: '중계 서버에 연결하지 못했어요.\n인터넷을 확인해 주세요.',
    })
    return
  }
  photoDeadline = Date.now() + PHOTO_ARM_SECONDS * 1000
  photoPolling = false
  // 1.4.1: the room is open, so MacroDroid may open the camera app now. One
  // signal per entry — extending the wait below sends nothing.
  sendCameraSignal()
  ui.setPhotoWaiting(true, '사진 대기 중…')
  await paintPhotoWait()
  startPhotoCountdown()
  if (photoTimer) clearInterval(photoTimer)
  // 1.4.5: a tick that arrives seconds late is the WebView waking up after the
  // Camera app froze it — a return Android does not announce with `focus`. It is
  // treated as one, so the look goes out at once instead of aging out a request
  // the freeze left hanging.
  photoTimer = setInterval(() => {
    const now = Date.now()
    const late = isPhotoReturnTick(photoLastTickAt ? now - photoLastTickAt : 0)
    photoLastTickAt = now
    void pollPhotoOnce(late ? { force: true } : {})
  }, PHOTO_POLL_MS)
  photoLastTickAt = Date.now()
  void pollPhotoOnce()
}

/**
 * A tap while the room is open: it asks once whether the photo is already there,
 * and only buys another two minutes when it is not (1.4.5).
 *
 * The Camera app freezes this WebView while the wearer takes the picture, so a
 * tap on the way back is often the first code that runs after the photo landed
 * in the room. Until 1.4.4 that tap went straight to `armPhotoWait`: it put two
 * more minutes on a wait whose photo was already waiting, and the lens stayed on
 * “(대기 중)” until the wearer gave up and restarted the Even app.
 */
async function extendPhotoWait(): Promise<void> {
  // The lens says the tap was heard: the look below can take a moment when a
  // request the camera interrupted is still hanging.
  await paintPhotoWait('사진 확인 중…')
  if (await pollPhotoOnce({ force: true })) return
  // A forced look that had to wait out a hanging request comes back as a retry a
  // second from now, and that retry explains whatever photo it finds.
  const armed = await armPhotoWait(settings.relayUrl, photoTokenOf(settings), PHOTO_ARM_SECONDS)
  if (!armed.ok) {
    await stopPhotoWait('사진 대기를 이어 가지 못했어요. 인터넷을 확인해 주세요.')
    return
  }
  photoDeadline = Date.now() + PHOTO_ARM_SECONDS * 1000
  await paintPhotoWait('2분 더 기다립니다')
  startPhotoCountdown()
}

/**
 * The phone's 📷 방금 찍은 사진 확인 (1.4.5): the same look a tap makes, for the
 * wearer who came back to the phone instead of to the glasses. The Even app keeps
 * the WebView frozen while the Camera app is in front, so this is the one button
 * that can pull the photo in without the app being closed and opened again.
 */
async function checkPhotoFromPhone(): Promise<void> {
  if (!photoTimer) {
    // No wait is open: the room may still hold a photo taken before this app was
    // stopped — the same look startup makes.
    if (await checkPendingRelayPhoto({ force: true })) return
    ui.setPhotoNote('방에 아직 사진이 없어요. 안경 다리를 한 번 톡 하면 2분 더 기다려요.', 'ok')
    return
  }
  ui.setPhotoNote('방금 찍은 사진을 확인하는 중…')
  if (await pollPhotoOnce({ force: true })) return
  // An answer or a look of its own was already running: its own note stands.
  if (busy || phase !== 'idle') return
  ui.setPhotoNote('아직 사진이 오지 않았어요. 잠시 뒤 다시 눌러 보거나 안경 다리를 톡 하세요.', 'ok')
}

/** Closes the room (and says why, when there is something to say). */
async function stopPhotoWait(note?: string, opts: { restore?: boolean } = {}): Promise<void> {
  const wasOpen = photoTimer !== null
  if (photoTimer) clearInterval(photoTimer)
  photoTimer = null
  photoLastTickAt = 0
  stopPhotoCountdown()
  photoDeadline = 0
  photoPolling = false
  if (photoReturnLater) clearTimeout(photoReturnLater)
  photoReturnLater = null
  ui.setPhotoWaiting(false)
  if (wasOpen) void disarmPhotoWait(settings.relayUrl, photoTokenOf(settings))
  if (note) {
    ui.setPhotoNote(note, 'ok')
    ui.setAskNote(note)
  }
  // 1.4.7: a photo that is about to be explained paints its own screen next,
  // so the idle screen is not drawn over Bluetooth first just to be replaced.
  if (opts.restore !== false && idleNow() && phase === 'idle') await restoreIdleLens()
}

/**
 * One look at the room: is a photo waiting, and is the window still open?
 *
 * `force` is the return trip (1.4.2). Android keeps the document “visible” while
 * the Camera app is in front, so the poll that was out when the camera opened
 * may still be hanging when the photo is taken. Without it that dead request
 * held the lock for six seconds — the wearer came back with the photo and the
 * lens kept saying “(대기 중)”. A return poll goes out after one second instead,
 * and only if that second has not passed yet does it wait for it.
 *
 * 1.4.5: it answers whether this look took a photo out and is having it
 * explained. The wearer's tap asks that question ("방금 찍은 것 확인") and must
 * know the difference between “it was already there” and “still nothing”,
 * because only the first one skips the two-minute extension.
 */
async function pollPhotoOnce(opts: { force?: boolean } = {}): Promise<boolean> {
  if (!photoTimer || busy || phase !== 'idle') return false
  const now = Date.now()
  const staleMs = opts.force ? PHOTO_RETURN_BYPASS_MS : PHOTO_POLL_STALE_MS
  if (photoPolling && now - photoPollStartedAt < staleMs) {
    if (opts.force && !photoReturnLater) {
      photoReturnLater = setTimeout(() => {
        photoReturnLater = null
        void pollPhotoOnce({ force: true })
      }, Math.max(0, staleMs - (now - photoPollStartedAt)))
    }
    return false
  }
  const mine = ++photoPollSeq
  photoPolling = true
  photoPollStartedAt = now
  try {
    const token = photoTokenOf(settings)
    const status = await pollPhotoRoom(settings.relayUrl, token)
    if (!status.ok) {
      // One lost poll is not the end: a phone can blink offline for a moment.
      if (Date.now() >= photoDeadline) await stopPhotoWait('사진 대기 시간이 끝났어요. 다시 물어봐 주세요.')
      return false
    }
    if (status.hasPhoto) {
      const photo = await fetchRelayPhoto(settings.relayUrl, token)
      if (!photo.ok) {
        // The upload may still be finishing: the window stays open.
        return false
      }
      await stopPhotoWait(undefined, { restore: false })
      let dataUrl = photo.dataUrl ?? ''
      if (!dataUrl && photo.blob) {
        try {
          dataUrl = await photoToDataUrl(photo.blob)
        } catch {
          dataUrl = ''
        }
      }
      if (!dataUrl) {
        ui.setPhotoNote('사진이 왔지만 열지 못했어요. 다시 찍어 주세요.', 'error')
        if (idleNow()) await restoreIdleLens()
        return false
      }
      await explainPhotoWith(dataUrl)
      return true
    }
    if (!status.armed && Date.now() >= photoDeadline) {
      // The question was answered with "no photo": the next one starts clean
      // instead of silently explaining a later picture for an old question.
      forgetPendingQuestion()
      await stopPhotoWait('시간 안에 사진이 오지 않았어요. 다시 물어보면 2분 더 기다려요.')
      return false
    }
    await paintPhotoWait()
    return false
  } finally {
    // A hung poll that ends after a newer one started must not free its lock.
    if (photoPollSeq === mine) photoPolling = false
  }
}

/** Reads one photo for the question that came with it, and answers it. */
async function explainPhotoWith(dataUrl: string): Promise<void> {
  const question = photoQuestion
  busy = true
  setPhase('thinking')
  ui.setStatus('busy', '사진을 보고 있어요…')
  ui.setPhotoNote('사진을 해설하는 중…')
  ui.showPhotoPreview(dataUrl)
  // 1.4.7: the request goes out before the lens paint over Bluetooth finishes.
  // The photo is already in it; waiting for the paint first only added that
  // round trip to the time the answer took.
  const request = explainPhoto(dataUrl, question, settings, fetch, herePlaceLabel()).then(
    (a) => ({ ok: true as const, a }),
    (e: unknown) => ({ ok: false as const, e }),
  )
  await paintPage('page', {
    [STATUS_ID]: lensStatus(['사진 해설 중']),
    [BODY_ID]: '사진을 보고 있어요…',
  })
  try {
    const outcome = await request
    if (!outcome.ok) throw outcome.e
    const a = outcome.a
    const result: AskResult = {
      headline: a.headline,
      lines: a.lines,
      detail: a.detail,
      provider: a.provider,
      model: a.model,
    }
    if (question) {
      conversation.addUser(question)
      ui.setHeard(question)
    }
    // The question is answered; the next photo starts from a clean slate.
    forgetPendingQuestion()
    ui.setPhotoNote(`사진을 해설했어요 · ${a.provider === 'gemini' ? 'Gemini' : 'Groq'}`, 'ok')
    await presentResult(result)
  } catch (e) {
    await fail(e instanceof Error ? e.message : '사진을 해설하지 못했어요.')
    ui.setPhotoNote(e instanceof Error ? e.message : '사진을 해설하지 못했어요.', 'error')
  } finally {
    busy = false
  }
}

/** A photo picked from the phone's own album. */
async function explainAlbumPhoto(file: File): Promise<void> {
  if (mode !== 'photo') await setMode('photo')
  ui.setPhotoNote('사진을 준비하는 중…')
  try {
    const dataUrl = await photoToDataUrl(file)
    await explainPhotoWith(dataUrl)
  } catch (e) {
    ui.setPhotoNote(e instanceof Error ? e.message : '사진을 열지 못했어요.', 'error')
  }
}

/**
 * A spoken question that only the camera can answer: "이거 뭐야", "이 메뉴판 봐줘",
 * "번역해줘". The question is kept for the photo instead of being sent to a model
 * that cannot see anything.
 */
async function askWithPhoto(question: string): Promise<void> {
  busy = false
  if (!hasAnswerKey(settings)) {
    requireAnswerKey()
    return
  }
  if (!photoConfigured()) {
    await setMode('photo')
    ui.setPhotoNote('사진 중계를 쓸 수 없어요. MacroDroid 없이도 앨범 사진으로 해설할 수 있어요.', 'error')
    ui.setAskNote('사진으로 답하려면 설정의 중계 서버 주소와 사진 토큰이 필요해요. 폰의 📷 사진 탭에서 앨범 사진을 골라도 돼요.', 'error')
    await paintPage('page', {
      [STATUS_ID]: lensStatus(['사진 중계 꺼짐']),
      [BODY_ID]: '안경 카메라로 찍으려면\n사진 중계가 필요해요.\n\n폰에서 앨범 사진을\n골라도 해설해 드려요.',
    })
    return
  }
  await startPhotoWait(question)
}

// ── 🎵 소리 ─────────────────────────────────────────────────────────────────
/** Six seconds of the room, then what it was. */
async function startSoundCapture(question = ''): Promise<void> {
  if (busy || listening()) return
  stopVoice()
  stopPhotoWait()
  clearPopup()
  if (!settings.groqKey && !settings.geminiKey) {
    ui.setSoundNote('키가 필요해요', 'error')
    ui.setAskNote(NO_SOUND_KEY, 'error')
    ui.openSettings()
    return
  }
  if (mode !== 'sound') await setMode('sound')
  soundQuestion = question.trim()
  soundRecorder = new Recorder({ autoStop: false, maxMs: SOUND_SECONDS * 1000 })
  soundDeadline = Date.now() + SOUND_SECONDS * 1000
  ui.setSoundState('listening', SOUND_SECONDS)
  ui.setSoundNote('듣는 중…')
  ui.setMicLevel(0)
  setPhase('listening')
  ui.setStatus('busy', '주변 소리를 듣고 있어요')
  await paintPage('page', {
    [STATUS_ID]: lensStatus(['듣는 중', `${SOUND_SECONDS}초`]),
    [BODY_ID]: '주변 소리를 듣고 있어요…\n노래나 말소리를 6초 듣습니다.',
  })
  if (soundTimer) clearInterval(soundTimer)
  soundTimer = setInterval(() => {
    const left = Math.max(0, Math.ceil((soundDeadline - Date.now()) / 1000))
    ui.setSoundState('listening', left)
    if (left <= 0) void finishSoundCapture()
  }, 500)
  const r = await glasses.startMic(settings.micSource)
  if (!listening()) {
    await glasses.stopMic()
    return
  }
  if (!r.ok) {
    soundRecorder = null
    if (soundTimer) clearInterval(soundTimer)
    soundTimer = null
    ui.setSoundState('idle')
    await fail(r.error ?? '마이크를 열지 못했어요.')
  }
}

/** Ends the listen and asks what it was. */
async function finishSoundCapture(): Promise<void> {
  const rec = soundRecorder
  if (!rec || phase !== 'listening') return
  soundRecorder = null
  if (soundTimer) clearInterval(soundTimer)
  soundTimer = null
  busy = true
  ui.setMicLevel(0)
  setPhase('thinking')
  ui.setSoundState('thinking')
  ui.setStatus('busy', '무엇인지 알아보는 중…')
  await glasses.stopMic()
  const pcm = rec.finish()
  if (pcmSeconds(pcm) < SOUND_MIN_SECONDS) {
    busy = false
    ui.setSoundState('idle')
    ui.setSoundNote('너무 짧았어요', 'error')
    ui.setAskNote(`소리를 ${SOUND_MIN_SECONDS}초 넘게 들어야 알 수 있어요. 다시 들어 볼게요.`, 'error')
    setPhase('idle')
    await restoreIdleLens()
    return
  }
  await paintPage('page', {
    [STATUS_ID]: lensStatus(['소리 알아보는 중']),
    [BODY_ID]: '무엇인지 알아보고 있어요…',
  })
  try {
    const a = await recognizeSound(toWav(pcm), settings, soundQuestion, fetch, herePlaceLabel())
    const result: AskResult = {
      headline: a.headline,
      lines: a.lines,
      detail: a.detail,
      provider: a.provider,
      model: a.model,
    }
    if (soundQuestion) {
      conversation.addUser(soundQuestion)
      ui.setHeard(soundQuestion)
    }
    soundQuestion = ''
    ui.setSoundState('idle')
    ui.setSoundNote(`알아냈어요 · ${a.provider === 'gemini' ? 'Gemini 오디오' : 'Groq Whisper'}`, 'ok')
    ui.setSoundResult([a.headline, ...a.lines].filter(Boolean).join('\n'))
    await presentResult(result)
  } catch (e) {
    ui.setSoundState('idle')
    ui.setSoundNote('알아내지 못했어요', 'error')
    await fail(e instanceof Error ? e.message : '소리를 알아듣지 못했어요.')
  } finally {
    busy = false
  }
}

// ── 📰 뉴스 ─────────────────────────────────────────────────────────────────
/** The list on the lens, from what this tab already holds. */
async function paintNewsLens(): Promise<void> {
  // 1.3.1: a tab the swipe is pointing at owns the lens — a load that lands while
  // the wearer is walking the bar must not paint its list over that choice.
  const cat = settings.newsCat
  const bar = newsCatBar(cat)
  const label = catInfo(cat).label
  // A load on its way: the bar has already moved to the category the wearer
  // tapped, and the lens says so before the headlines land (1.2.2).
  if (newsBusy) {
    await paintPage(
      'page',
      {
        [STATUS_ID]: lensStatus([label, '불러오는 중']),
        [BODY_ID]: padForSwipe(`${bar}\n\n${label} 불러오는 중…`, lensGeo.maxLines),
      },
      { swipeTabs: true },
    )
    return
  }
  if (!newsDigest || !newsDigest.items.length) {
    await paintPage(
      'page',
      {
        [STATUS_ID]: lensStatus([newsDigest ? '뉴스 비어 있음' : '뉴스 고르면 떠요']),
        [BODY_ID]: padForSwipe(`${bar}\n\n${newsDigest?.message ?? idleBody('news')}`, lensGeo.maxLines),
      },
      { swipeTabs: true },
    )
    return
  }
  const lens = newsListLens(newsDigest, lensGeo, new Date(), newsTapHint())
  answerLensText = lens.body
  await paintPage('page', { [STATUS_ID]: lens.status, [BODY_ID]: lens.body })
}

/** Loads one category from the relay and shows it on the phone and the lens. */
async function loadNews(
  cat: NewsCat,
  opts: { speak?: boolean; nocache?: boolean; question?: string } = {},
): Promise<void> {
  // A newer request (another tap on the temple) replaces this one: the older
  // answer is dropped instead of painting over the category now on the lens.
  const mine = ++newsSeq
  newsBusy = true
  settings = { ...settings, newsCat: cat }
  persist(settings)
  ui.setNewsCat(cat)
  ui.setNewsNote('불러오는 중…')
  ui.showNewsList([], { busy: true })
  // The bracket moves at once, so every tap looks like it landed.
  if (idleNow()) await paintNewsLens()
  try {
    const digest = await fetchNews(settings.relayUrl, cat, { limit: 5, nocache: opts.nocache })
    if (mine !== newsSeq) return
    newsBusy = false
    newsDigest = digest
    if (!digest.ok || !digest.items.length) {
      ui.setNewsNote(digest.message ?? '뉴스를 받지 못했어요.', 'error')
      ui.showNewsList([])
      await paintNewsLens()
      ui.setAskNote(digest.message ?? '뉴스를 받지 못했어요. 잠시 뒤 다시 볼게요.', 'error')
      return
    }
    newsIndex = 0
    ui.setNewsNote(`${digest.label} · ${digest.items.length}개${digest.stale ? ' (지난 목록)' : ''}`, 'ok')
    ui.showNewsList(digest.items)
    if (opts.question) conversation.addUser(opts.question)
    if (opts.speak) await presentNews()
    else if (idleNow()) await paintNewsLens()
  } finally {
    if (mine === newsSeq) newsBusy = false
  }
}

/**
 * 1.2.2: one tap inside 📰 뉴스 moves to the next category and loads it, so the
 * wearer changes 주요 · 경제 · IT · 사회 with the glasses on and the phone in a
 * pocket. An answer being read (the briefing that was read aloud) gives the
 * lens up first: the wearer just asked for another category.
 */
async function nextNewsCategory(): Promise<void> {
  const next = nextNewsCat(settings.newsCat)
  settings = { ...settings, newsCat: next }
  persist(settings)
  ui.setNewsCat(next)
  ui.setAskNote(`${catInfo(next).label}로 넘어갔어요. 다시 톡하면 다음 분류, 읽어 드리려면 폰의 🔊.`)
  if (phase === 'answer') await putAnswerAway(false)
  await loadNews(next)
}

/** Puts the headlines on the lens with no answer attached (👓 안경에 띄우기). */
async function showNewsOnLens(): Promise<void> {
  if (!newsDigest || !newsDigest.items.length) {
    await loadNews(settings.newsCat)
    return
  }
  await paintNewsLens()
  ui.setAskNote('안경에 헤드라인을 띄웠어요. 한 번 톡이면 이어폰으로 읽어 드려요.')
}

/** The briefing (or one article) as an answer, read aloud. */
async function presentNews(index?: number): Promise<void> {
  const digest = newsDigest
  if (!digest || !digest.items.length) {
    await loadNews(settings.newsCat, { speak: true })
    return
  }
  if (index !== undefined) {
    newsIndex = Math.max(0, Math.min(digest.items.length - 1, index))
    const item = digest.items[newsIndex]
    const result: AskResult = {
      headline: item.title,
      lines: itemLines(item).length ? itemLines(item) : [`${digest.label} ${newsIndex + 1}번째 소식`],
      detail: newsSpeech(digest, newsIndex),
      provider: 'news',
      model: 'relay',
    }
    await presentResult(result, { lens: newsArticleLens(digest, newsIndex, lensGeo, new Date(), newsTapHint()) })
    return
  }
  const brief = newsBrief(digest)
  const result: AskResult = { ...brief, provider: 'news', model: 'relay' }
  await presentResult(result, { lens: newsListLens(digest, lensGeo, new Date(), newsTapHint()) })
}


// ── Voice out ───────────────────────────────────────────────────────────────
function watchVoice(): void {
  if (voiceTimer) return
  voiceTimer = setInterval(() => {
    const speaking = isSpeaking()
    ui.setTtsBusy(speaking)
    if (!speaking && voiceTimer) {
      clearInterval(voiceTimer)
      voiceTimer = null
    }
  }, 400)
}

/** True while Gemini Live's own voice is still coming out of the earphones. */
function liveSpeaking(): boolean {
  return Date.now() < liveAudioEndsAt
}

/** The busy/정지 state of the live voice, which arrives in chunks rather than lines. */
function watchLiveVoice(): void {
  if (liveVoiceTimer) return
  liveVoiceTimer = setInterval(() => {
    const speaking = liveSpeaking()
    ui.setTtsBusy(speaking)
    if (!speaking && liveVoiceTimer) {
      clearInterval(liveVoiceTimer)
      liveVoiceTimer = null
    }
  }, 400)
}

function speakAnswer(answer: AskResult): void {
  if (speechAvailable()) {
    if (!speak(narrationFor(answer), settings.ttsRate)) {
      ui.showTtsTest({ ok: false, message: '소리를 재생하지 못했어요. 휴대폰 음량을 확인해 주세요.' })
      return
    }
    ui.setTtsBusy(true)
    watchVoice()
    return
  }
  // This WebView has no speech engine (Even app). MacroDroid can still speak
  // with the phone's own voice, so the answer goes out through the webhook.
  void speakThroughWebhook(narrationFor(answer))
}

// ── MacroDroid reading ──────────────────────────────────────────────────────
// The webhook hands the line to MacroDroid, which speaks with the phone's own
// voice. Nothing comes back from it, so “reading” is estimated from the length
// of the line (the rule the local engine's watchdog uses) and ended early by
// 정지 or a double tap, which post __STOP__ to the same address.
/** True while MacroDroid is (probably) still reading the line we handed over. */
let webhookSpeaking = false
let webhookTimer: ReturnType<typeof setTimeout> | null = null
/** A POST still on its way: MacroDroid may start reading any moment (1.4.4). */
let webhookInFlight = 0
/** No line needs credit for longer than this, however slowly it is read. */
const WEBHOOK_READ_MAX_MS = 90_000
/** Bumped by every stop, so a line still in flight can be cancelled on arrival. */
let voiceEpoch = 0

function clearWebhookTimer(): void {
  if (webhookTimer) clearTimeout(webhookTimer)
  webhookTimer = null
}

function markWebhookSpeaking(text: string): void {
  clearWebhookTimer()
  webhookSpeaking = true
  const ms =
    Math.min(WEBHOOK_READ_MAX_MS, Math.max(4000, text.length * 220)) / settings.ttsRate + 2000
  webhookTimer = setTimeout(() => {
    webhookTimer = null
    webhookSpeaking = false
    ui.setTtsBusy(false)
  }, ms)
  ui.setTtsBusy(true)
}

async function speakThroughWebhook(text: string, maxChars = SPEECH_MAX_CHARS): Promise<void> {
  const hook = normalizeWebhookUrl(settings.ttsWebhookUrl)
  if (!hook) return
  const epoch = voiceEpoch
  // 1.4.4: the loop must not open the mic while this POST may still turn into
  // MacroDroid's voice (the answer would be talked over, then cut by __STOP__).
  webhookInFlight += 1
  // 1.4.1: the webhook module cleans the line for speech (no markdown, links,
  // emoji, and no more than a couple of sentences), and hands back exactly what
  // it sent so the reading estimate below matches the spoken line.
  const result = await sendSpeechWebhook(hook, text, undefined, { maxChars }).finally(() => {
    webhookInFlight = Math.max(0, webhookInFlight - 1)
  })
  if (!result.ok) {
    ui.showTtsTest({ ok: false, message: result.message ?? 'MacroDroid 웹훅을 부르지 못했어요.' })
    return
  }
  // 정지 (or a double tap) came while the request was in flight: the line must
  // not start playing after the wearer already stopped it.
  if (epoch !== voiceEpoch) {
    void sendStopWebhook(hook)
    return
  }
  markWebhookSpeaking(result.spoken ?? text)
}

/**
 * Stops the voice: this screen's engine, and MacroDroid when it is the one
 * reading (only the phone can stop its own speech, so it gets __STOP__).
 * `keepWebhook` is for leaving the screen, where that speech should carry on in
 * the wearer's ear with the phone in a pocket.
 */
function stopVoice(keepWebhook = false): void {
  if (keepWebhook && (webhookSpeaking || liveSpeaking())) return
  stopSpeaking()
  if (voiceTimer) {
    clearInterval(voiceTimer)
    voiceTimer = null
  }
  const wasWebhook = webhookSpeaking
  webhookSpeaking = false
  voiceEpoch += 1
  clearWebhookTimer()
  // Gemini Live: cut the queued voice and drop the session (double tap, or
  // another question). Nothing is left to stream once the answer is cut.
  liveAudioEndsAt = 0
  if (liveVoiceTimer) {
    clearInterval(liveVoiceTimer)
    liveVoiceTimer = null
  }
  livePlayer?.close()
  livePlayer = null
  if (live) {
    live.cancel()
    live = null
  }
  ui.setTtsBusy(false)
  if (wasWebhook && !speechAvailable()) {
    const hook = normalizeWebhookUrl(settings.ttsWebhookUrl)
    if (hook) void sendStopWebhook(hook)
  }
}

function replay(): void {
  if (!lastAnswer) return
  stopVoice()
  speakAnswer(lastAnswer)
}

// ── 🎵 말로 하는 음악 제어 (1.4.1) ──────────────────────────────────────────
/** How long the confirmation stays on the lens before its own screen returns. */
const MEDIA_LENS_MS = 6000

/**
 * “음악 틀어줘” is not a question: it is one POST to the wearer's own trigger, so
 * the phone plays, pauses or skips without a model, a key or a wait. The lens and
 * the phone say which signal went out; with no trigger saved the wearer is told
 * where to put one instead of getting a silent nothing.
 */
async function runMediaCommand(action: MediaAction): Promise<void> {
  const label = MEDIA_LABELS[action]
  const hook = normalizeWebhookUrl(settings.ttsWebhookUrl)
  // The ear belongs to what was just asked for: a line MacroDroid is reading is
  // cut (__STOP__) before the player hears anything.
  stopVoice()
  busy = false
  setPhase('idle')
  autoClear.cancel()
  clearPopup()
  if (!hook) {
    ui.setStatus('idle', '음악 제어 꺼짐')
    ui.setAskNote(MEDIA_NEEDS_WEBHOOK, 'error')
    await paintPage(
      'page',
      {
        [STATUS_ID]: lensStatus(['음악 제어 꺼짐']),
        [BODY_ID]: '설정 → MacroDroid 이어폰 읽기 웹훅 주소를\n넣고 저장하면\n말로 음악을 제어할 수 있어요.',
      },
      { swipeTabs: true },
    )
    popupTimer = setTimeout(() => {
      popupTimer = null
      void restoreIdleLens()
    }, MEDIA_LENS_MS)
    return
  }
  const result = await postWebhook(hook, MEDIA_BODIES[action])
  if (!result.ok) {
    ui.setStatus('error', '음악 제어 실패')
    ui.setAskNote(result.message ?? 'MacroDroid 웹훅을 부르지 못했어요.', 'error')
    await restoreIdleLens()
    return
  }
  ui.setStatus('ok', label)
  ui.setAskNote(
    `${label} — MacroDroid로 신호를 보냈어요. “다음 곡” · “이전 곡” · “음악 멈춰”도 그대로 말하면 돼요.`,
  )
  await paintPage(
    'page',
    { [STATUS_ID]: lensStatus([label]), [BODY_ID]: MEDIA_LENS_BODY[action] },
    { swipeTabs: true },
  )
  popupTimer = setTimeout(() => {
    popupTimer = null
    void restoreIdleLens()
  }, MEDIA_LENS_MS)
}

/**
 * 📷 The photo room is open: one `__CAMERA__`, so the wearer's macro can open the
 * camera app itself. Sent once per entry — a tap that only extends the wait sends
 * nothing — and not at all without a trigger, where the album path works as before.
 */
function sendCameraSignal(): void {
  const hook = normalizeWebhookUrl(settings.ttsWebhookUrl)
  if (!hook) return
  void postWebhook(hook, CAMERA_BODY)
}

// ── Errors and keys ─────────────────────────────────────────────────────────
async function fail(message: string): Promise<void> {
  busy = false
  recorder = null
  if (webSpeech) {
    webSpeech.cancel()
    webSpeech = null
  }
  if (live) {
    live.cancel()
    live = null
  }
  livePlayer?.close()
  livePlayer = null
  liveAudioEndsAt = 0
  await glasses.stopMic()
  ui.setMicLevel(0)
  setPhase('error')
  ui.setStatus('error', message)
  ui.setAskNote(message, 'error')
  await paintPage('page', {
    [STATUS_ID]: lensStatus(['문제가 생겼어요']),
    // 1.3.0: the lens carries the one-line reason (한도 초과 · 네트워크 …), so a
    // wearer mid-sentence knows whether to wait; the phone has the full sentence.
    [BODY_ID]: `${lensErrorNote(message)}\n\n폰 화면에 자세히 적었어요.`,
  })
}

function requireAnswerKey(): void {
  const msg = '먼저 설정에서 Groq 키를 넣어 주세요. 무료이고 카드도 필요 없어요.'
  ui.setStatus('error', 'Groq 키가 필요해요')
  ui.setAskNote(msg, 'error')
  ui.openSettings()
  void paintPage('page', {
    [STATUS_ID]: lensStatus(['설정이 필요해요']),
    [BODY_ID]: '휴대폰에서 Groq 키를 넣어 주세요.',
  })
}

function readyStatus(): string {
  if (liveMode(settings)) return '준비됐어요 · Gemini Live (실시간 음성)'
  const route = speechRoute()
  return `준비됐어요 · ${sttLabel(route)} · ${engineLabel(settings)}`
}

/**
 * The speech route that can actually run here. The Even app's WebView reports a
 * phone recogniser and then blocks it (`not-allowed`), so inside the app that is
 * no route at all — only a saved Groq/Deepgram key can listen.
 */
function speechRoute(): ReturnType<typeof sttRoute> {
  const route = sttRoute(settings, webSpeechSupported())
  return route === 'browser' && glasses.isReal ? 'none' : route
}

function setPhase(p: ui.Phase): void {
  phase = p
  // No countdown runs while the lens is not showing an answer.
  if (p !== 'answer') autoClear.cancel()
  ui.setPhase(p)
}

/** Read through a call so TypeScript does not narrow `phase` across an await. */
function listening(): boolean {
  return phase === 'listening'
}

/** 연속 대화 (1.4.4) is on and the loop is running: the next listen opens by itself. */
function continuous(): boolean {
  return settings.handsFree && followUp.active
}

// ── 🔁 연속 대화 (1.4.4) ─────────────────────────────────────────────────────
// The decision of whether the mic may open again lives in followup.ts; here is
// the waiting and the actual reopening. Its three rules:
//   · the answer's own voice must stop first (the phone reader, MacroDroid's
//     estimate, Gemini's audio), then a short settle pause — otherwise the
//     microphone hears the answer it is about to answer;
//   · the wearer ends the loop themselves (two taps, 정지, leaving the screen) or
//     by not speaking twice in a row (followup.ts);
//   · the next question of theirs starts the loop again.
const followUp = new FollowUpState()
let followUpTimer: ReturnType<typeof setTimeout> | null = null
/** When the settle pause is over; 0 while nothing is armed. */
let followUpDueAt = 0
/** How long the mic waits after the answer's voice stops. */
let followUpSettleMs = FOLLOWUP_SETTLE_MS

/** The settle wait, shortened in tests (the 1.3 s is for the wearer's ears). */
export function setFollowUpSettleMs(ms: number): void {
  followUpSettleMs = Math.max(0, Math.round(ms))
}

function clearFollowUp(): void {
  if (followUpTimer) clearTimeout(followUpTimer)
  followUpTimer = null
  followUpDueAt = 0
}

/**
 * Ends the loop for now: no microphone opens behind the wearer. The setting stays
 * on, so the next question they ask starts it again. Returns whether a loop was
 * running (what the phone says depends on it).
 */
function stopFollowUp(): boolean {
  const was = followUp.active || followUpTimer !== null
  clearFollowUp()
  followUp.stop()
  return was
}

/**
 * Arms the next listen after an answer (`answer`) or after a listen that heard
 * nothing (`silent`). Called from the places an answer or an empty recording
 * lands; `settings.handsFree` off means nothing happens at all.
 */
function armFollowUp(from: 'answer' | 'silent'): void {
  clearFollowUp()
  if (!settings.handsFree) return
  const choice = from === 'answer' ? followUp.answered() : followUp.heardNothing()
  if (!choice.reopen) {
    if (choice.note) ui.setAskNote(choice.note, 'error')
    return
  }
  openFollowUpWhenQuiet()
}

/**
 * Waits for the answer's voice to finish, then the settle pause, then opens the
 * microphone as if the wearer had tapped. Anything the wearer does meanwhile
 * (another question, a tab, a stop) cancels by changing the phase, so the loop
 * never starts talking over a screen they moved on to.
 */
function openFollowUpWhenQuiet(): void {
  followUpDueAt = 0
  const tick = () => {
    followUpTimer = null
    if (!settings.handsFree || !followUp.active) return
    // 비서 tab only: in 📷·📰·🎵·🌐 the tap means something else.
    if (mode !== 'assistant') return
    // An answer on the lens or the idle screen is what the loop follows; a
    // recording or a question already under way is the wearer's own move.
    if (phase !== 'answer' && phase !== 'idle') return
    // Still being read (or about to be): wait for the ear to be free.
    if (busy || voiceSpeaking() || webhookInFlight > 0) {
      followUpTimer = setTimeout(tick, FOLLOWUP_POLL_MS)
      return
    }
    if (!followUpDueAt) followUpDueAt = Date.now() + followUpSettleMs
    const left = followUpDueAt - Date.now()
    if (left > 0) {
      followUpTimer = setTimeout(tick, Math.min(left, FOLLOWUP_POLL_MS))
      return
    }
    followUpDueAt = 0
    void startListening()
  }
  followUpTimer = setTimeout(tick, FOLLOWUP_POLL_MS)
}

// ── Listening ───────────────────────────────────────────────────────────────
async function startListening(): Promise<void> {
  if (busy || phase === 'thinking' || listening()) return
  stopVoice()
  // A tap ends a notification's turn on the lens before the microphone opens;
  // a notification still waiting in line stays for after this answer.
  clearPopup()
  // Without an answer key a recording would only end in an error, so say what
  // is missing before the wearer talks into the microphone.
  if (!hasAnswerKey(settings)) {
    requireAnswerKey()
    return
  }

  // Gemini Live (1.1.4): the microphone goes straight to the model, so no
  // speech-to-text key or route is needed — only the Gemini key.
  if (liveMode(settings)) {
    if (!settings.geminiKey.trim()) {
      requireLiveKey()
      return
    }
    // After a quota or socket failure the live route stands down for a while,
    // but only when the ordinary route can still hear the wearer.
    if (!liveAvailable(settings, liveDownUntil) && speechRoute() !== 'none') {
      ui.setAskNote('Gemini Live가 잠시 쉬는 중이라 원래대로 알아듣고 답할게요.')
    } else {
      await startLiveListening()
      return
    }
  }

  const route = speechRoute()
  if (route === 'none') {
    if (!hasAnswerKey(settings)) requireAnswerKey()
    else {
      ui.setStatus('error', '말로 묻기 어려워요')
      ui.setAskNote(
        glasses.isReal
          ? 'Even 앱 화면에서는 폰 음성인식이 막혀 있어요. 설정에서 무료 Groq 키를 넣으면 말로 물을 수 있어요. 지금은 아래에 질문을 직접 적어 주세요.'
          : '지금은 음성을 알아들을 수 없어요. 설정에서 Groq 키를 넣거나, 아래에 질문을 직접 적어 주세요.',
        'error',
      )
      ui.openSettings()
    }
    return
  }
  ui.setHeard(null)
  ui.setMicLevel(0)
  ui.setAskNote(continuous() ? CONTINUOUS_HINT : HINT)
  setPhase('listening')
  ui.setStatus('busy', continuous() ? '듣고 있어요 · 연속 대화' : '듣고 있어요')
  await paintPage('page', {
    [STATUS_ID]: continuous()
      ? lensStatus([CONTINUOUS_LENS_STATUS, CONTINUOUS_LENS_HINT])
      : lensStatus(['듣는 중', '탭하면 바로 질문']),
    [BODY_ID]: continuous() ? CONTINUOUS_LENS_BODY : '말씀하세요…',
  })

  if (route === 'browser') {
    startBrowserListening()
    return
  }

  recorder = new Recorder({ autoStop: settings.autoStop, silenceMs: settings.silenceMs })
  micStartedAt = Date.now()
  lastPcmAt = micStartedAt
  const r = await glasses.startMic(settings.micSource)
  if (!listening()) {
    // The wearer tapped again while the mic was opening.
    await glasses.stopMic()
    return
  }
  if (!r.ok) {
    recorder = null
    if (webSpeechSupported()) {
      ui.setAskNote(`${r.error ?? '마이크를 열지 못했어요.'} 폰 음성인식으로 들을게요.`, 'error')
      startBrowserListening()
      return
    }
    await fail(r.error ?? '마이크를 열지 못했어요.')
    return
  }
}

function startBrowserListening(): void {
  recorder = null
  let settled = false
  let deadline: ReturnType<typeof setTimeout> | null = null
  const once = (fn: () => void) => {
    if (settled) return
    settled = true
    if (deadline) clearTimeout(deadline)
    webSpeech = null
    fn()
  }
  // The phone's recogniser can sit silent on a bad network; do not leave the
  // wearer waiting on a screen that will never answer.
  deadline = setTimeout(() => once(() => void fail('음성인식이 응답하지 않아요. 다시 말해 주거나 설정에서 Groq 키를 넣어 주세요.')), 20000)
  webSpeech = startWebSpeech({
    lang: 'ko-KR',
    onInterim: (text) => ui.setHeard(text),
    onFinal: (text) =>
      once(() => {
        ui.setHeard(text)
        void ask(text, true)
      }),
    onError: (message) => once(() => void fail(message)),
    onEnd: () => once(() => void fail(NO_SPEECH_MESSAGE)),
  })
  if (!webSpeech) {
    if (deadline) clearTimeout(deadline)
    void fail('폰 음성인식을 열지 못했어요. 설정에서 Groq 키를 넣어 주시면 바로 돼요.')
  }
}

// ── 🔴 Gemini Live: one tap, the model hears it (1.1.4) ──────────────────
/**
 * The wearer picked Gemini Live but no Gemini key is saved: say which key the
 * mode needs instead of the generic Groq line.
 */
function requireLiveKey(): void {
  const msg =
    '“Gemini Live (실시간 음성)”을 쓰려면 설정의 Gemini 키가 필요해요. 무료이고, 그 키 하나로 듣고 답해요.'
  ui.setStatus('error', 'Gemini 키가 필요해요')
  ui.setAskNote(msg, 'error')
  ui.openSettings()
  void paintPage('page', {
    [STATUS_ID]: lensStatus(['설정이 필요해요']),
    [BODY_ID]: '휴대폰에서 Gemini 키를 넣어 주세요.',
  })
}

/**
 * Opens one live turn: the socket, the player, then the microphone. From here
 * every PCM chunk goes to both the recorder (level bar, pause) and the model.
 */
async function startLiveListening(): Promise<void> {
  ui.setHeard(null)
  ui.setMicLevel(0)
  ui.setAskNote(continuous() ? CONTINUOUS_LIVE_HINT : LIVE_HINT)
  setPhase('listening')
  ui.setStatus('busy', continuous() ? '듣고 있어요 · Gemini Live · 연속 대화' : '듣고 있어요 · Gemini Live')
  await paintPage('page', {
    [STATUS_ID]: continuous()
      ? lensStatus([CONTINUOUS_LENS_STATUS, '실시간', CONTINUOUS_LENS_HINT])
      : lensStatus(['실시간 듣는 중', '톡: 말 끝내기']),
    [BODY_ID]: continuous() ? CONTINUOUS_LENS_BODY : LIVE_LENS_BODY,
  })

  // The question is not known yet, so the model gets where the wearer is
  // standing (a fresh fix only) and can answer "근처 맛집" from it.
  const here = hereFix && locationIsFresh(hereFix) ? hereFix : null
  const player = createLivePlayer()
  livePlayer = player
  liveAudioEndsAt = 0
  const session = new LiveSession({
    apiKey: settings.geminiKey,
    voice: settings.liveVoice,
    silenceMs: settings.silenceMs,
    location: here,
    search: settings.web !== false,
    turns: conversation.recent(MAX_CONTEXT_TURNS),
    onAudio: (pcm) => {
      player?.enqueue(pcm)
      liveAudioEndsAt = Math.max(Date.now(), liveAudioEndsAt) + pcmMs(pcm)
    },
    onHeard: (text, final) => {
      if (!final && text) ui.setHeard(text)
    },
  })
  live = session
  try {
    await session.open()
  } catch (e) {
    live = null
    livePlayer?.close()
    livePlayer = null
    await liveFallback(null, e)
    return
  }
  if (!listening()) {
    session.cancel()
    live = null
    livePlayer?.close()
    livePlayer = null
    return
  }

  recorder = new Recorder({ autoStop: settings.autoStop, silenceMs: settings.silenceMs })
  micStartedAt = Date.now()
  lastPcmAt = micStartedAt
  const r = await glasses.startMic(settings.micSource)
  if (!listening()) {
    // The wearer tapped again while the mic was opening.
    session.cancel()
    live = null
    livePlayer?.close()
    livePlayer = null
    await glasses.stopMic()
    return
  }
  if (!r.ok) {
    recorder = null
    await liveFallback(null, r.error ?? '마이크를 열지 못했어요.')
    await glasses.stopMic()
  }
}

/**
 * Ends the question and shows the answer: the model's own voice is played as it
 * arrives, and its transcript becomes the lens, the phone card and the saved
 * conversation. A turn that fails after the wearer already spoke is answered on
 * the ordinary Groq/Gemini route instead of being thrown away.
 */
async function finishLiveListening(): Promise<void> {
  if (phase !== 'listening' || !live) return
  const session = live
  recorder = null
  busy = true
  ui.setMicLevel(0)
  setPhase('thinking')
  ui.setStatus('busy', '듣고 답하는 중…')
  await glasses.stopMic()
  await paintPage('page', {
    [STATUS_ID]: lensStatus(['답하는 중…', 'Gemini Live']),
    [BODY_ID]: '듣고 바로 답하고 있어요…',
  })

  try {
    const turn = await session.endTurn()
    session.close()
    live = null
    if (!turn.heard && !turn.said) {
      busy = false
      await noSpeech()
      return
    }
    const answer = session.answer()
    const result: AskResult = {
      ...answer,
      provider: 'gemini',
      model: LIVE_MODEL,
      searched: settings.web !== false,
    }
    lastAnswer = result
    const meta = answerMeta(result)
    if (turn.heard) {
      conversation.addUser(turn.heard)
      ui.setHeard(turn.heard)
    }
    conversation.addAssistant(narrationFor(result), Date.now(), meta)
    saveHistory()
    saveLastAnswer()
    ui.renderLog(conversation.all())
    answerLensText = buildFullLensText(buildAnswerDoc(result), lensGeo)
    ui.showAnswer(result, meta, hereFix)
    ui.setAskNote(answerHint(settings.handsFree && followUp.active))
    ui.setStatus('ok', meta)
    setPhase('answer')
    await showAnswerLens()
    // The model's voice is already in the earphones; only an answer that came
    // back silent falls back to the phone's reader or MacroDroid.
    if (!settings.ttsOn) ui.setTtsBusy(false)
    else if (turn.audioMs > 0 && livePlayer) {
      ui.setTtsBusy(true)
      watchLiveVoice()
    } else speakAnswer(result)
    // 1.4.4: 연속 대화 — a live turn is a new socket, opened once this answer's
    // voice is done (the same wait the ordinary route uses). The loop itself was
    // begun by the tap that opened this listen (`startListening`).
    armFollowUp('answer')
  } catch (e) {
    const heard = session.partial.heard
    live = null
    await liveFallback(heard || null, e)
  } finally {
    busy = false
  }
}

/**
 * The live route stepped aside (a 429, a socket error, a bad key). The words are
 * used if the model already transcribed them — the answer arrives on the normal
 * route, a minute slower but whole — and the live route rests for a while.
 */
async function liveFallback(heard: string | null, error: unknown): Promise<void> {
  liveDownUntil = Date.now() + LIVE_COOLDOWN_MS
  const note = liveFailureNote(error)
  const text = (heard ?? '').trim()
  if (!text) {
    await fail(note)
    return
  }
  ui.setAskNote(note, 'error')
  ui.setStatus('busy', '다른 방법으로 답하는 중…')
  await ask(text, true)
  ui.setAskNote('Gemini Live 대신 Groq·Gemini로 답했어요. 다음에는 다시 실시간으로 해 볼게요.', 'ok')
}

async function cancelListening(): Promise<void> {
  recorder = null
  if (webSpeech) {
    webSpeech.cancel()
    webSpeech = null
  }
  if (live) {
    live.cancel()
    live = null
  }
  await glasses.stopMic()
  ui.setMicLevel(0)
  setPhase('idle')
}

async function finishListening(): Promise<void> {
  if (phase !== 'listening') return
  // In live mode the tap ends the question for the model, not a recording.
  if (live) {
    await finishLiveListening()
    return
  }
  // The phone's recogniser finishes on its own pause; stop() lets it deliver.
  if (webSpeech) {
    const handle = webSpeech
    handle.stop()
    return
  }
  const rec = recorder
  if (!rec) {
    // The mic is still opening (or was already closed): an early second tap
    // ends the attempt instead of leaving the screen stuck on "듣고 있어요".
    await cancelListening()
    await noSpeech()
    return
  }
  recorder = null
  busy = true
  ui.setMicLevel(0)
  setPhase('thinking')
  ui.setStatus('busy', '알아듣는 중…')
  await glasses.stopMic()
  const pcm = rec.finish()
  if (!rec.heard || pcmSeconds(pcm) < 0.3) {
    busy = false
    await noSpeech()
    return
  }
  await transcribeAndAsk(pcm)
}

async function noSpeech(): Promise<void> {
  ui.setStatus('idle', '잘 못 들었어요')
  ui.setAskNote(NO_SPEECH_MESSAGE, 'error')
  setPhase('idle')
  await restoreIdleLens()
  // 1.4.4: in 연속 대화 an empty listen is not the end — one more try, and the
  // loop's own guard (followup.ts) ends it when the silence repeats.
  armFollowUp('silent')
}

async function transcribeAndAsk(pcm: Int16Array): Promise<void> {
  try {
    await paintPage('page', {
      [STATUS_ID]: lensStatus(['알아듣는 중']),
      [BODY_ID]: '방금 하신 말을 글로 바꾸고 있어요…',
    })
    const route = speechRoute()
    // Drop the hiss still held after the last word; Whisper reads it as speech.
    const wav = toWav(trimTrailingSilence(pcm))
    let raw = ''
    if (route === 'groq') raw = await transcribeGroq(wav, settings.groqKey, settings.groqSttModel)
    else if (route === 'deepgram') raw = await transcribeDeepgram(wav, settings.deepgramKey, settings.deepgramModel)
    else {
      busy = false
      await fail('지금은 음성을 알아들을 방법이 없어요. 설정에서 Groq 키를 넣어 주세요.')
      return
    }
    const question = usableTranscript(raw)
    if (!question) {
      busy = false
      await noSpeech()
      return
    }
    ui.setHeard(question)
    await ask(question, true)
  } catch (e) {
    await fail(e instanceof Error ? e.message : '음성을 알아듣지 못했어요.')
  }
}

// ── Asking ──────────────────────────────────────────────────────────────────
async function ask(text: string, viaVoice: boolean): Promise<void> {
  const question = text.trim()
  if (!question) return
  // 1.3.1: a question ends a swipe's choice — the answer owns the lens now.
  tabCursor = null

  // ── 🎵 1.4.1: a player command is not a question ────────────────────────
  // Read first: “음악 틀어줘” used to look like a tab command (🎵 소리) because
  // the word 음악 is the tab's own name. A command the wearer says while walking
  // is about the song already playing, so it goes to MacroDroid as a signal.
  const media = mediaCommand(question)
  if (media) {
    await runMediaCommand(media)
    return
  }

  // ── 📰 1.2.2: a short word in the news tab belongs to the tab ─────────────
  // "경제" moves the bracket to 경제 on the glasses, "경제 뉴스 읽어 줘" moves it
  // and reads it, "읽어 줘" reads the list that is already up. Anything else
  // ("코스피 지금 얼마야") stays a question for the assistant below.
  if (mode === 'news') {
    const spoken = newsVoiceCommand(question)
    if (spoken) {
      stopVoice()
      if (spoken.kind === 'read') {
        await presentNews()
        return
      }
      await loadNews(spoken.cat, { speak: spoken.speak, question: spoken.speak ? question : undefined })
      if (!spoken.speak) {
        ui.setAskNote(`${catInfo(spoken.cat).label}로 바꿨어요. 안경에서 한 번 톡하면 다음 분류로 넘어가요.`)
      }
      return
    }
  }

  // ── 1.2.0: one question can belong to another tab ───────────────────────
  // A spoken tab command switches instead of asking ("사진 모드", "뉴스"). 1.2.1
  // opens that tab's own screen at once, from whatever was on the lens.
  // ✈️ "다낭공항 보여줘" · "나리타" — switch the airport at once (needs no model).
  // Read before the generic tab command: "공항 보여줘" names a tab, but
  // "다낭공항 보여줘" names the airport to switch to.
  const airIntent = detectAirportSwitch(question)
  if (airIntent) {
    stopVoice()
    await switchAirportByVoice(airIntent, question)
    return
  }
  const command = modeFromCommand(question)
  if (command) {
    stopVoice()
    await setMode(command, true, { open: true })
    return
  }
  // The news first: it is an explicit subject, and "뉴스 읽어 줘" would
  // otherwise look like a request to read something through the camera.
  if (looksLikeNews(question)) {
    await setMode('news', true, { load: false })
    await loadNews(catFromText(question), { speak: true, question })
    return
  }
  // Something heard: the song, the language at the next table.
  if (looksLikeSound(question)) {
    await startSoundCapture(question)
    return
  }
  // Something seen: a sign, a menu, the thing in front of the wearer. The
  // question is not sent to a model that cannot see — it waits for the photo.
  if (looksLikePhoto(question)) {
    await askWithPhoto(question)
    return
  }

  // No busy guard here: a recognised question arrives with `busy` already set
  // (the mic has stopped and the lens says 알아듣는 중). Double taps and a
  // second submission are stopped at the entry points instead.
  stopVoice()
  busy = true
  ui.setMicLevel(0)
  setPhase('thinking')
  ui.setStatus('busy', '생각하는 중…')
  ui.setAskNote(viaVoice ? '이렇게 들었어요. 다르면 다시 말해 주세요.' : '')

  // The turns before this question are the context; the new one follows them.
  const turns = conversation.recent(MAX_CONTEXT_TURNS)
  conversation.addUser(question)
  saveHistory()
  ui.renderLog(conversation.all())
  await paintPage('page', { [STATUS_ID]: lensStatus(['생각 중…']), [BODY_ID]: '잠깐만요…' })

  try {
    if (!hasAnswerKey(settings)) {
      requireAnswerKey()
      busy = false
      setPhase('idle')
      return
    }
    // Where they are standing, when the question is about a place around them.
    const here = await locationFor(question)
    // 📈 1.2.3: the dashboard's own quotes come along, so a stock question is
    // answered from the prices already on the lens instead of a search.
    const answer = await askQuestion(question, turns, settings, undefined, undefined, here, {
      snapshot: board.current,
      refresh: () => board.refresh(true),
    })
    await presentResult(answer, { here, followUp: true })
  } catch (e) {
    await fail(e instanceof Error ? e.message : '답변을 만들지 못했어요.')
  } finally {
    busy = false
  }
}

// ── Mic input ───────────────────────────────────────────────────────────────
glasses.onAudio((pcm) => {
  // 🌐 통역 keeps the microphone open; every chunk is the conversation.
  if (trans) {
    lastPcmAt = Date.now()
    trans.pushPcm(pcm)
    return
  }
  if (phase !== 'listening') return
  // 🎵 The six-second listen has its own recorder: the chunk is only collected.
  if (soundRecorder) {
    const done = soundRecorder.push(pcm)
    ui.setMicLevel(soundRecorder.level)
    if (done || Date.now() >= soundDeadline) void finishSoundCapture()
    return
  }
  // Gemini Live: the same chunk goes to the model as it is spoken, and to the
  // recorder only for the level bar and the pause that ends the question.
  if (live) {
    lastPcmAt = Date.now()
    live.sendAudio(pcm)
    if (!recorder) return
    const done = recorder.push(pcm)
    ui.setMicLevel(recorder.level)
    if (done) void finishLiveListening()
    return
  }
  if (!recorder) return
  lastPcmAt = Date.now()
  const done = recorder.push(pcm)
  ui.setMicLevel(recorder.level)
  if (done) void finishListening()
})

// A mic can be "on" and still deliver nothing (permission, a busy app, a host
// that answers true and stays silent). Say so instead of looking frozen.
setInterval(() => {
  if (phase !== 'listening' || !recorder) return
  const gap = Date.now() - Math.max(lastPcmAt, micStartedAt)
  if (gap > 3500) {
    ui.setAskNote('마이크에 소리가 안 들어와요. 설정에서 마이크를 “안경 마이크”로 바꾸거나, 잠시 뒤 다시 눌러 주세요.', 'error')
  }
}, 1200)

// ── Glasses input ───────────────────────────────────────────────────────────
// One tap and two taps mean what the open tab and the wearer's own settings say
// (1.2.0); the Even R1 ring sends the same events as the G2's temple, so nothing
// here is specific to one of them.
glasses.onInput((input) => {
  if (input === 'tap') {
    void handleTap()
  } else if (input === 'doubleTap') {
    void handleDoubleTap()
  } else if (input === 'scrollUp' || input === 'scrollDown') {
    // A temple swipe (or the R1 ring) scrolls the overflowing body inside the
    // glasses firmware (1.0.8); the state is already on screen. The event only
    // says the wearer is reading — and that they are at the top or the bottom —
    // so the countdown to an empty lens starts over.
    if (phase === 'answer') {
      armAutoClear()
      return
    }
    // 1.3.1: on a lens with nothing to scroll, the same swipe walks the tab bar
    // (down: next tab, up: previous). "첫화면에서 말로 통역안열고 탭기능으로
    // 할수없나?" — the home screen is where the wearer has both hands busy.
    if (input === 'scrollDown') void handleTabSwipe('next')
    else void handleTabSwipe('prev')
  } else if (input === 'foregroundExit') {
    // 1.4.4: the screen is gone, so the mic must not open behind it.
    stopFollowUp()
    void cancelListening()
    // The room must survive the screen going away: that is exactly when
    // MacroDroid has to find it open (the guide app's 1.0.2 lesson).
    if (soundRecorder) {
      soundRecorder = null
      if (soundTimer) clearInterval(soundTimer)
      soundTimer = null
      ui.setSoundState('idle')
    }
    // MacroDroid speaks through the phone itself, so a locked screen does not
    // cut its line: the wearer is listening with the phone in a pocket.
    stopVoice(true)
  } else if (input === 'foregroundEnter') {
    // Back on screen: prices may be minutes old, a photo may have landed and a
    // notification may be waiting, so all three are asked for now.
    clearPopup()
    if (photoTimer) void pollPhotoOnce({ force: true })
    else {
      if (idleNow()) void restoreIdleLens()
      // 1.2.4: coming back is also when a photo taken while this app was stopped
      // is still waiting in the room.
      void checkPendingRelayPhoto()
    }
    void refreshDashboard(true)
    void pollNotifyNow()
    if (!hereFix) void refreshLocationCard()
  }
})

// A native list row tap (listEvent CLICK + currentSelectItemIndex): the glasses
// firmware owned the swipe, so this one event already carries the chosen row.
glasses.onList?.((sel) => {
  handleListSelect(sel)
})

// ── 🌐 Language · 🔑 quick AI key card · 🎤 quick voice (public build) ───────
function quickNote(text: string, kind?: 'ok' | 'error'): void {
  const el = document.getElementById('quick-key-note') as HTMLElement | null
  if (!el) return
  el.textContent = text
  el.dataset.kind = kind ?? ''
}

function syncQuickKeyCard(): void {
  const state = document.getElementById('keycard-state')
  const g = document.getElementById('quick-gemini-key') as HTMLInputElement | null
  const q = document.getElementById('quick-groq-key') as HTMLInputElement | null
  if (g && document.activeElement !== g && !g.value.trim()) g.value = settings.geminiKey || ''
  if (q && document.activeElement !== q && !q.value.trim()) q.value = settings.groqKey || ''
  const on = hasAnswerKey(settings)
  if (state) {
    state.textContent = on ? L('AI 켜짐', 'AI on') : L('AI 꺼짐', 'AI off')
    state.dataset.kind = on ? 'ok' : ''
  }
  // The top paragraph (#keycard-lede) already says what works without a key; the
  // note under the buttons is only for save results and errors.
  if (on) {
    quickNote(L('✅ 무료 키가 저장돼 있어요. 바로 물어보세요.', '✅ Free key saved. Ask away.'), 'ok')
  } else {
    quickNote('')
  }
}

function saveQuickKeys(): void {
  const g = (document.getElementById('quick-gemini-key') as HTMLInputElement | null)?.value.trim() ?? ''
  const q = (document.getElementById('quick-groq-key') as HTMLInputElement | null)?.value.trim() ?? ''
  settings = { ...settings, geminiKey: g, groqKey: q }
  persist(settings)
  ui.syncSettings(settings)
  syncQuickKeyCard()
  if (!hasAnswerKey(settings)) {
    quickNote(
      L('키를 넣어 주세요. 위의 무료 키 발급 버튼에서 1분이면 받을 수 있어요.', 'Enter a key — the free-key buttons above take about a minute.'),
      'error',
    )
    return
  }
  quickNote(L('✅ 저장했어요! AI가 켜졌어요.', '✅ Saved! AI is on.'), 'ok')
  if (!busy && phase === 'idle') ui.setStatus('idle', readyStatus())
  if (g) {
    void checkGeminiKey(g, settings.geminiModel)
      .then((r) =>
        quickNote(
          r.ok
            ? L('✅ Gemini 키 확인 완료 — AI가 켜졌어요.', '✅ Gemini key verified — AI is on.')
            : r.message,
          r.ok ? 'ok' : 'error',
        ),
      )
      .catch(() => undefined)
  }
}

function stopQuickVoice(): void {
  if (!quickVoice) return
  if (quickVoice.timer) clearTimeout(quickVoice.timer)
  quickVoice.handle.cancel()
  quickVoice = null
}

function startQuickVoice(): void {
  if (quickVoice) {
    stopQuickVoice()
    quickNote(L('음성 인식을 멈췄어요.', 'Stopped listening.'))
    return
  }
  if (!webSpeechSupported()) {
    quickNote(
      L(
        '이 브라우저는 폰 음성인식을 지원하지 않아요. 위 입력창에 적어 주세요.',
        'This browser has no speech recognition. Type your question above instead.',
      ),
      'error',
    )
    return
  }
  let finished = false
  const handle = startWebSpeech({
    lang: getLang() === 'en' ? 'en-US' : 'ko-KR',
    onInterim: (text) => quickNote(`🎤 ${text}`),
    onFinal: (text) => {
      finished = true
      if (quickVoice?.timer) clearTimeout(quickVoice.timer)
      quickVoice = null
      quickNote(`🎤 ${text}`)
      quickVoiceText(text)
    },
    onError: (message) => {
      finished = true
      quickVoice = null
      quickNote(message, 'error')
    },
    onEnd: () => {
      if (!finished) {
        quickVoice = null
        quickNote(L('잘 못 들었어요. 다시 눌러 말해 주세요.', 'Heard nothing. Tap and speak again.'))
      }
    },
  })
  if (!handle) {
    quickNote(L('폰 음성인식을 열지 못했어요.', 'Could not start speech recognition.'), 'error')
    return
  }
  quickVoice = {
    handle,
    timer: setTimeout(() => {
      if (quickVoice?.handle === handle) {
        stopQuickVoice()
        quickNote(L('음성인식이 응답하지 않아요. 다시 시도해 주세요.', 'Speech recognition timed out. Try again.'), 'error')
      }
    }, 20000),
  }
  quickNote(L('🎤 듣는 중… 말하고 기다려 주세요.', '🎤 Listening… speak now.'))
}

function refreshLanguageUi(): void {
  applyI18n()
  try {
    document.documentElement.lang = getLang()
  } catch {
    /* ignore */
  }
  const btn = document.getElementById('lang-toggle')
  if (btn) btn.textContent = getLang() === 'en' ? '🌐 English' : '🌐 한국어'
  ui.refreshLanguage()
  ftUi.syncAirportChrome()
  ftPaintPhone()
  syncQuickKeyCard()
  if (!hasAnswerKey(settings)) {
    ui.setStatus('idle', L('무료 기능 사용 가능 · AI는 키를 넣으면 켜져요', 'Free features ready · add a key to turn AI on'))
  }
  if (idleNow()) void restoreIdleLens()
}

function wirePublicUi(): void {
  ftUi.mountAirportUi({
    onSelect: (code) => {
      ftPage = 1
      void loadAirport(code)
    },
    onGps: () => void ftUseGps(),
    onRefresh: () => void loadAirport(ftCode),
  })
  document.getElementById('lang-toggle')?.addEventListener('click', () => {
    toggleLang()
    refreshLanguageUi()
  })
  document.getElementById('quick-key-save')?.addEventListener('click', () => saveQuickKeys())
  document.getElementById('quick-voice-btn')?.addEventListener('click', () => startQuickVoice())
  onLangChange(() => {
    /* refreshLanguageUi already runs on the toggle; this catches programmatic changes */
  })
  try {
    document.documentElement.lang = getLang()
  } catch {
    /* ignore */
  }
  const btn = document.getElementById('lang-toggle')
  if (btn) btn.textContent = getLang() === 'en' ? '🌐 English' : '🌐 한국어'
  applyI18n()
  syncQuickKeyCard()
  ftPaintPhone()
}

// ── Phone UI ────────────────────────────────────────────────────────────────
ui.mountUi(settings, glasses.isReal, {
  // The big button does what the open tab and the gesture setting do, so the
  // phone and the glasses never disagree about what "one tap" means.
  onMic: () => void handleTap(),
  onAsk: (text) => {
    if (busy || phase === 'thinking') return
    void (async () => {
      if (phase === 'listening') await cancelListening()
      // 1.4.4: a typed question is the wearer's own move too, so the loop (and its
      // silence count) starts over here as it does on a tap.
      if (settings.handsFree) followUp.begin()
      await ask(text, false)
    })()
  },
  onPrefs: (patch) => {
    settings = { ...settings, ...patch }
    persist(settings)
    // 1.4.4: turning 연속 대화 off also ends a wait that is already running.
    if (patch.handsFree === false) stopFollowUp()
    if (patch.ttsOn === false && phase !== 'listening') stopVoice()
    // A new countdown value applies to the answer already on the lens.
    if (patch.autoClearSec !== undefined && phase === 'answer') armAutoClear()
    if (!busy && phase === 'idle') ui.setStatus('idle', readyStatus())
    // 📈 the list, the switch and the city each change what idle shows.
    if (patch.dashStocks !== undefined) {
      board.reset()
      void refreshQuotes(true)
    }
    if (patch.dashCity !== undefined) {
      weatherAt = 0
      void refreshWeather(true)
    }
    if (patch.dashMode !== undefined) {
      // A new shape starts unfolded, and paints at once (restoreIdleLens picks
      // the shape, the invitation, or the folded lens from the new setting).
      dashFolded = false
      if (idleNow()) void restoreIdleLens()
    }
    // 🧩 1.4.6: the left box's own lines. A checkbox repaints the card at once, so
    // the phone's lens preview and the lens itself change together.
    if (
      patch.leftItems !== undefined ||
      patch.leftWorld !== undefined ||
      patch.leftMemo !== undefined ||
      patch.leftDdayLabel !== undefined ||
      patch.leftDdayDate !== undefined
    ) {
      if (patch.leftItems !== undefined) {
        const items = parseLeftItems(settings.leftItems)
        // A line the wearer just turned on has something to say now: the sky, the
        // dust and the batteries are read rather than waited for.
        if (items.includes('weather') && !weatherNow) void refreshWeather(true)
        if (items.includes('battery')) void refreshBattery(true)
      }
      if (idleNow()) void restoreIdleLens()
    }
    // 💬 a changed secret, switch or duration takes effect at once.
    if (patch.notifyToken !== undefined || patch.notifyOn !== undefined) syncNotifyLoop()
    if (patch.notifyOn === false) {
      clearPopup()
      pendingNotify = null
      if (idleNow()) void restoreIdleLens()
    }
    // 🌐 통역 switches. A different engine, language or listening scene needs a
    // new session; the display switches only repaint what is already there.
    if (
      patch.transEngine !== undefined ||
      patch.transLang !== undefined ||
      patch.transScene !== undefined ||
      patch.transBoth !== undefined
    ) {
      if (trans) {
        void (async () => {
          await stopTrans('설정을 바꿔 통역을 다시 시작했어요.')
          if (mode === 'trans') await startTrans()
        })()
      }
    } else if (patch.transBilingual !== undefined || patch.transKrw !== undefined) {
      trans?.repaint()
    }
    if (patch.transTts === false) stopVoice()
    if (patch.transTts !== undefined) ui.syncTransControls(settings)
    if (patch.notifySec !== undefined && popupTimer) {
      // The new duration applies to the notification that is up right now.
      const shown = recentNotifies[0]
      if (shown) void showNotification(shown)
    }
  },
  onSave: (next) => {
    const relayChanged = next.relayUrl !== settings.relayUrl || next.notifyToken !== settings.notifyToken
    settings = next
    persist(settings)
    // 1.4.4: saving the settings with 연속 대화 off also ends a wait in progress.
    if (!settings.handsFree) stopFollowUp()
    ui.syncSettings(settings)
    // A new relay or token is a new room: the old fix is not that server's.
    if (relayChanged) {
      hereFix = null
      ui.showLocationHere(null)
    }
    // The relay address may have changed: the old prices are not that server's.
    board.reset()
    void refreshDashboard(true)
    syncNotifyLoop()
    if (!hasAnswerKey(settings)) {
      ui.setStatus('error', 'Groq 또는 Gemini 키가 필요해요')
      ui.setAskNote('아래 “설정 · 목소리 인식과 AI”에서 무료 Groq 키를 넣어 주세요.', 'error')
      return
    }
    ui.setStatus('idle', readyStatus())
    ui.setAskNote(HINT)
  },
  // ── 🗂️ 1.2.0: the four tabs, the camera, the news and the ear ───────────
  onMode: (next) => void setMode(next, true),
  onPhotoWait: () => void startPhotoWait(),
  onPhotoCancel: () => void stopPhotoWait('사진 대기를 껐어요.'),
  onPhotoCheck: () => void checkPhotoFromPhone(),
  onPhotoFile: (file) => void explainAlbumPhoto(file),
  onNews: (cat, opts) => void loadNews(cat, { nocache: opts?.nocache === true }),
  onNewsShow: () => void showNewsOnLens(),
  onNewsRead: (index) => void presentNews(index),
  onNewsPick: (index) => void presentNews(index),
  onSound: () => void startSoundCapture(),
  // 🌐 통역 (1.3.0): the card's own button, its pause and its clear.
  onTransToggle: () => void (trans ? stopTrans('통역을 끝냈어요.') : startTrans()),
  onTransPause: () => void toggleTransPause(),
  onTransClear: () => {
    if (!trans) {
      ui.showTransLines([])
      ui.setTransNote('아직 통역 기록이 없어요.')
      return
    }
    trans.clear()
    ui.setTransNote('기록을 지웠어요. 통역은 계속 듣고 있어요.')
  },
  onCheckKey: (provider, key) => {
    if (!key) {
      ui.showKeyCheck(provider, '키를 입력해 주세요.', 'error')
      return
    }
    ui.showKeyCheck(provider, '확인 중…', 'busy')
    const check =
      provider === 'groq'
        ? checkGroqKey(key).then((r) => {
            if (r.model && r.model !== settings.groqChatModel) {
              settings = { ...settings, groqChatModel: r.model }
              persist(settings)
              ui.showGroqChatModel(r.model)
            }
            return r
          })
        : provider === 'deepgram'
          ? checkDeepgramKey(key).then((message) => ({ ok: true, message }))
          : checkGeminiKey(key, settings.geminiModel)
    check
      .then((r) => ui.showKeyCheck(provider, r.message, r.ok ? 'ok' : 'error'))
      .catch((e: unknown) =>
        ui.showKeyCheck(provider, e instanceof Error ? e.message : '확인하지 못했어요.', 'error'),
      )
  },
  onReplay: () => replay(),
  onStop: () => {
    // 1.4.4: the phone's 정지 also ends 연속 대화 — otherwise the mic reopens the
    // moment the voice it stopped falls silent.
    if (settings.handsFree && stopFollowUp()) ui.setAskNote(CONTINUOUS_STOPPED_NOTE, 'ok')
    stopVoice()
  },
  onTtsTest: () => {
    if (!speechAvailable()) {
      if (!normalizeWebhookUrl(settings.ttsWebhookUrl)) {
        ui.showTtsTest({ ok: false, message: NO_TTS_TEXT })
        return
      }
      ui.showTtsTest({
        ok: true,
        message: 'MacroDroid 웹훅으로 소리 테스트를 보냈어요. 2~3초 뒤 이어폰에서 들리는지 확인해 주세요.',
      })
      void speakThroughWebhook(TTS_SAMPLE)
      return
    }
    const r = testSpeak(settings.ttsRate)
    ui.showTtsTest(r)
    if (r.ok) watchVoice()
  },
  onClear: () => {
    // 1.4.4: a new conversation is not a loop to keep listening into.
    stopFollowUp()
    stopVoice()
    void cancelListening()
    autoClear.cancel()
    conversation.clear()
    lastAnswer = null
    // 새 대화 forgets it in storage too, so a reload does not bring it back.
    saveHistory()
    saveLastAnswer()
    ui.renderLog([])
    ui.clearAnswer()
    ui.setHeard(null)
    setPhase('idle')
    ui.setAskNote(HINT)
    ui.setStatus('idle', readyStatus())
    void restoreIdleLens()
  },
  // 🔄 대쉬보드 지금 새로고침: ask the relay and Open-Meteo again, now.
  onDashRefresh: () => {
    void refreshDashboard(true)
  },
  // 🔑 새 토큰: a URL that leaked stops working; the new one is copied again.
  onNewNotifyToken: () => {
    settings = { ...settings, notifyToken: generateNotifyToken() }
    persist(settings)
    ui.syncSettings(settings)
    ui.setNotifyNote('새 토큰을 만들었어요. MacroDroid 주소도 새로 복사해 주세요.', 'ok')
    syncNotifyLoop()
    // The old token's location is nobody's now; the phone's own GPS still is.
    if (hereFix?.source === 'relay') {
      hereFix = null
      ui.showLocationHere(null)
    }
  },
  // 📍 지금 위치 확인: one deliberate try, with the answer on the card.
  onLocRefresh: () => {
    void (async () => {
      ui.setLocationNote('위치를 확인하는 중…')
      const fix = await refreshLocationCard(true)
      if (!fix) {
        ui.setLocationNote(
          '위치를 찾지 못했어요. 폰 위치 권한을 확인하거나, 아래 주소를 MacroDroid에 넣어 위치를 보내 주세요.',
          'error',
        )
      }
    })()
  },
  // 🧹 지금 안경 비우기: the same emptying as the countdown, on demand. With no
  // answer on the lens this folds the idle dashboard (1.1.1), which is what
  // "비우기" means there — the same clear lens a double tap gives.
  onClearLens: () => {
    if (phase === 'listening' || phase === 'thinking') return
    if (lastAnswer) {
      void putAnswerAway(phase === 'answer')
      return
    }
    autoClear.cancel()
    if (dashboardLive() && idleNow()) dashFolded = true
    void restoreIdleLens()
  },
})

wirePublicUi()

// ── Start ───────────────────────────────────────────────────────────────────
// 🌐 통역 wraps its subtitles with the same firmware-font measurement the answer
// lens uses, so a Vietnamese line breaks where the G2 actually runs out of room.
setLensMeasure(getTextWidth)
ui.setGlassesLink(glasses.isReal ? 'connecting' : 'preview')
let created: boolean
if (mode === 'assistant' && !dashboardLive()) {
  // The home tab with the dashboard off opens straight on the native ▶ menu
  // (status line + ListContainerProperty) — no invitation page to throw away.
  await paintMenu()
  created = lensLayout !== null
} else {
  created = await paintPage('page', {
    [STATUS_ID]: '',
    // The lens opens on the open tab: its six tabs on top, and the invitation
    // that belongs to the tab the wearer left open.
    [BODY_ID]: mode === 'assistant' ? idleBody('assistant') : modeInfo(mode).idle,
  })
}
if (!created) {
  ui.setStatus('error', '안경 화면을 만들지 못했어요. 안경 연결을 확인해 주세요.')
  ui.setGlassesLink(glasses.isReal ? 'disconnected' : 'preview')
}
ui.renderLog([])
ui.setTtsBusy(false)

// The saved conversation and last answer come back before the first question
// (1.0.7): a reload must not look like 새 대화. A question an earlier WebView
// wrote before Android stopped it comes back too (1.2.4).
await restoreSession()
await restorePendingQuestion()

if (!hasAnswerKey(settings)) {
  ui.setStatus('idle', L('무료 기능 사용 가능 · AI는 키를 넣으면 켜져요', 'Free features ready · add a key to turn AI on'))
  ui.setAskNote(
    L(
      '공항·뉴스·날씨·환율은 지금 바로 쓸 수 있어요! AI 대화·사진 해설만 위의 🔑 AI 비서 1분 켜기 카드에서 무료 키를 넣으면 켜져요.',
      'Airport, news, weather and FX work right now! Add a free key in the 🔑 AI 1-minute card above to turn on AI chat and photo explanations.',
    ),
  )
} else {
  ui.setStatus('idle', readyStatus())
}

// The tab the wearer left open last time comes back first (1.2.0), so the lens
// and the phone agree from the very first frame.
ui.setMode(mode)
ui.showPhotoPreview(null)
ui.setSoundState('idle')
ui.setNewsNote(L('“📰 뉴스” 탭에서 분류를 고르면 불러와요.', 'Pick a category in 📰 News to load headlines.'))
if (mode === 'airport') void loadAirport(ftCode)

// The idle screen: the open tab's own screen (the dashboard, the camera's
// invitation, the headlines, the ear's invitation).
void restoreIdleLens()
// A photo may already be waiting in the room — taken while the Camera app had
// this WebView killed (1.2.4). It is asked for without holding up the first frame.
void checkPendingRelayPhoto({ force: true })
// The news tab opens its own category once, so the wearer sees headlines without
// pressing anything else.
if (mode === 'news') void loadNews(settings.newsCat)
ui.showNotifyList(recentNotifies)
syncNotifyLoop()
ui.showLocationHere(null)

// Prices every two and a half minutes while the dashboard is up (the relay
// caches for a minute, so this is one small request, not eight).
setInterval(() => {
  if (!dashboardLive() || dashFolded || mode !== 'assistant' || !idleNow() || popupTimer) return
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
  void refreshDashboard()
}, DASHBOARD_REFRESH_MS)

// 1.4.6: the clock in the left box turns over on the minute. Prices every two and
// a half minutes were fine for a clock nobody chose; now that the wearer can put
// the time in the box, the box has to show the time — one small text write, and
// only when the minute on the glass is not the minute on the phone.
let minuteOnLens = ''
setInterval(() => {
  if (!dashboardLive() || dashFolded || mode !== 'assistant' || !idleNow() || popupTimer) return
  if (settings.dashMode !== 'cols2' || !parseLeftItems(settings.leftItems).includes('time')) return
  const minute = clockText(new Date())
  if (minute === minuteOnLens) return
  minuteOnLens = minute
  void showDashboardLens()
}, 15_000)

// Coming back on screen (1.4.2): one look at the relay room that a photo may
// have landed in, however the return arrives. While a photo wait is open the
// look is `pollPhotoOnce` — the one that owns the room and can explain what it
// finds; otherwise it is the startup/return look, which is also what finds a
// photo taken after Android killed this WebView (1.2.4).
function lookForPhotoOnReturn(): void {
  if (photoTimer) void pollPhotoOnce({ force: true })
  else void checkPendingRelayPhoto()
}

// Leaving the screen keeps the app open in the Even app: stop asking for
// notifications it cannot show, and start again when it comes back.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') {
    // 1.4.4: the screen went away — no microphone opens behind it.
    stopFollowUp()
    return
  }
  void refreshDashboard()
  void pollNotifyNow()
  // A photo may have landed while the phone was away (the relay room survives
  // the screen being locked — that is the point of it).
  lookForPhotoOnReturn()
})

// Android can keep the document “visible” while another app is in front, so a
// focus that comes back is the same signal (1.2.4). Until 1.4.2 this asked only
// for the pending look, which refuses to run while `photoTimer` is watching the
// room — so coming back from the Camera app with the photo already in the room
// did nothing until the next tick. A burst of focus events is still one look:
// `pollPhotoOnce` keeps one request out at a time, and the pending look
// throttles itself.
if (typeof window !== 'undefined') {
  window.addEventListener('focus', lookForPhotoOnReturn)
  // A WebView restored from the back/forward cache fires no visibilitychange.
  window.addEventListener('pageshow', lookForPhotoOnReturn)
}
