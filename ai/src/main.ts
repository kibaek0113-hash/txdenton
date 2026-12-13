import { getTextWidth } from '@evenrealities/pretext'
import './styles.css'
import {
  answerMeta,
  askQuestion,
  checkGeminiKey,
  checkGroqKey,
  looksLocal,
  narrationFor,
  type AskResult,
} from './ask'
import { Conversation, MAX_CONTEXT_TURNS, parseTurns, serializeTurns } from './conversation'
import { AutoClearTimer, autoClearLabel } from './autoclear'
import { DASHBOARD_REFRESH_MS, QuoteBoard, loadDashboardWeather } from './dashboard'
import {
  BODY_ID,
  LEFT_ID,
  RIGHT_ID,
  STATUS_ID,
  boxGeometry,
  bodyGeometry,
  connectGlasses,
  lensContainers,
  type LensLayout,
} from './glasses'
import { EMPTY_LENS, buildAnswerDoc, buildFullLensText, lensStatus } from './lens'
import { currentLocation, isFresh as locationIsFresh, type GeoFix } from './location'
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
  DEFAULT_DASH_CITY,
  buildClockColumn,
  buildDashboardStatus,
  buildSlimDashboard,
  buildStockColumn,
  parseStocks,
  type ColumnGeometry,
  type DashboardInput,
} from './stocks'
import type { WeatherNow } from './weather'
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
import { normalizeWebhookUrl, sendSpeechWebhook, sendStopWebhook } from './webhook'
import { startWebSpeech, webSpeechSupported, type WebSpeechHandle } from './web-speech'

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
    if (provider !== 'groq' && provider !== 'gemini' && provider !== 'open-meteo') return null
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
  '안경 다리 한 번 톡: 말하기 · 답이 뜬 뒤 한 번 톡: 또 묻기 · 안경테를 위아래로 쓸면 스크롤 · 두 번 톡: 답 접기(읽는 중엔 정지).'

/** The lens while an answer is put away: it can be brought back with two taps. */
const HIDDEN_LENS = '두 번 톡: 방금 답 다시 보기\n한 번 톡: 새 질문'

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
async function paintPage(layout: LensLayout, texts: Record<number, string>): Promise<boolean> {
  const wanted: Record<number, string> = {}
  for (const box of lensContainers(layout)) wanted[box.id] = texts[box.id] ?? ''
  if (layout !== lensLayout) {
    const ok = await glasses.setPage(layout, wanted)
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
  for (const box of lensContainers(layout)) {
    const text = wanted[box.id]
    if (text === lensTexts[box.id]) continue
    await glasses.setText(box.id, box.name, text)
    lensTexts = { ...lensTexts, [box.id]: text }
  }
  ui.previewLens(layout, lensTexts)
  return true
}

async function showAnswerLens(): Promise<void> {
  // One overflowing body: Even G2 scrolls it itself on a temple swipe (1.0.8),
  // so there is no page indicator and no page to turn.
  await paintPage('page', {
    [STATUS_ID]: lensStatus(['답변', '톡: 또 묻기', '쓸기: 스크롤']),
    [BODY_ID]: answerLensText,
  })
  // Looking at the answer (and every swipe that scrolls it) restarts the
  // countdown to an empty lens.
  if (phase === 'answer') armAutoClear()
}

/** The ordinary idle screen: the invitation, no dashboard. */
async function showIdleLens(): Promise<void> {
  answerLensText = ''
  await paintPage('page', { [STATUS_ID]: 'Even AI', [BODY_ID]: EMPTY_LENS })
}

/** The lens with the last answer put away and no dashboard to show it. */
async function showHiddenLens(): Promise<void> {
  answerLensText = ''
  await paintPage('page', { [STATUS_ID]: 'Even AI', [BODY_ID]: HIDDEN_LENS })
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
  if (!dashboardLive()) {
    await (lastAnswer ? showHiddenLens() : showIdleLens())
    return
  }
  if (dashFolded) {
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
    city: settings.dashCity || DEFAULT_DASH_CITY,
  }
  if (settings.dashMode === 'cols2') {
    await paintPage('cols2', {
      [LEFT_ID]: buildClockColumn(input, boxGeo('cols2', LEFT_ID)),
      [RIGHT_ID]: buildStockColumn(input, boxGeo('cols2', RIGHT_ID)),
      [STATUS_ID]: buildDashboardStatus(),
    })
    return
  }
  const layout: LensLayout = settings.dashMode === 'slimBottom' ? 'slimBottom' : 'slimTop'
  await paintPage(layout, { [BODY_ID]: buildSlimDashboard(input, boxGeo(layout, BODY_ID)) })
}

async function refreshQuotes(force = false): Promise<void> {
  if (!dashboardLive()) return
  const snapshot = await board.refresh(force)
  if (!snapshot) ui.setDashNote(board.error || '시세를 받지 못했어요. 잠시 뒤 다시 시도할게요.', 'error')
  if (idleNow() && !popupTimer) await showDashboardLens()
}

async function refreshWeather(force = false): Promise<void> {
  if (!dashboardLive()) return
  if (!force && Date.now() - weatherAt < WEATHER_REFRESH_MS) return
  const next = await loadDashboardWeather(settings.dashCity || DEFAULT_DASH_CITY)
  // A failed lookup is retried at the next dashboard refresh, not in ten
  // minutes: the header keeps the clock either way.
  if (!next) return
  weatherNow = next
  weatherAt = Date.now()
  if (idleNow() && !popupTimer) await showDashboardLens()
}

async function refreshDashboard(force = false): Promise<void> {
  if (!dashboardLive()) return
  await Promise.all([refreshQuotes(force), refreshWeather(force)])
}

/**
 * What belongs on the idle lens: a notification that was waiting, else the
 * dashboard, else the blank invitation. One place, so every way back to idle
 * (a countdown, 새 대화, a returning notification) lands on the same screen.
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
  await showDashboardLens()
  if (dashboardLive() && !dashFolded) {
    void refreshQuotes()
    void refreshWeather()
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

/** True while the answer is being read — here, or by MacroDroid (see below). */
function voiceSpeaking(): boolean {
  return webhookSpeaking || isSpeaking()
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
  // The idle lens comes back — the dashboard when it is on (with the hint for
  // bringing this answer back), or the invitation when it is not.
  if (dashboardLive()) await restoreIdleLens()
  else await showHiddenLens()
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

function answerHint(): string {
  // With the dashboard on, the idle lens's double tap belongs to folding it
  // (1.1.1), so only a dashboard-free lens promises the answer back.
  return dashboardLive()
    ? '안경 다리 한 번 톡: 또 묻기 · 안경테를 위아래로 쓸기: 답 스크롤 · 두 번 톡: 답 접기(지난 답은 폰에 있어요)'
    : '안경 다리 한 번 톡: 또 묻기 · 안경테를 위아래로 쓸기: 답 스크롤 · 두 번 톡: 답 접기(다시 두 번: 다시 보기)'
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

async function speakThroughWebhook(text: string): Promise<void> {
  const hook = normalizeWebhookUrl(settings.ttsWebhookUrl)
  if (!hook) return
  const epoch = voiceEpoch
  const result = await sendSpeechWebhook(hook, text)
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
  markWebhookSpeaking(text)
}

/**
 * Stops the voice: this screen's engine, and MacroDroid when it is the one
 * reading (only the phone can stop its own speech, so it gets __STOP__).
 * `keepWebhook` is for leaving the screen, where that speech should carry on in
 * the wearer's ear with the phone in a pocket.
 */
function stopVoice(keepWebhook = false): void {
  if (keepWebhook && webhookSpeaking) return
  stopSpeaking()
  if (voiceTimer) {
    clearInterval(voiceTimer)
    voiceTimer = null
  }
  const wasWebhook = webhookSpeaking
  webhookSpeaking = false
  voiceEpoch += 1
  clearWebhookTimer()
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

// ── Errors and keys ─────────────────────────────────────────────────────────
async function fail(message: string): Promise<void> {
  busy = false
  recorder = null
  if (webSpeech) {
    webSpeech.cancel()
    webSpeech = null
  }
  await glasses.stopMic()
  ui.setMicLevel(0)
  setPhase('error')
  ui.setStatus('error', message)
  ui.setAskNote(message, 'error')
  await paintPage('page', {
    [STATUS_ID]: lensStatus(['문제가 생겼어요']),
    [BODY_ID]: '휴대폰 화면을 확인해 주세요.',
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
  ui.setAskNote(HINT)
  setPhase('listening')
  ui.setStatus('busy', '듣고 있어요')
  await paintPage('page', {
    [STATUS_ID]: lensStatus(['듣는 중', '탭하면 바로 질문']),
    [BODY_ID]: '말씀하세요…',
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

async function cancelListening(): Promise<void> {
  recorder = null
  if (webSpeech) {
    webSpeech.cancel()
    webSpeech = null
  }
  await glasses.stopMic()
  ui.setMicLevel(0)
  setPhase('idle')
}

async function finishListening(): Promise<void> {
  if (phase !== 'listening') return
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
    const answer = await askQuestion(question, turns, settings, undefined, undefined, here)
    lastAnswer = answer
    // "웹 검색" is shown only when the answer really came from a live search;
    // weather says so in its own line (무료 날씨 · Open-Meteo).
    const meta = answerMeta(answer)
    conversation.addAssistant(narrationFor(answer), Date.now(), meta)
    saveHistory()
    saveLastAnswer()
    ui.renderLog(conversation.all())
    answerLensText = buildFullLensText(buildAnswerDoc(answer), lensGeo)
    ui.showAnswer(answer, meta, here)
    ui.setAskNote(answerHint())
    ui.setStatus('ok', meta)
    setPhase('answer')
    await showAnswerLens()
    if (settings.ttsOn) speakAnswer(answer)
    else ui.setTtsBusy(false)
  } catch (e) {
    await fail(e instanceof Error ? e.message : '답변을 만들지 못했어요.')
  } finally {
    busy = false
  }
}

// ── Mic input ───────────────────────────────────────────────────────────────
glasses.onAudio((pcm) => {
  if (!recorder || phase !== 'listening') return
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
glasses.onInput((input) => {
  if (input === 'tap') {
    if (phase === 'listening') void finishListening()
    else if (phase === 'thinking') return
    // On an answer one tap starts the next question (1.0.8): the answer is a
    // single scrollable body now, so there is no page left to turn.
    else void startListening()
  } else if (input === 'doubleTap') {
    // A double tap is 정지 while the answer is in the earphone (1.0.3): the phone
    // is out of reach, so one gesture cuts it — here, or by posting __STOP__ to
    // MacroDroid in the Even app. With nothing being read it acts on the lens:
    // an answer is put away (1.0.6), and on the idle dashboard it folds the
    // dashboard to a clear lens and unfolds it again (1.1.1). A dashboard that
    // is off keeps 1.0.6's answer toggle. A single tap is still the temple's
    // own event, so the two gestures never eat each other.
    if (voiceSpeaking()) {
      stopVoice()
      return
    }
    if (phase === 'answer') {
      void putAnswerAway(false)
    } else if (phase === 'idle' && dashboardLive()) {
      dashFolded = !dashFolded
      void restoreIdleLens()
    } else if (lastAnswer && (phase === 'idle' || phase === 'error')) {
      void reopenAnswer()
    }
  } else if (input === 'scrollUp' || input === 'scrollDown') {
    // A temple swipe (or the R1 ring) scrolls the overflowing body inside the
    // glasses firmware (1.0.8); the state is already on screen. The event only
    // says the wearer is reading — and that they are at the top or the bottom —
    // so the countdown to an empty lens starts over.
    if (phase === 'answer') armAutoClear()
  } else if (input === 'foregroundExit') {
    void cancelListening()
    // MacroDroid speaks through the phone itself, so a locked screen does not
    // cut its line: the wearer is listening with the phone in a pocket.
    stopVoice(true)
  } else if (input === 'foregroundEnter') {
    // Back on screen: prices may be minutes old and a notification may be
    // waiting, so both are asked for now rather than at the next tick. The
    // location card does the same when it has nothing to show yet.
    clearPopup()
    if (idleNow()) void restoreIdleLens()
    void refreshDashboard(true)
    void pollNotifyNow()
    if (!hereFix) void refreshLocationCard()
  }
})

// ── Phone UI ────────────────────────────────────────────────────────────────
ui.mountUi(settings, glasses.isReal, {
  onMic: () => {
    if (phase === 'listening') void finishListening()
    else if (phase === 'thinking') return
    else void startListening()
  },
  onAsk: (text) => {
    if (busy || phase === 'thinking') return
    void (async () => {
      if (phase === 'listening') await cancelListening()
      await ask(text, false)
    })()
  },
  onPrefs: (patch) => {
    settings = { ...settings, ...patch }
    persist(settings)
    if (patch.ttsOn === false) stopVoice()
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
    // 💬 a changed secret, switch or duration takes effect at once.
    if (patch.notifyToken !== undefined || patch.notifyOn !== undefined) syncNotifyLoop()
    if (patch.notifyOn === false) {
      clearPopup()
      pendingNotify = null
      if (idleNow()) void restoreIdleLens()
    }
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
  onStop: () => stopVoice(),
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

// ── Start ───────────────────────────────────────────────────────────────────
const created = await paintPage('page', { [STATUS_ID]: 'Even AI', [BODY_ID]: EMPTY_LENS })
if (!created) ui.setStatus('error', '안경 화면을 만들지 못했어요. 안경 연결을 확인해 주세요.')
ui.renderLog([])
ui.setTtsBusy(false)

// The saved conversation and last answer come back before the first question
// (1.0.7): a reload must not look like 새 대화.
await restoreSession()

if (!hasAnswerKey(settings)) {
  ui.setStatus('idle', 'API 키를 넣어 주세요')
  ui.setAskNote('아래 “설정 · 목소리 인식과 AI”에서 무료 Groq 키를 넣으면 바로 쓸 수 있어요.', 'error')
  ui.openSettings()
} else {
  ui.setStatus('idle', readyStatus())
}

// The idle screen: the dashboard when it is on, else the invitation.
void restoreIdleLens()
ui.showNotifyList(recentNotifies)
syncNotifyLoop()
ui.showLocationHere(null)

// Prices every two and a half minutes while the dashboard is up (the relay
// caches for a minute, so this is one small request, not eight).
setInterval(() => {
  if (!dashboardLive() || dashFolded || !idleNow() || popupTimer) return
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
  void refreshDashboard()
}, DASHBOARD_REFRESH_MS)

// Leaving the screen keeps the app open in the Even app: stop asking for
// notifications it cannot show, and start again when it comes back.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') return
  void refreshDashboard()
  void pollNotifyNow()
})
