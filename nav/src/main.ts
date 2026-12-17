// Even Navi 1.1.1 의 두뇌: 위치 · 목적지 · 경로 · 안경 HUD · 그림 칸 · 이어폰 안내.
//
//   위치(GPS + MacroDroid 중계)
//        │ 12초마다 / 걸을 때마다
//        ▼
//   구간 자동 전환(haversine)  ──▶  안경 세 글자 칸 HUD
//        │                          (목적지·남은 거리 / 아이콘·회전 / 그다음 회전·조작)
//        │
//   폰 나침반(deviceorientationabsolute) ──▶ 안경 그림 칸(200×144)
//        │                          내가 보는 방향이 위(heading-up)인 미니 지도
//        │                          + 다음 회전 큰 화살표 + N
//        ▼
//   회전 120m 전 ──▶ 이어폰 한 마디(MacroDroid 웹훅 또는 폰 음성)
//
// 톡: 안내 시작(경로가 있으면) 또는 위치 갱신 / 두 번 톡: 안내 중지 /
// 쓸기: 다음·이전 구간 미리보기.

import './styles.css'
import { connectGlasses, MAP_H, MAP_W } from './glasses'
import { hudTexts, startLine, STOP_LINE, type HudInput } from './hud'
import { angleDelta, HeadingTracker, pickHeading } from './heading'
import { bearingAhead, buildSketch, type SketchModel } from './minimap'
import { LocationMonitor, isFresh, type GeoFix } from './location'
import {
  advance,
  announceRadius,
  announceText,
  initialProgress,
  mapLinks,
  nextStep,
  parseRoute,
  remaining,
  routeUrl,
  type Route,
  type RouteProgress,
  type TravelMode,
} from './route'
import { searchPlaces } from './geocode'
import {
  AI_APP_SETTINGS_KEY,
  SETTINGS_KEY,
  adoptAiToken,
  parseSettings,
  splitLocationInput,
  usesGps,
  usesRelay,
  type Settings,
} from './settings'
import { PlaceStore, parseLastFix, saveLastFix, LAST_FIX_KEY, type SavedPlace } from './storage'
import * as ui from './ui'
import { normalizeWebhookUrl, sendSpeech, sendStopWebhook } from './webhook'
import { speak, speechAvailable, stopSpeaking } from './tts'
import { ageText, haversine } from './geo'

const glasses = await connectGlasses()

function readBrowserStorage(): string {
  try {
    return localStorage.getItem(SETTINGS_KEY) ?? ''
  } catch {
    return ''
  }
}

async function loadSettings(): Promise<Settings> {
  const fromBridge = await glasses.getItem(SETTINGS_KEY)
  const base = parseSettings(fromBridge || readBrowserStorage())
  // 안경 앱끼리 저장소를 같이 쓴다면 Even AI Voice 에 이미 있는 위치 토큰을 그대로.
  if (base.locationToken) return base
  const adopted =
    adoptAiToken(await glasses.getItem(AI_APP_SETTINGS_KEY), base) ??
    adoptAiToken(readBrowserKey(AI_APP_SETTINGS_KEY), base)
  return adopted ?? base
}

function readBrowserKey(key: string): string {
  try {
    return localStorage.getItem(key) ?? ''
  } catch {
    return ''
  }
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
const store = new PlaceStore(glasses)
await store.load()
/** GPS 도 중계도 없을 때 "주변"을 찾기 위한 마지막 좌표(검색 정렬에만 쓴다). */
let lastKnown = parseLastFix((await glasses.getItem(LAST_FIX_KEY)) || readBrowserKey(LAST_FIX_KEY))

const geo = ui.lensGeometry()

// ── 상태 ─────────────────────────────────────────────────────────────────
let fix: GeoFix | null = null
let monitor: LocationMonitor | null = null
let route: Route | null = null
let progress: RouteProgress = initialProgress()
let navigating = false
let arrived = false
/** 미리보기 중인 구간(0부터, progress.index 와 같은 공간). null 이면 지금 구간. */
let preview: number | null = null
/** 같은 회전을 두 번 읽지 않기 위한 표시. */
let announcedAt = -1
let hudShown = false
let paintAt = 0
let paintTimer: ReturnType<typeof setTimeout> | null = null
let destination: SavedPlace | null = null
let searching = false
/** 목적지는 골랐는데 위치가 없어 경로를 못 만든 상태 — 첫 좌표가 오면 한 번 더 시도한다. */
let awaitingRoute = false
/** 경로를 받는 중 — 안경에는 옛 경로 대신 이 사실을 적는다. */
let routePending = false
/** 새 요청이 옛 응답에 지지 않게 하는 번호(모드를 빠르게 바꿀 때). */
let routeSeq = 0
/** 위치를 새로 읽는 중인가(톡 연타로 요청이 쌓이지 않게). */
let refreshing = false
let firstFix = true

const PAINT_MIN_GAP_MS = 800

// ── 그림 칸(미니 지도·나침반) ─────────────────────────────────────────────────
// 나침반은 폰이 들려 준 방위를 쓴다. 없으면 GPS 이동 방향, 그것도 없으면 경로가
// 뻗은 방위 — 그래서 걸을 때는 언제나 "내가 보는 쪽이 위"가 된다.
const headingTracker = new HeadingTracker()
headingTracker.start()

/** 그림은 1초에 한 번까지만 보낸다(BLE 로 그림 한 장이 100ms 넘게 걸린다). */
export const MAP_MIN_GAP_MS = 1100
/** 방위가 이만큼 돌면 다시 그린다. */
export const MAP_TURN_DEG = 10
/** 이만큼 걸으면 다시 그린다. */
export const MAP_MOVE_M = 8

let mapAt = 0
let mapHeading: number | null = null
let mapKey = ''
let mapFix: { lat: number; lon: number } | null = null
let mapSending = false

/** 지금 안경 그림 칸에 그릴 재료. */
function sketchFor(): SketchModel {
  const mode: TravelMode = route?.mode ?? settings.mode
  const input = hudInput()
  const step = input.step
  const turn =
    step && step.kind !== 'depart' && step.kind !== 'arrive' ? { at: step.location, kind: step.kind } : null
  const routeBearing = route && fix ? bearingAhead(route.points, fix, 25) : null
  const gpsHeading = fix && typeof fix.heading === 'number' ? fix.heading : null
  return buildSketch({
    points: route?.points ?? [],
    here: fix,
    heading: pickHeading(headingTracker.heading(), gpsHeading, routeBearing),
    turn,
    ...(route ? { destination: route.destination } : {}),
    arrived,
    mode,
    aspect: MAP_W / MAP_H,
  })
}

/** 이번에 그림을 새로 보낼 이유가 있는가(없으면 BLE 를 아낀다). */
function shouldSendMap(sketch: SketchModel, key: string, force: boolean): boolean {
  if (force) return true
  if (key !== mapKey) return true
  // 나침반이 돌면 위치가 그대로여도 다시 그린다.
  if (sketch.northKnown && (mapHeading === null || angleDelta(sketch.heading, mapHeading) >= MAP_TURN_DEG)) {
    return true
  }
  // 위치가 오면 8m 이상 걸었을 때만.
  if (fix) return !mapFix || haversine(mapFix, fix) >= MAP_MOVE_M
  // 위치를 잃었으면 한 번은 그 사실을 그린다.
  return mapFix !== null
}

async function paintMap(force = false): Promise<void> {
  if (mapSending) return
  const now = Date.now()
  if (!force && now - mapAt < MAP_MIN_GAP_MS) return
  const sketch = sketchFor()
  const key = route ? `${route.mode}:${progress.index}/${route.steps.length}` : 'none'
  if (!shouldSendMap(sketch, key, force)) return
  mapAt = now
  mapKey = key
  mapHeading = sketch.northKnown ? sketch.heading : null
  mapFix = fix ? { lat: fix.lat, lon: fix.lon } : null
  mapSending = true
  try {
    await glasses.updateMap(sketch)
  } finally {
    mapSending = false
  }
}

// ── 안경에 그리기 ─────────────────────────────────────────────────────────
function hudInput(): HudInput {
  const mode: TravelMode = route?.mode ?? settings.mode
  const rem = route && fix ? remaining(route, progress, fix, mode) : null
  const stepCount = route ? Math.max(1, route.steps.length - 1) : 0
  const idx = Math.min(progress.index, Math.max(0, stepCount - 1))
  const upcoming = route ? (route.steps[idx + 1] ?? null) : null
  const after = route ? (route.steps[idx + 2] ?? null) : null
  const previewing = route !== null && preview !== null && preview !== idx
  const previewStep = previewing && route && preview !== null ? (route.steps[preview + 1] ?? upcoming) : null
  const toNext = rem ? rem.toTurn : 0
  const nextLegDistance = route ? (route.steps[idx + 1]?.distance ?? 0) : 0

  return {
    destination: route?.destination.name ?? destination?.name ?? '',
    mode,
    hasRoute: !!route,
    ...(routePending ? { routePending: true } : {}),
    navigating,
    arrived,
    remaining: rem,
    step: upcoming,
    next: after,
    nextDistance: toNext + nextLegDistance,
    stepNo: idx + 1,
    stepCount: stepCount || 1,
    preview: previewing ? preview : null,
    previewStep,
    ...(fix && !isFresh(fix) ? { locationNote: '위치가 오래됐어요. 톡으로 갱신' } : {}),
    ...(!fix && awaitingRoute ? { locationNote: '위치 없음 · 톡으로 갱신' } : {}),
  }
}

async function paint(force = false): Promise<void> {
  const now = Date.now()
  if (!force && now - paintAt < PAINT_MIN_GAP_MS) {
    if (!paintTimer) {
      paintTimer = setTimeout(() => {
        paintTimer = null
        void paint(true)
      }, PAINT_MIN_GAP_MS - (now - paintAt))
    }
    return
  }
  paintAt = now
  const texts = hudTexts(hudInput(), geo)
  if (!hudShown) {
    hudShown = await glasses.showHud(texts, sketchFor())
    if (hudShown) void paintMap(true)
    return
  }
  await glasses.updateHud(texts)
  void paintMap(force)
}

// ── 위치 ─────────────────────────────────────────────────────────────────
/** 마지막 좌표를 가끔 기억해 둔다(GPS 가 막힌 뒤 "주변"을 찾을 수 있게). */
function rememberFix(next: GeoFix): void {
  if (lastKnown && next.updatedAt - lastKnown.updatedAt < 60_000) return
  lastKnown = { lat: next.lat, lon: next.lon, updatedAt: next.updatedAt }
  void saveLastFix(glasses, lastKnown)
}

function startMonitor(): void {
  monitor?.stop()
  if (!usesGps(settings) && !usesRelay(settings)) {
    ui.showHere(null, '설정에서 위치 받기를 “폰 GPS 만” 또는 “자동”으로 바꿔 주세요.')
    return
  }
  monitor = new LocationMonitor({
    relayUrl: usesRelay(settings) ? settings.relayUrl : '',
    token: usesRelay(settings) ? settings.locationToken : '',
    geolocation: usesGps(settings) ? undefined : null,
    onRelay: (state) => {
      if (state === 'off') ui.setRelayNote('중계 미설정 — 폰 GPS 만 씁니다.')
      else if (state === 'empty') ui.setRelayNote('중계에 위치가 아직 없습니다(MacroDroid 매크로 확인).', 'error')
      else if (state === 'error') ui.setRelayNote('중계에 닿지 못했습니다.', 'error')
      else ui.setRelayNote('중계 연결됨', 'ok')
    },
    onFix: (next) => {
      fix = next
      rememberFix(next)
      ui.showHere(next)
      if (firstFix) {
        firstFix = false
        ui.setStatus('ok', '위치 확인됨 · 목적지를 검색하세요')
      }
      onFixTick(next)
    },
  })
  monitor.start()
}

function onFixTick(next: GeoFix): void {
  if (!route) {
    // 목적지를 골랐는데 위치가 없어 미뤄 둔 경로가 있으면 지금 만든다(한 번만).
    if (awaitingRoute && destination) {
      awaitingRoute = false
      void chooseDestination(destination)
      return
    }
    void paint()
    return
  }
  if (!navigating) {
    void paint()
    return
  }
  const updated = advance(route, progress, next, route.mode)
  progress = updated
  ui.setStepProgress(route, progress, preview)
  const rem = remaining(route, progress, next, route.mode)
  ui.setLive(rem.distance, rem.duration, true)

  if (progress.arrived && !arrived) {
    arrived = true
    navigating = false
    ui.setNavigating(false, true)
    ui.setStatus('ok', '목적지에 도착했습니다')
    speakLine('목적지에 도착했습니다.')
    void paint(true)
    return
  }

  const step = nextStep(route, progress.index)
  if (step && step.kind !== 'arrive' && step.kind !== 'depart') {
    const key = progress.index
    if (rem.toTurn <= announceRadius(route.mode) && announcedAt !== key) {
      announcedAt = key
      speakLine(announceText(step, rem.toTurn))
    }
  }
  void paint()
}

/** 한 마디를 이어폰으로: 폰 음성이 되면 폰이, 아니면 MacroDroid 가. */
function speakLine(text: string): void {
  if (!settings.voice) return
  const line = String(text ?? '').trim()
  if (!line) return
  if (speechAvailable()) {
    if (speak(line, settings.ttsRate)) return
  }
  const hook = normalizeWebhookUrl(settings.ttsWebhookUrl)
  if (hook) void sendSpeech(hook, line)
}

function silence(): void {
  stopSpeaking()
  const hook = normalizeWebhookUrl(settings.ttsWebhookUrl)
  if (hook && !speechAvailable()) void sendStopWebhook(hook)
}

// ── 목적지 · 경로 ─────────────────────────────────────────────────────────
async function doSearch(rawQuery: string): Promise<void> {
  if (searching) return
  searching = true
  const query = rawQuery.trim()
  settings = { ...settings, lastQuery: query }
  persist(settings)
  ui.showSearchNote('찾는 중…', 'ok')
  ui.setStatus('busy', `“${query}” 찾는 중…`)
  const result = await searchPlaces(query, { center: fix ?? lastKnown, relayUrl: settings.relayUrl })
  searching = false
  if (result.message) ui.showSearchNote(result.message, result.places.length ? 'ok' : 'error')
  else {
    const where = !fix && lastKnown ? ' · 마지막 위치 기준' : !fix ? ' · 위치 없이 찾음' : ''
    ui.showSearchNote(
      `${result.places.length}곳${result.queries.length > 1 ? ` · ${result.queries.slice(1).join(', ')} 로도 찾아봄` : ''}${result.relay ? '' : ' · 국내 상호 검색 응답 없음'}${result.nominatim ? '' : ' · Nominatim 응답 없음(Photon 결과만)'}${where}`,
      'ok',
    )
  }
  ui.renderResults(result.places, query)
  ui.setStatus(result.places.length ? 'ok' : 'error', result.places.length ? `${result.places.length}곳` : '찾지 못했습니다')
}

function toSaved(place: SavedPlace): SavedPlace {
  return { name: place.name, address: place.address || '', lat: place.lat, lon: place.lon }
}

async function chooseDestination(place: SavedPlace): Promise<void> {
  const seq = ++routeSeq
  destination = toSaved(place)
  ui.showSearchNote(`${place.name} — 경로를 만드는 중…`)
  ui.setStatus('busy', '경로 만드는 중…')
  navigating = false
  arrived = false
  preview = null
  announcedAt = -1
  route = null
  progress = initialProgress()
  awaitingRoute = false
  routePending = true
  const saved = toSaved(place)
  // 새 경로를 계산하는 동안 옛 카드(도보 42km · 8시간 46분)를 지운다.
  const links = mapLinks(saved, fix, settings.mode)
  ui.beginRoute(saved, links, '경로를 다시 계산하는 중…')
  void paint(true)
  ui.setPlaces({ favorites: store.favoriteList, recent: await store.addRecent(saved) })
  // 그사이 모드를 또 바꿔 더 새 요청이 생겼으면 이 요청의 결과는 버린다.
  if (seq !== routeSeq) return

  if (!fix) {
    routePending = false
    awaitingRoute = true
    ui.showDestination(saved, links)
    ui.showSearchNote('위치를 아직 받지 못해 경로를 만들 수 없습니다. 지도 앱 버튼으로 열거나 위치를 갱신해 주세요.', 'error')
    ui.setStatus('error', '위치 없음')
    void paint(true)
    return
  }

  const built = await buildRoute(saved, fix)
  if (seq !== routeSeq) return
  routePending = false
  if (!built) {
    route = null
    progress = initialProgress()
    awaitingRoute = false
    ui.showDestination(saved, links)
    ui.showSearchNote('경로를 받지 못했습니다. 지도 앱 버튼으로 열어 보세요.', 'error')
    ui.setStatus('error', '경로 없음')
    void paint(true)
    return
  }
  route = built
  progress = initialProgress()
  awaitingRoute = false
  ui.showRoute(route, links)
  ui.setStepProgress(route, progress, null)
  const rem = remaining(route, progress, fix, route.mode)
  ui.setLive(rem.distance, rem.duration, false)
  ui.showSearchNote(`${route.destination.name} · ${route.steps.length - 1}구간`, 'ok')
  ui.setStatus('ok', '경로 준비됨 · 톡: 안내 시작')
  void paint(true)
}

async function buildRoute(dest: SavedPlace, from: GeoFix): Promise<Route | null> {
  const req = { mode: settings.mode, from, to: dest, destinationName: dest.name }
  const json = await getJson(routeUrl(req))
  if (!json) return null
  return parseRoute(json, { mode: settings.mode, to: dest, destinationName: dest.name })
}

async function getJson(url: string): Promise<unknown> {
  const controller = typeof AbortController === 'function' ? new AbortController() : undefined
  const timer = controller ? setTimeout(() => controller.abort(), 12_000) : undefined
  try {
    const res = await fetch(url, {
      headers: { Accept: 'application/json' },
      ...(controller ? { signal: controller.signal } : {}),
    })
    if (!res.ok) return null
    return await res.json()
  } catch {
    return null
  } finally {
    if (timer) clearTimeout(timer)
  }
}

// ── 위치 갱신 ───────────────────────────────────────────────────────────
/**
 * 위치를 한 번 새로 읽고 **끝난 뒤에** 화면·안경을 맞춘다.
 *
 * 1.0.0 의 톡 처리는 refresh() 를 걸어 두고 콜백을 기다리지 않은 채 옛 좌표로
 * 곧바로 그렸다(실기기 확인). 이제 중계 응답이 올 때까지 기다려 새 좌표를 받은
 * 다음, 갱신 결과를 폰 화면과 안경에 그대로 적는다.
 */
async function refreshHere(): Promise<GeoFix | null> {
  if (refreshing) return fix
  refreshing = true
  const before = fix
  ui.setStatus('busy', '위치 갱신 중…')
  if (!fix) ui.showHere(null, '위치를 새로 읽는 중…')
  try {
    const next = monitor ? await monitor.refresh() : null
    const now = Date.now()
    const got = next && (!before || next.updatedAt > before.updatedAt) ? next : fix
    if (!got) {
      ui.showHere(null, '위치를 받지 못했습니다. 폰 GPS 를 켜거나 설정에 MacroDroid 위치를 넣어 주세요.')
      ui.setStatus('error', '위치 없음')
      return null
    }
    ui.showHere(got)
    if (isFresh(got, now)) {
      const source = got.source === 'gps' ? 'GPS' : '중계'
      const changed = !before || got.updatedAt > before.updatedAt
      ui.setStatus('ok', `위치 ${changed ? '갱신됨' : '그대로'} · ${source} · ${ageText(now - got.updatedAt)}`)
    } else {
      ui.setStatus('error', `위치가 오래됐습니다 · ${ageText(now - got.updatedAt)}`)
    }
    return got
  } finally {
    refreshing = false
    void paint(true)
  }
}

// ── 안내 시작·중지 ────────────────────────────────────────────────────────
function startGuidance(): void {
  if (!route) {
    if (!destination) {
      ui.setStatus('error', '먼저 목적지를 골라 주세요')
      return
    }
    void chooseDestination(destination)
    return
  }
  if (!fix) {
    ui.setStatus('busy', '위치를 먼저 읽는 중…')
    void refreshHere().then(() => {
      if (fix && route && !navigating) startGuidance()
    })
    return
  }
  navigating = true
  arrived = false
  preview = null
  announcedAt = -1
  progress = initialProgress()
  ui.setNavigating(true)
  ui.showRouteNote('안내 중입니다. 화면이 꺼져도 MacroDroid 중계가 위치를 계속 보냅니다.', 'ok')
  ui.setStatus('ok', '안내 중 · 두 번 톡: 중지')
  speakLine(startLine(hudInput(), route ? { distance: route.distance, duration: route.duration } : null))
  monitor?.refresh()
  void paint(true)
}

function stopGuidance(): void {
  navigating = false
  preview = null
  ui.setNavigating(false, arrived)
  ui.showRouteNote('안내를 멈췄습니다. 톡으로 다시 시작할 수 있습니다.')
  ui.setStatus('ok', '안내 멈춤')
  speakLine(STOP_LINE)
  void paint(true)
}

// ── 안경 입력 ─────────────────────────────────────────────────────────────
glasses.onInput((input) => {
  if (input === 'tap') {
    if (preview !== null) {
      preview = null
      ui.setStepProgress(route, progress, null)
      void paint(true)
      return
    }
    if (route && !navigating) {
      startGuidance()
      return
    }
    ui.setStatus('busy', '위치 갱신 중…')
    void refreshHere()
    return
  }
  if (input === 'doubleTap') {
    if (navigating) stopGuidance()
    else {
      silence()
      ui.setStatus('ok', '소리만 멈췄습니다')
    }
    return
  }
  if (input === 'scrollUp' || input === 'scrollDown') {
    if (!route) return
    const count = Math.max(1, route.steps.length - 1)
    const base = preview ?? Math.min(progress.index, count - 1)
    const next = base + (input === 'scrollDown' ? 1 : -1)
    const clamped = Math.max(0, Math.min(count - 1, next))
    preview = clamped === progress.index ? null : clamped
    ui.setStepProgress(route, progress, preview)
    void paint(true)
    return
  }
  if (input === 'foregroundExit') {
    // 주머니 속에서도 안내는 계속된다(중계가 위치를 보낸다). 소리만 멈춘다.
    stopSpeaking()
    return
  }
  if (input === 'foregroundEnter') {
    monitor?.refresh()
    void paint(true)
    return
  }
})

if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') stopSpeaking()
    else {
      monitor?.refresh()
      void paint(true)
    }
  })
}

// ── 폰 화면 ───────────────────────────────────────────────────────────────
function applySettings(next: Settings, note?: string): void {
  const before = settings
  settings = next
  persist(settings)
  ui.syncSettings(settings)
  if (note) ui.showSaveNote(note, 'ok')
  if (
    before.relayUrl !== settings.relayUrl ||
    before.locationToken !== settings.locationToken ||
    before.gpsMode !== settings.gpsMode
  ) {
    startMonitor()
  }
  if (before.mode !== settings.mode && destination) void chooseDestination(destination)
  void paint(true)
}

ui.mountUi(settings, glasses.isReal, {
  onSearch: (q) => void doSearch(q),
  onMode: (mode) => {
    settings = { ...settings, mode }
    persist(settings)
    ui.setModeButtons(mode)
    if (destination) void chooseDestination(destination)
  },
  onPick: (place) => void chooseDestination(place),
  onToggleFavorite: (place) => {
    void store.toggleFavorite(toSaved(place)).then((list) => ui.setPlaces({ favorites: list, recent: store.recentList }))
  },
  onPickSlot: (slot) => {
    const saved = store.favoriteList.find((f) => f.name.trim() === slot)
    if (saved) {
      void chooseDestination(saved)
      return
    }
    // 빈 자리: 지금 안경에 떠 있는 목적지를 그 이름으로 저장한다.
    if (!destination) {
      ui.showSearchNote(`${slot} 자리에 넣을 목적지를 먼저 골라 주세요.`, 'error')
      return
    }
    const named = { ...toSaved(destination), name: slot }
    void store.toggleFavorite(named).then((list) => {
      ui.setPlaces({ favorites: list, recent: store.recentList })
      ui.showSearchNote(`${slot} 자리에 “${destination?.name}” 을(를) 저장했습니다.`, 'ok')
    })
  },
  onRefreshHere: () => {
    void refreshHere()
  },
  onStart: () => startGuidance(),
  onStop: () => stopGuidance(),
  onSave: (next) => {
    const link = splitLocationInput(ui.relayLinkValue())
    const merged: Settings = {
      ...next,
      relayUrl: link?.relayUrl ?? next.relayUrl,
      locationToken: link?.locationToken ?? next.locationToken,
    }
    applySettings(
      parseSettings(JSON.stringify(merged)),
      merged.locationToken
        ? '저장했습니다. MacroDroid 위치와 GPS 를 함께 씁니다.'
        : '저장했습니다. 폰 GPS 로 안내합니다.',
    )
  },
  onCheckRelay: (text) => {
    const link = splitLocationInput(text)
    if (!link) {
      ui.showRelayCheck('주소에 token=… 이 있어야 합니다.', 'error')
      return
    }
    ui.showRelayCheck('확인 중…', 'busy')
    void checkRelay(link.relayUrl, link.locationToken)
  },
  onTtsTest: () => {
    if (speechAvailable()) {
      const ok = speak(ui.ttsSample(), settings.ttsRate)
      ui.showSaveNote(ok ? '이어폰이나 폰 스피커에서 들리는지 확인하세요.' : '소리를 재생하지 못했습니다.', ok ? 'ok' : 'error')
      return
    }
    const hook = normalizeWebhookUrl(settings.ttsWebhookUrl)
    if (!hook) {
      ui.showSaveNote('Even 앱에는 음성 엔진이 없습니다. 설정에 MacroDroid 웹훅을 넣어 주세요.', 'error')
      return
    }
    void sendSpeech(hook, '이븐 내비입니다. 이렇게 길을 안내합니다.').then((r) =>
      ui.showSaveNote(r.ok ? 'MacroDroid 로 보냈습니다. 2~3초 뒤 이어폰을 확인하세요.' : (r.message ?? '보내지 못했습니다.'), r.ok ? 'ok' : 'error'),
    )
  },
})

async function checkRelay(relayUrl: string, token: string): Promise<void> {
  const url = new URL(relayUrl)
  url.searchParams.set('action', 'location')
  url.searchParams.set('token', token)
  const json = await getJson(url.toString())
  if (!json) {
    ui.showRelayCheck('중계에 닿지 못했습니다(주소·인터넷 확인).', 'error')
    return
  }
  const body = json as { ok?: unknown; hasLocation?: unknown; updatedAt?: unknown; lat?: unknown; lon?: unknown }
  if (body.ok !== true) {
    ui.showRelayCheck('중계가 오류를 돌려줬습니다.', 'error')
    return
  }
  if (body.hasLocation !== true) {
    ui.showRelayCheck('연결됨 — 아직 저장된 위치가 없습니다(MacroDroid 매크로 확인).', 'error')
    return
  }
  const at = typeof body.updatedAt === 'string' ? Date.parse(body.updatedAt) : NaN
  const when = Number.isFinite(at) ? new Date(at).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' }) : '방금'
  ui.showRelayCheck(`연결됨 · 마지막 위치 ${when} (${Number(body.lat).toFixed(4)}, ${Number(body.lon).toFixed(4)})`, 'ok')
}

// ── 시작 ─────────────────────────────────────────────────────────────────
async function start(): Promise<void> {
  ui.setStatus('busy', '위치 확인 중…')
  ui.setPlaces({ favorites: store.favoriteList, recent: store.recentList })
  ui.showHere(null)
  const created = await glasses.showHud(hudTexts(hudInput(), geo), sketchFor())
  hudShown = created
  if (!created && glasses.isReal) ui.setStatus('error', '안경 화면을 만들지 못했습니다. 안경 연결을 확인하세요.')
  startMonitor()
  void paint(true)
  // 그림 칸: 방위가 돌았거나 걸었을 때만 1초에 한 번까지 새로 보낸다.
  setInterval(() => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
    void paintMap()
  }, 1000)
  // 폰 GPS 도 중계도 12초 안에 답하지 않으면 그 사실을 말한다(영원히 "확인 중"이면 고장으로 보인다).
  setTimeout(() => {
    if (!fix) {
      ui.showHere(null, '위치를 받지 못했습니다. 폰 GPS 를 켜거나 설정에 MacroDroid 위치를 넣어 주세요.')
      ui.setStatus('error', '위치 없음')
      void paint(true)
    }
  }, 12_000)
}

await start()
