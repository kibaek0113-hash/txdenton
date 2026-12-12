import './styles.css'
import { startLiveCamera, liveCameraSupported, type LiveCamera } from './camera'
import { bodyGeometry, connectGlasses } from './glasses'
import { GuideHistory, newEntryId, type GuideEntry } from './history'
import { EMPTY_LENS, buildLensDoc, lensPages, lensStatus, pageTag, pageText } from './lens'
import { modeInfo } from './modes'
import { frameToDataUrl } from './photo'
import {
  SETTINGS_KEY,
  engineLabel,
  hasKey,
  parseSettings,
  type Settings,
} from './settings'
import { isSpeaking, speak, speechAvailable, stopSpeaking, testSpeak } from './tts'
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

let pages: string[] = [EMPTY_LENS]
let pageIndex = 0
let lensStatusText = ''
let lensBody = ''
let busy = false
let camera: LiveCamera | null = null
let liveOn = false
let voiceTimer: ReturnType<typeof setInterval> | null = null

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
  return lensStatus([modeInfo(settings.mode).tag, pageTag(pageIndex, pages.length), extra])
}

async function showPage(): Promise<void> {
  await paintLens(lensHeadline(), pageText(pages, pageIndex))
}

async function showIdleLens(): Promise<void> {
  await paintLens(lensStatus([modeInfo(settings.mode).tag]), EMPTY_LENS)
}

function setPages(entry: GuideEntry): void {
  const doc = buildLensDoc(entry)
  pages = lensPages(doc, lensGeo)
  pageIndex = 0
}

async function nextPage(): Promise<void> {
  if (pages.length <= 1) return
  pageIndex = (pageIndex + 1) % pages.length
  await showPage()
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
  if (!speechAvailable() || !entry.narration) return
  if (!force && !settings.ttsOn) return
  if (!speak(entry.narration, settings.ttsRate)) {
    ui.showTtsTest('소리를 재생하지 못했습니다. 휴대폰 음량을 확인하세요.', false)
    return
  }
  ui.setTtsBusy(true)
  watchVoice()
}

function stopVoice(): void {
  stopSpeaking()
  if (voiceTimer) {
    clearInterval(voiceTimer)
    voiceTimer = null
  }
  ui.setTtsBusy(false)
}

// ── Explaining one photo ──────────────────────────────────────────────────
async function analyze(dataUrl: string): Promise<void> {
  if (busy) return
  busy = true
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
    setPages(entry)
    await showPage()
    ui.setCaptureStatus('완료', 'ok')
    ui.setCaptureNote(
      !speechAvailable()
        ? '안경에 요약이 떴습니다. 이 화면에서는 음성 읽기가 지원되지 않아 해설을 폰 텍스트와 안경으로 보여 드립니다. 안경 다리를 톡 누르면 다음 장입니다.'
        : settings.ttsOn
          ? '안경에 요약이 떴습니다. 이어폰으로 해설을 읽습니다. 안경 다리를 톡 누르면 다음 장입니다.'
          : '안경에 요약이 떴습니다. “해설 자동 읽기”를 켜면 이어폰으로 들을 수 있습니다.',
    )
    ui.setStatus('ok', `완료 · ${result.provider === 'groq' ? 'Groq' : 'Gemini'} · ${modeInfo(settings.mode).tag}`)
    speakNarration(entry)
  } catch (err) {
    const message = err instanceof Error ? err.message : '해설을 만들지 못했습니다.'
    ui.setStatus('error', message)
    ui.setCaptureStatus('실패', 'error')
    ui.setCaptureNote(message, 'error')
    await paintLens(lensStatus([modeInfo(settings.mode).tag, '해설 실패']), '휴대폰 화면을 확인하세요.')
  } finally {
    busy = false
    ui.setShutterBusy(false)
  }
}

// ── Camera ────────────────────────────────────────────────────────────────
async function openLive(): Promise<void> {
  if (liveOn) return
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
  if (!busy) ui.setCaptureStatus('대기', 'idle')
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

// ── Glasses input ─────────────────────────────────────────────────────────
glasses.onInput((input) => {
  if (input === 'tap') {
    // While the camera is live the temple is the shutter (that is the point of
    // the live route); otherwise it turns the lens page.
    if (liveOn) void shoot()
    else void nextPage()
  } else if (input === 'doubleTap') {
    const latest = history.latest()
    if (latest) speakNarration(latest, true)
  } else if (input === 'foregroundExit') {
    stopVoice()
    closeLive()
  }
})

// ── UI wiring ─────────────────────────────────────────────────────────────
function applySettings(next: Settings, note?: string): void {
  settings = next
  persist(settings)
  ui.syncSettings(settings)
  ui.setStatus('idle', `준비됨 · ${modeInfo(settings.mode).tag} · ${engineLabel(settings)}`)
  if (note) ui.setCaptureNote(note)
}

ui.mountUi(settings, glasses.isReal, {
  onMode: (mode) => {
    applySettings({ ...settings, mode })
    if (!busy) void (history.latest() ? showPage() : showIdleLens())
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
    const r = testSpeak(settings.ttsRate)
    ui.showTtsTest(r.message, r.ok)
    if (r.ok) watchVoice()
  },
  onHistory: (entry) => {
    ui.showResult(entry)
    setPages(entry)
    void showPage()
    ui.setStatus('ok', `${modeInfo(entry.mode).tag} · ${entry.provider === 'groq' ? 'Groq' : 'Gemini'}`)
  },
  onClearHistory: () => {
    stopVoice()
    history.clear()
    ui.renderHistory([])
    ui.clearResult()
    pages = [EMPTY_LENS]
    pageIndex = 0
    void showIdleLens()
  },
  onSave: (next) => {
    applySettings(next, hasKey(next) ? '저장했습니다. 이제 무엇이든 찍어 보세요.' : '키를 넣어야 해설이 됩니다.')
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
      '해설을 만들려면 Groq 또는 Gemini 무료 키가 필요합니다. 아래 “설정 · API 키와 해설 엔진”을 열어 넣어 주세요.',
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
