// Even Navi 1.1.4 의 두뇌: 위치 · 목적지 · 경로 · 안경 HUD · 큰 방향 화살표 · 이어폰 안내.
//
//   위치(GPS + MacroDroid 중계)
//        │ 4초마다 / 걸을 때마다 / 화면 복귀 즉시
//        ▼
//   구간 자동 전환(haversine)  ──▶  안경 세 글자 칸 HUD
//        │                          (목적지·남은 거리 / 거리·회전·도로명 / 그다음 회전·조작)
//        │
//   구간(step) 종류 ───────────▶ 안경 그림 칸(200×144)
//        │                          큰 방향 화살표 하나(직진·좌회전·우회전·유턴·도착)
//        │                          화살표가 바뀔 때만 보낸다(BLE 부담↓)
//        ▼
//   회전 120m 전 ──▶ 이어폰 한 마디(MacroDroid 웹훅 또는 폰 음성)
//
// 톡: 안내 시작(경로가 있으면) 또는 위치 갱신 / 두 번 톡: 안내 중지 /
// 쓸기: 다음·이전 구간 미리보기.

import './styles.css'
import { connectGlasses } from './glasses'
import { hudTexts, startLine, STOP_LINE, type HudInput } from './hud'
import { buildSketch, sketchKey, type SketchModel } from './minimap'
import { LocationMonitor, isFresh, type GeoFix } from './location'
import {
  advance,
  announceRadius,
  announceText,
  initialProgress,
  mapLinks,
  footRouteUrl,
  inKorea,
  nextStep,
  parseRoute,
  parseTmapRoute,
  remaining,
  routeUrl,
  tmapWalkUrl,
  type Route,
  type RouteProgress,
  type RouteRequest,
  type RouteSource,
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
import { ageText } from './geo'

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

// ── 그림 칸(큰 방향 화살표) ───────────────────────────────────────────────────
// 화살표는 나침반·GPS 이동이 아니라 지금 안내할 구간(미리보기 중이면 그 구간)의
// 회전 종류로만 정해진다. 그래서 그림은 화살표 상태가 바뀔 때만 보낸다 — 1.1.1
// 까지 1초마다 방위가 돌면 그림을 다시 보내던 것이 BLE 링크를 막아 HUD 가
// 스스로 끊기곤 했다.

let mapKey = ''
let mapSending = false
/** 그림을 보내는 동안 또 바뀌었으면, 끝난 뒤 한 번 더 보낸다. */
let mapQueued = false
let mapQueuedForce = false

/** 지금 안경 그림 칸에 그릴 화살표. 미리보기 중이면 미리 본 구간의 회전. */
function sketchFor(): SketchModel {
  const input = hudInput()
  const step = input.preview !== null ? (input.previewStep ?? input.step) : input.step
  return buildSketch({ step: step?.kind ?? null, arrived: input.arrived })
}

/** 지금 화살표 상태의 열쇠 — 화살표·구간·미리보기·도착·경로가 바뀔 때만 달라진다. */
function currentSketchKey(sketch: SketchModel): string {
  return sketchKey({
    arrow: sketch.arrow,
    mode: route?.mode ?? settings.mode,
    hasRoute: !!route,
    stepIndex: progress.index,
    preview,
    arrived,
    stepCount: route?.steps.length ?? 0,
  })
}

async function paintMap(force = false): Promise<void> {
  const sketch = sketchFor()
  const key = currentSketchKey(sketch)
  if (!force && key === mapKey) return
  if (mapSending) {
    mapQueued = true
    mapQueuedForce = mapQueuedForce || force
    return
  }
  mapKey = key
  mapSending = true
  try {
    await glasses.updateMap(sketch)
  } finally {
    mapSending = false
  }
  if (mapQueued) {
    const again = mapQueuedForce
    mapQueued = false
    mapQueuedForce = false
    void paintMap(again)
  }
}

/** 앱이 다시 앞으로 나오면 안경 화면(글자 + 화살표)을 한 번에 다시 맞춘다. */
async function resyncGlasses(rebuild = false): Promise<void> {
  const texts = hudTexts(hudInput(), geo)
  const sketch = sketchFor()
  if (rebuild || !hudShown) {
    // 페이지 컨테이너를 다시 잡아 안경 쪽 HUD 가 비었거나 어긋났어도 맞춘다.
    mapKey = ''
    hudShown = await glasses.showHud(texts, sketch)
  } else {
    await glasses.updateHud(texts)
  }
  if (hudShown) await paintMap(true)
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
  ui.showSearchNote(
    engineNote ? `${routeSummary(route)} — ${engineNote}` : routeSummary(route),
    engineNote ? 'error' : 'ok',
  )
  ui.setStatus('ok', '경로 준비됨 · 톡: 안내 시작')
  void paint(true)
}

/**
 * 도보 경로 두 엔진(1.1.3).
 *
 *   tmap — 중계 `?action=walk`(키는 서버에만). 한국 길·골목·육교·계단을 안다.
 *          하루 1,000건을 넘거나, 키가 없거나, 해외라 길을 못 찾으면
 *   osm  — 무료 도보(OSM routed-foot)로 저절로 넘어간다. 예전 공개 데모 서버
 *          (router.project-osrm.org)는 차도망이라 1.4km 유턴 우회로를 냈다.
 *
 * 차량은 그대로 OSRM 데모 서버(도로망)를 쓴다.
 */
let engineNote = ''

async function buildRoute(dest: SavedPlace, from: GeoFix): Promise<Route | null> {
  const req = { mode: settings.mode, from, to: dest, destinationName: dest.name }
  const source = { mode: settings.mode, to: dest, destinationName: dest.name }
  engineNote = ''
  if (settings.mode === 'foot') {
    if (settings.engine === 'tmap') {
      if (!inKorea(from) || !inKorea(dest)) {
        // 해외에서는 티맵이 길을 모른다 — 부르지 않고 바로 무료 도보로.
        engineNote = '해외라 무료 도보로 안내합니다.'
      } else {
        const relayed = await tmapRoute(req, source)
        if (relayed) return relayed
      }
    }
    const walking = await getJson(footRouteUrl(req))
    const parsed = parseRoute(walking, source)
    if (!parsed && settings.engine === 'tmap' && !engineNote) {
      engineNote = '무료 도보로도 길을 찾지 못했습니다.'
    }
    return parsed
  }
  const json = await getJson(routeUrl(req))
  if (!json) return null
  return parseRoute(json, source)
}

/** 티맵 보행자 경로 — 중계가 ok:false 면 이유를 engineNote 에 남기고 null. */
async function tmapRoute(
  req: RouteRequest,
  source: RouteSource,
): Promise<Route | null> {
  const url = tmapWalkUrl(req, settings.relayUrl)
  if (!url) {
    engineNote = '중계 주소가 없어 무료 도보로 안내합니다.'
    return null
  }
  const json = await getJson(url)
  if (!json) {
    engineNote = '티맵에 닿지 못해 무료 도보로 안내합니다.'
    return null
  }
  const relayed = parseTmapRoute(json, source)
  if (!relayed) {
    const message = (json as { message?: unknown }).message
    engineNote =
      typeof message === 'string' && message.trim()
        ? `${message.trim()} (무료 도보로 안내합니다)`
        : '티맵이 경로를 주지 않아 무료 도보로 안내합니다.'
  }
  return relayed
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

/** "티파라치 · 7구간 · 티맵 보행자" — 어느 엔진이 만든 길인지 화면에 남긴다. */
function routeSummary(route: Route): string {
  const engine =
    route.mode === 'driving' ? '차량' : settings.engine === 'tmap' && !engineNote ? '티맵 보행자' : '무료 도보'
  return `${route.destination.name} · ${route.steps.length - 1}구간 · ${engine}`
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

// 화면·앱으로 돌아올 때: 밀려 있던 setInterval 을 기다리지 않고 중계 위치를 바로
// 한 번 읽고 GPS 도 직접 묻는다. 안경 HUD 는 새 좌표가 오면 onFixTick 이 다시 그린다.
function resumeLocationAndGlasses(rebuild: boolean): void {
  monitor?.requestGpsNow()
  void monitor?.pollRelayNow()
  void resyncGlasses(rebuild)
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
    // 안경 앱으로 돌아오면 밀린 폴링을 기다리지 않고 위치부터 즉시 갱신한다.
    resumeLocationAndGlasses(true)
    return
  }
})

if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  document.addEventListener('visibilitychange', () => {
    if (document.hidden || document.visibilityState === 'hidden') {
      stopSpeaking()
      return
    }
    // 화면이 다시 켜지면 setInterval 이 밀려 있으므로 중계를 바로 한 번 읽는다.
    resumeLocationAndGlasses(false)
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
  if (before.engine !== settings.engine && destination) {
    // 걷던 중에 엔진을 바꾸면 새 엔진으로 다시 계산하고 안내도 이어 간다.
    const wasWalking = navigating && before.mode === 'foot' && settings.mode === 'foot'
    const target = destination
    void chooseDestination(target).then(() => {
      if (wasWalking && route && !navigating) startGuidance()
    })
  }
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
  // 그림 칸(화살표)은 1초 타이머로 보내지 않는다 — 화살표·구간·미리보기·도착이
  // 바뀔 때 paintMap 이 그때 한 번만 보낸다(BLE 링크 보호).
  // 첫 위치가 12초 안에 오지 않으면 그 사실을 말한다(영원히 "확인 중"이면 고장으로 보인다).
  setTimeout(() => {
    if (!fix) {
      ui.showHere(null, '위치를 받지 못했습니다. 폰 GPS 를 켜거나 설정에 MacroDroid 위치를 넣어 주세요.')
      ui.setStatus('error', '위치 없음')
      void paint(true)
    }
  }, 12_000)
}

await start()
