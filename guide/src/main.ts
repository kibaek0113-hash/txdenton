import './styles.css'
import { AutoClearTimer } from './autoclear'
import { startLiveCamera, liveCameraSupported, type LiveCamera } from './camera'
import { bodyGeometry, connectGlasses } from './glasses'
import { GuideHistory, newEntryId, type GuideEntry } from './history'
import { EMPTY_LENS, buildFullLensText, buildLensDoc, lensStatus } from './lens'
import { modeInfo } from './modes'
import { frameToDataUrl, photoToDataUrl } from './photo'
import {
  RELAY_ARM_SECONDS,
  RELAY_POLL_MS,
  armRelay,
  checkRelay,
  disarmRelay,
  fetchRelayPhoto,
  isValidToken,
  normalizeRelayUrl,
  normalizeWebhookUrl,
  pollRelay,
  sendSpeechWebhook,
  sendStopWebhook,
} from './relay'
import {
  SETTINGS_KEY,
  engineLabel,
  hasKey,
  parseSettings,
  type Settings,
} from './settings'
import {
  NO_SPEECH_TEXT,
  TTS_SAMPLE,
  isSpeaking,
  speak,
  speechAvailable,
  stopSpeaking,
  testSpeak,
} from './tts'
import * as ui from './ui'
import { checkKey, explainPhoto, type GuideProvider } from './vision'

const glasses = await connectGlasses()
const history = new GuideHistory()

function readBrowserStorage(): string {
  try {
    return localStorage.getItem(SETTINGS_KEY) ?? ''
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

let settings = await loadSettings()

const geo = bodyGeometry()
const lensGeo = { maxWidth: geo.maxWidth, maxLines: geo.maxLines, measure: ui.lensGeometry().measure }

let answerLensText = ''
let lensStatusText = ''
let lensBody = ''
let busy = false
let camera: LiveCamera | null = null
let liveOn = false
let voiceTimer: ReturnType<typeof setInterval> | null = null
/** The explanation the lens is showing (kept so a setting change can re-arm). */
let lastShown: GuideEntry | null = null

// ── Auto-clear ────────────────────────────────────────────────────────────
// The lens is emptied after the wearer's chosen time; the phone's 지난 해설 is
// never touched by this.
const autoClear = new AutoClearTimer(() => {
  void clearLensToIdle()
})

async function clearLensToIdle(note = true): Promise<void> {
  autoClear.cancel()
  lastShown = null
  await showIdleLens()
  if (note && !busy) {
    ui.setCaptureStatus('대기', 'idle')
    ui.setCaptureNote('안경 화면을 비웠습니다. 해설은 폰의 “지난 해설”에 그대로 있습니다.')
  }
}

/** Counts down from the wearer's setting; 0 (끄기) leaves the lens as it is. */
function armAutoClear(): void {
  autoClear.start(settings.autoClearSec)
}

// ── Lens ──────────────────────────────────────────────────────────────────
async function paintLens(statusText: string, body: string): Promise<void> {
  if (statusText !== lensStatusText) {
    lensStatusText = statusText
    await glasses.setStatus(statusText)
  }
  if (body !== lensBody) {
    lensBody = body
    await glasses.setBody(body)
  }
  ui.previewLens(statusText, body)
}

function lensHeadline(extra?: string): string {
  return lensStatus([modeInfo(settings.mode).tag, extra])
}

/**
 * The explanation is one overflowing body (1.0.5), so Even G2 scrolls it itself
 * on a temple swipe: there is no page to turn and no page indicator.
 */
async function showAnswerLens(): Promise<void> {
  await paintLens(lensHeadline('쓸기: 스크롤'), answerLensText)
  // Looking at the explanation (and every swipe that scrolls it) restarts the
  // countdown to an empty lens.
  if (lastShown) armAutoClear()
}

async function showIdleLens(): Promise<void> {
  answerLensText = ''
  await paintLens(lensStatus([modeInfo(settings.mode).tag]), EMPTY_LENS)
}

function setAnswerText(entry: GuideEntry): void {
  answerLensText = buildFullLensText(buildLensDoc(entry), lensGeo)
}

/**
 * A temple tap (or a swipe) with an explanation on the lens keeps it up for
 * another full countdown instead of turning a page (there is only the one
 * scrollable body).
 */
function keepLensUp(): void {
  // The relay wait owns the lens with its own two-minute window: a swipe there
  // must not start the auto-clear countdown on top of it.
  if (!lastShown || relayTimer) return
  armAutoClear()
}

// ── Voice ─────────────────────────────────────────────────────────────────
function watchVoice(): void {
  if (voiceTimer) return
  voiceTimer = setInterval(() => {
    const speaking = isSpeaking()
    ui.setTtsBusy(speaking)
    if (!speaking && voiceTimer) {
      clearInterval(voiceTimer)
      voiceTimer = null
    }
  }, 500)
}

function speakNarration(entry: GuideEntry, force = false): void {
  if (!entry.narration.trim()) return
  if (!force && !settings.ttsOn) return
  if (speechAvailable()) {
    if (!speak(entry.narration, settings.ttsRate)) {
      ui.showTtsTest('소리를 재생하지 못했습니다. 휴대폰 음량을 확인하세요.', false)
      return
    }
    ui.setTtsBusy(true)
    watchVoice()
    return
  }
  // This WebView has no speech engine (Even app). MacroDroid can still speak
  // with the phone's own voice, so the line goes out through the webhook.
  void speakThroughWebhook(entry.narration)
}

// ── MacroDroid reading ─────────────────────────────────────────────────────
// The webhook hands the line to MacroDroid, which speaks with the phone's own
// voice. Nothing comes back from it, so “reading” is estimated from the length
// of the line (the same rule the local engine's watchdog uses) and ended early
// by 정지, which posts __STOP__ to the same address.
/** True while MacroDroid is (probably) still reading the line we handed over. */
let webhookSpeaking = false
let webhookTimer: ReturnType<typeof setTimeout> | null = null
/** No line needs credit for longer than this, however slowly it is read. */
const WEBHOOK_READ_MAX_MS = 90_000
/** Bumped by every 정지, so a line still in flight can be cancelled on arrival. */
let voiceEpoch = 0

function clearWebhookTimer(): void {
  if (webhookTimer) clearTimeout(webhookTimer)
  webhookTimer = null
}

function markWebhookSpeaking(text: string): void {
  clearWebhookTimer()
  webhookSpeaking = true
  const ms =
    Math.min(WEBHOOK_READ_MAX_MS, Math.max(4000, text.length * 130)) / settings.ttsRate + 2000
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
    ui.showTtsTest(result.message ?? 'MacroDroid 웹훅을 부르지 못했습니다.', false)
    return
  }
  // 정지 was pressed while the request was in flight: the line must not start
  // playing after the wearer already stopped it.
  if (epoch !== voiceEpoch) {
    void sendStopWebhook(hook)
    return
  }
  markWebhookSpeaking(text)
}

/**
 * Stops the voice.
 *
 * A line MacroDroid is reading lives in the phone, not here, so the only way to
 * cut it is to post __STOP__ back to the webhook — 정지 now works in the Even
 * WebView, where 1.0.3 left the button disabled. `keepWebhook` is for leaving
 * the screen: that speech should carry on in the wearer's ear with the phone in
 * a pocket, which is what the webhook is for.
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

// ── Explaining one photo ──────────────────────────────────────────────────
/** Explains one photo; true only when the lens actually got an explanation. */
async function analyze(dataUrl: string): Promise<boolean> {
  if (busy) return false
  busy = true
  // A new photo replaces whatever the lens had, so the old countdown is void,
  // and a phone that is taking a photo does not need the relay room open.
  autoClear.cancel()
  if (relayTimer) stopRelayWait()
  stopVoice()
  ui.showShot(dataUrl)
  ui.setShutterBusy(true)
  ui.setStatus('busy', '해설 만드는 중…')
  ui.setCaptureStatus('해설 중…', 'busy')
  await paintLens(lensStatus([modeInfo(settings.mode).tag, '찾는 중']), '이 사진을 보고 있습니다…')
  try {
    const result = await explainPhoto(dataUrl, settings)
    const entry: GuideEntry = {
      id: newEntryId(),
      at: Date.now(),
      mode: settings.mode,
      title: result.title,
      summary: result.summary,
      detail: result.detail,
      narration: result.narration,
      photo: dataUrl,
      provider: result.provider,
    }
    history.add(entry)
    ui.renderHistory(history.list())
    ui.showResult(entry)
    setAnswerText(entry)
    lastShown = entry
    await showAnswerLens()
    ui.setCaptureStatus('완료', 'ok')
    ui.setCaptureNote(
      !speechAvailable()
        ? normalizeWebhookUrl(settings.ttsWebhookUrl)
          ? '안경에 해설이 떴습니다. 해설은 MacroDroid 웹훅으로 이어폰에 읽어 줍니다. 안경테를 위아래로 쓸면 이어서 볼 수 있습니다.'
          : '안경에 해설이 떴습니다. 이 화면에서는 음성 읽기가 지원되지 않아 해설을 폰 텍스트와 안경으로 보여 드립니다. 안경테를 위아래로 쓸면 이어서 볼 수 있습니다.'
        : settings.ttsOn
          ? '안경에 해설이 떴습니다. 이어폰으로 해설을 읽습니다. 안경테를 위아래로 쓸면 이어서 볼 수 있습니다.'
          : '안경에 해설이 떴습니다. “해설 자동 읽기”를 켜면 이어폰으로 들을 수 있습니다.',
    )
    ui.setStatus('ok', `완료 · ${result.provider === 'groq' ? 'Groq' : 'Gemini'} · ${modeInfo(settings.mode).tag}`)
    speakNarration(entry)
    return true
  } catch (err) {
    const message = err instanceof Error ? err.message : '해설을 만들지 못했습니다.'
    ui.setStatus('error', message)
    ui.setCaptureStatus('실패', 'error')
    ui.setCaptureNote(message, 'error')
    await paintLens(lensStatus([modeInfo(settings.mode).tag, '해설 실패']), '휴대폰 화면을 확인하세요.')
    return false
  } finally {
    busy = false
    ui.setShutterBusy(false)
  }
}

// ── Camera ────────────────────────────────────────────────────────────────
async function openLive(): Promise<void> {
  if (liveOn) return
  // The lens is about to show a live camera, not a waiting room.
  if (relayTimer) stopRelayWait()
  if (!liveCameraSupported()) {
    ui.setCaptureNote(
      '이 화면에서는 라이브 카메라를 쓸 수 없습니다. “🖼️ 앨범에서 고르기”로 사진을 골라 해설하거나 “📷 사진 찍어 해설” 버튼을 쓰세요.',
      'error',
    )
    ui.setCaptureStatus('사진 버튼 사용', 'idle')
    return
  }
  ui.setCaptureStatus('카메라 여는 중…', 'busy')
  const video = document.querySelector('#live-video') as HTMLVideoElement
  const started = await startLiveCamera(video)
  if (!started.ok) {
    liveOn = false
    ui.showLive(false)
    ui.setCaptureStatus('라이브 불가', 'error')
    ui.setCaptureNote(started.error, 'error')
    return
  }
  camera = started.camera
  liveOn = true
  ui.showLive(
    true,
    '폰을 찍을 곳으로 향하게 하고, 안경 다리(또는 R1 링)를 톡 누르면 바로 찍힙니다. 화면의 셔터 버튼도 됩니다.',
  )
  ui.setCaptureStatus('카메라 켜짐', 'ok')
}

function closeLive(): void {
  camera?.stop()
  camera = null
  liveOn = false
  ui.showLive(false)
  // A relay wait owns the capture card while it is open: closing the live
  // camera (which happens when the screen goes off) must not wipe its note.
  if (!busy && !relayTimer) ui.setCaptureStatus('대기', 'idle')
}

async function shoot(): Promise<void> {
  if (!liveOn || busy) return
  let dataUrl: string
  try {
    const video = document.querySelector('#live-video') as HTMLVideoElement
    dataUrl = frameToDataUrl(video)
  } catch (err) {
    ui.setCaptureNote(err instanceof Error ? err.message : '사진을 찍지 못했습니다.', 'error')
    return
  }
  await analyze(dataUrl)
}

// ── Relay: 잠금 없이 사진 받기 ─────────────────────────────────────────────
// The phone may be locked in a pocket; MacroDroid watches the room and uploads
// a photo. This side only opens the room, watches it, and explains what lands.
let relayTimer: ReturnType<typeof setInterval> | null = null
let relayDeadline = 0
let relayPolling = false
let relayPollStartedAt = 0
/** Longest a poll may hang before the next check is allowed anyway. */
const RELAY_POLL_STALE_MS = 6000

function relayConfigured(): boolean {
  return !!normalizeRelayUrl(settings.relayUrl) && isValidToken(settings.relayToken)
}

function stopRelayWait(note?: string, kind?: 'ok' | 'error'): void {
  const wasOpen = relayTimer !== null
  if (relayTimer) clearInterval(relayTimer)
  relayTimer = null
  relayDeadline = 0
  relayPolling = false
  ui.setRelayWaiting(false)
  // Closing the room matters as much as opening it: an armed room lets
  // MacroDroid take a photo for nobody, which would be explained later as if
  // it were new. Fire and forget — the note below is about the phone, not this.
  if (wasOpen) void disarmRelay(settings.relayUrl, settings.relayToken)
  if (note) {
    ui.setCaptureStatus('대기', kind === 'error' ? 'error' : 'idle')
    ui.setCaptureNote(note, kind)
  }
}

/** What the lens says while the phone is in a pocket and the room is open. */
async function paintRelayWait(extra?: string): Promise<void> {
  await paintLens(
    lensStatus([modeInfo(settings.mode).tag, '중계 대기', extra]),
    '사진을 기다립니다.',
  )
}

async function restoreLens(): Promise<void> {
  if (lastShown) {
    setAnswerText(lastShown)
    await showAnswerLens()
  } else {
    await showIdleLens()
  }
}

async function startRelayWait(): Promise<void> {
  if (!relayConfigured()) {
    ui.setCaptureStatus('중계 미설정', 'error')
    ui.setCaptureNote('설정에서 중계 서버 주소와 토큰(6자 이상)을 먼저 넣어 주세요.', 'error')
    return
  }
  if (busy) return
  stopVoice()
  autoClear.cancel()
  ui.setCaptureStatus('중계 여는 중…', 'busy')
  ui.setCaptureNote('중계 서버에 2분짜리 사진 대기를 켜는 중입니다…')
  const armed = await armRelay(settings.relayUrl, settings.relayToken, RELAY_ARM_SECONDS)
  if (!armed.ok) {
    ui.setCaptureStatus('중계 실패', 'error')
    ui.setCaptureNote(armed.message ?? '중계 서버에 연결하지 못했습니다.', 'error')
    return
  }
  relayDeadline = Date.now() + RELAY_ARM_SECONDS * 1000
  ui.setRelayWaiting(true, RELAY_ARM_SECONDS * 1000)
  ui.setCaptureStatus('사진 기다리는 중', 'busy')
  ui.setCaptureNote(
    '폰을 잠그거나 카메라 앱으로 넘어가도 대기는 유지됩니다. 2분 안에 MacroDroid가 사진을 올리면 바로 해설합니다. 안경 다리를 톡 누르면 2분 더 기다립니다.',
  )
  await paintRelayWait()
  // While the window is open the lens itself says so: the phone may be locked.
  if (relayTimer) clearInterval(relayTimer)
  relayTimer = setInterval(() => void pollRelayOnce(), RELAY_POLL_MS)
  void pollRelayOnce()
}

/** A temple tap while the room is open buys another two minutes. */
async function extendRelayWait(): Promise<void> {
  const armed = await armRelay(settings.relayUrl, settings.relayToken, RELAY_ARM_SECONDS)
  if (!armed.ok) {
    stopRelayWait('중계 서버에 다시 연결하지 못했습니다. 인터넷을 확인하세요.', 'error')
    return
  }
  relayDeadline = Date.now() + RELAY_ARM_SECONDS * 1000
  ui.setRelayWaiting(true, RELAY_ARM_SECONDS * 1000)
  ui.setCaptureNote('2분 더 기다립니다. 폰을 잠가 두어도 됩니다.')
  await paintRelayWait(remainingTag(relayDeadline))
}

async function pollRelayOnce(): Promise<void> {
  if (busy) return
  // A fetch left hanging by a suspended WebView must not block the check that
  // runs the moment the phone comes back.
  if (relayPolling && Date.now() - relayPollStartedAt < RELAY_POLL_STALE_MS) return
  relayPolling = true
  relayPollStartedAt = Date.now()
  try {
    const status = await pollRelay(settings.relayUrl, settings.relayToken)
    if (!status.ok) {
      // One lost poll is not the end: the phone may blink offline for a moment.
      if (Date.now() >= relayDeadline) {
        stopRelayWait('중계 서버에 연결하지 못했습니다. 인터넷과 주소를 확인하세요.', 'error')
      }
      return
    }
    if (status.hasPhoto) {
      const photo = await fetchRelayPhoto(settings.relayUrl, settings.relayToken)
      if (!photo.ok) {
        // The upload may still be finishing: the window stays open.
        ui.setRelayWaiting(true, Math.max(0, relayDeadline - Date.now()))
        return
      }
      stopRelayWait()
      let dataUrl = photo.dataUrl ?? ''
      if (!dataUrl && photo.blob) {
        try {
          dataUrl = await photoToDataUrl(photo.blob)
        } catch {
          dataUrl = ''
        }
      }
      if (!dataUrl) {
        ui.setCaptureStatus('사진 열기 실패', 'error')
        ui.setCaptureNote('중계로 사진이 왔지만 열지 못했습니다. 다시 시도해 주세요.', 'error')
        return
      }
      // The phone's own note is only replaced when the explanation arrived:
      // a failed one already said what went wrong.
      if (await analyze(dataUrl)) {
        ui.setCaptureNote('중계로 받은 사진을 해설했습니다. 안경테를 위아래로 쓸면 이어서 볼 수 있습니다.', 'ok')
      }
      return
    }
    if (!status.armed && Date.now() >= relayDeadline) {
      stopRelayWait('시간 안에 사진이 오지 않았습니다. “📡 잠금없이 사진 받기”를 다시 눌러 주세요.', 'error')
      await paintLens(lensStatus([modeInfo(settings.mode).tag, '중계 끝']), '폰에서 다시 눌러 주세요.')
      return
    }
    await paintRelayWait(remainingTag(relayDeadline))
  } finally {
    relayPolling = false
  }
}

function remainingTag(deadline: number): string {
  const sec = Math.max(0, Math.ceil((deadline - Date.now()) / 1000))
  // The lens says roughly how long is left, not every second: one BLE write
  // per 15 seconds is enough for a countdown in the corner of the eye.
  const rounded = Math.ceil(sec / 15) * 15
  const mm = Math.floor(rounded / 60)
  const ss = String(rounded % 60).padStart(2, '0')
  return `${mm}:${ss}`
}

// ── Leaving and returning to the screen ───────────────────────────────────
/**
 * The phone left this screen: the wearer locked it, or double-pressed the side
 * button to open the Galaxy camera. That is exactly the moment MacroDroid has
 * to find the room open, so the relay wait survives this — disarming here was
 * the 1.0.2 bug that made every locked/camera shot answer "0".
 *
 * Only what cannot survive a pause is stopped: the voice, the live camera (the
 * WebView drops its stream anyway) and the lens auto-clear countdown. The room
 * still closes on an explicit cancel, on a local photo, or when its two
 * minutes run out.
 */
function onScreenHidden(): void {
  // MacroDroid speaks through the phone itself, so a locked screen does not cut
  // its line: the wearer is listening with the phone in a pocket.
  stopVoice(true)
  closeLive()
  autoClear.cancel()
}

/** Back on screen: a photo may have landed while the phone was away. */
function onScreenShown(): void {
  // Ask the room at once instead of waiting for the next 1.5 s tick, so a shot
  // taken with the screen off or in the camera app appears immediately.
  if (relayTimer) void pollRelayOnce()
  // Coming back with a stale “사진을 기다립니다” on the lens would lie.
  else if (!liveOn) void restoreLens()
}

// ── Glasses input ─────────────────────────────────────────────────────────
glasses.onInput((input) => {
  if (input === 'tap') {
    // While the room is open the temple buys more time: the phone is in the
    // pocket and this is the only control left.
    if (relayTimer) void extendRelayWait()
    // While the camera is live the temple is the shutter (that is the point of
    // the live route); otherwise it keeps the explanation up for another full
    // countdown — the body scrolls, so there is no page to turn (1.0.5).
    else if (liveOn) void shoot()
    else keepLensUp()
  } else if (input === 'doubleTap') {
    // Double tap is 정지 (1.0.4, at the wearer's request): the narration is in
    // the earphones and the phone is out of reach, so one gesture cuts it —
    // locally, or by posting __STOP__ to MacroDroid in the Even app. It used to
    // read the last line again; that is now the phone's 다시 듣기 button.
    // A single tap still works as its own event (CLICK_EVENT vs
    // DOUBLE_CLICK_EVENT), so nothing is swallowed here.
    stopVoice()
  } else if (input === 'scrollUp' || input === 'scrollDown') {
    // A temple swipe (or the R1 ring) scrolls the overflowing body inside the
    // glasses firmware (1.0.5); the lens is already showing it. The event only
    // says the wearer is reading — and that they are at the top or the bottom —
    // so the countdown to an empty lens starts over without a repaint that
    // would jump the scroll position back to the start.
    keepLensUp()
  } else if (input === 'foregroundExit') {
    onScreenHidden()
  } else if (input === 'foregroundEnter') {
    onScreenShown()
  }
})

// The Even app reports foreground changes on the glasses bridge; a browser
// preview (and some Android WebViews) only fire visibilitychange. Either route
// ends in the same two handlers.
if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') onScreenHidden()
    else onScreenShown()
  })
}

// ── UI wiring ─────────────────────────────────────────────────────────────
function applySettings(next: Settings, note?: string): void {
  const before = settings
  settings = next
  persist(settings)
  ui.syncSettings(settings)
  ui.setStatus('idle', `준비됨 · ${modeInfo(settings.mode).tag} · ${engineLabel(settings)}`)
  if (note) ui.setCaptureNote(note)
  // A changed countdown applies to what is already on the lens.
  if (before.autoClearSec !== settings.autoClearSec && lastShown && !busy) {
    if (settings.autoClearSec > 0) armAutoClear()
    else autoClear.cancel()
  }
  // Turning the relay off while it waits closes the room.
  if (relayTimer && !relayConfigured()) stopRelayWait()
}

ui.mountUi(settings, glasses.isReal, {
  onMode: (mode) => {
    applySettings({ ...settings, mode })
    if (!busy) void (lastShown ? showAnswerLens() : showIdleLens())
  },
  onPrefs: (patch) => {
    applySettings({ ...settings, ...patch })
    if (patch.ttsOn === false) stopVoice()
  },
  onPhoto: (dataUrl) => {
    void analyze(dataUrl)
  },
  onLive: (on) => {
    if (on) void openLive()
    else closeLive()
  },
  onShutter: () => void shoot(),
  onReplay: () => {
    const latest = history.latest()
    if (latest) speakNarration(latest, true)
  },
  onStop: () => stopVoice(),
  onTtsTest: () => {
    if (!speechAvailable()) {
      if (!normalizeWebhookUrl(settings.ttsWebhookUrl)) {
        ui.showTtsTest(NO_SPEECH_TEXT, false)
        return
      }
      ui.showTtsTest('MacroDroid 웹훅으로 소리 테스트를 보냈습니다. 2~3초 뒤 이어폰에서 들리는지 확인하세요.', true)
      void speakThroughWebhook(TTS_SAMPLE)
      return
    }
    const r = testSpeak(settings.ttsRate)
    ui.showTtsTest(r.message, r.ok)
    if (r.ok) watchVoice()
  },
  onHistory: (entry) => {
    ui.showResult(entry)
    setAnswerText(entry)
    lastShown = entry
    void showAnswerLens()
    ui.setStatus('ok', `${modeInfo(entry.mode).tag} · ${entry.provider === 'groq' ? 'Groq' : 'Gemini'}`)
  },
  onClearHistory: () => {
    stopVoice()
    autoClear.cancel()
    lastShown = null
    history.clear()
    ui.renderHistory([])
    ui.clearResult()
    void showIdleLens()
  },
  onClearLens: () => {
    // Only the glasses go quiet; the narration and 지난 해설 stay as they are.
    void clearLensToIdle()
  },
  onRelay: (on) => {
    if (on) void startRelayWait()
    else {
      stopRelayWait('중계 대기를 그쳤습니다. 폰 카메라로 찍어도 됩니다.')
      void restoreLens()
    }
  },
  onRelayCheck: (url, token) => {
    if (!normalizeRelayUrl(url)) {
      ui.showRelayCheck('중계 서버 주소를 확인해 주세요. 예: https://txdenton.vercel.app', 'error')
      return
    }
    ui.showRelayCheck('확인 중…', 'busy')
    checkRelay(url)
      .then((r) => {
        const message = r.message ?? (r.ok ? '연결됨' : '연결하지 못했습니다.')
        if (!r.ok) {
          ui.showRelayCheck(message, 'error')
          return
        }
        // The address can be reached before the room name exists; say which
        // half is still missing instead of failing the whole check.
        if (!isValidToken(token)) {
          ui.showRelayCheck(`${message} · 토큰(6자 이상)을 넣어야 사진을 받을 수 있습니다.`, 'error')
          return
        }
        ui.showRelayCheck(message, 'ok')
      })
      .catch((e: unknown) =>
        ui.showRelayCheck(e instanceof Error ? e.message : '중계 서버를 확인하지 못했습니다.', 'error'),
      )
  },
  onSave: (next) => {
    // The saved form passes the same validation as a stored setting (relay
    // address and webhook trimmed, countdown on one of the five choices).
    const clean = parseSettings(JSON.stringify(next))
    applySettings(clean, hasKey(clean) ? '저장했습니다. 이제 무엇이든 찍어 보세요.' : '키를 넣어야 해설이 됩니다.')
  },
  onCheckKey: (provider: GuideProvider, key: string) => {
    if (!key) {
      ui.showKeyCheck(provider, '키를 입력하세요.', 'error')
      return
    }
    ui.showKeyCheck(provider, '확인 중…', 'busy')
    checkKey(provider, key)
      .then((r) => {
        ui.showKeyCheck(provider, r.message, r.ok ? 'ok' : 'error')
        // Keep the model the account actually offers: if Groq retired the saved
        // one, the next photo would otherwise spend a request rediscovering it.
        const found = r.ok ? r.model : undefined
        if (found && found !== settings.groqModel) applySettings({ ...settings, groqModel: found })
      })
      .catch((e: unknown) => {
        ui.showKeyCheck(provider, e instanceof Error ? e.message : '확인하지 못했습니다.', 'error')
      })
  },
})

async function start(): Promise<void> {
  const created = await glasses.createPage(
    lensStatus(['AI 도슨트', modeInfo(settings.mode).tag]),
    EMPTY_LENS,
  )
  if (!created) ui.setStatus('error', '안경 화면을 만들지 못했습니다. 안경 연결을 확인하세요.')
  lensStatusText = lensStatus(['AI 도슨트', modeInfo(settings.mode).tag])
  lensBody = EMPTY_LENS
  ui.previewLens(lensStatusText, lensBody)

  ui.renderHistory([])
  ui.setTtsBusy(false)
  ui.setCaptureStatus('대기', 'idle')
  if (!hasKey(settings)) {
    ui.setStatus('idle', 'API 키를 넣어 주세요')
    ui.setCaptureNote(
      '해설을 만들려면 Groq 또는 Gemini 무료 키가 필요합니다. 아래 “설정 · API 키 · 중계 서버”를 열어 넣어 주세요.',
      'error',
    )
    const box = document.querySelector('#settings-box') as HTMLDetailsElement | null
    if (box) box.open = true
  } else {
    ui.setStatus('idle', `찍어 보세요 · ${modeInfo(settings.mode).tag} · ${engineLabel(settings)}`)
  }
  ui.setModeButtons(settings.mode)

  if (settings.capture === 'live') await openLive()
}

await start()
