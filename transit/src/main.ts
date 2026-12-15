// Even Transit 1.0.1 의 두뇌: 즐겨찾기 정류장 → 실시간 도착 → 안경 세 칸 HUD.
//
//   정류장/역(즐겨찾기 또는 검색) ──▶ 중계(?action=transit&op=arrive)
//        │                                  │
//        │ 20~30초마다 자동, 톡이면 즉시       ▼
//        └──────────────▶ 안경 HUD (이름 / 도착 4줄 / 조작)
//
// 톡: 새로고침 / 두 번 톡: 자동 갱신 20 → 25 → 30 → 끔 / 쓸기: 즐겨찾기 넘기기.
//
// 1.0.1: 지방 버스 정류소의 도시 코드를 중계가 정류소 ID 에서 알아낸다(광주 KJB=24 …).
//   BS_3651_… 처럼 GTFS 피드 ID 만 있는 정류소도 이름·좌표로 찾아 도착을 묻는다.
//   Even 앱 안에서도 "안경 화면 미리보기"가 안경에 보낸 화면으로 채워진다.

import './styles.css'
import { connectGlasses } from './glasses'
import { hudTexts, type HudInput, type HudArrival, type StopKind } from './hud'
import {
  parseArrivalPayload,
  parseCandidates,
  toHudArrival,
  type ArrivalPayload,
  type StopCandidate,
} from './arrival'
import { FavoriteStore, sameStop, type StopRef } from './favorites'
import { PositionTracker, isFresh, type GeoFix } from './location'
import {
  AI_APP_SETTINGS_KEY,
  SETTINGS_KEY,
  adoptAiToken,
  locationUrl,
  nextAuto,
  parseSettings,
  splitLocationInput,
  type Settings,
} from './settings'
import { arriveUrl, healthUrl, nearUrl, requestTransit, searchUrl } from './transit'
import * as ui from './ui'

const glasses = await connectGlasses()

function readBrowserKey(key: string): string {
  try {
    return localStorage.getItem(key) ?? ''
  } catch {
    return ''
  }
}

async function loadSettings(): Promise<Settings> {
  const fromBridge = await glasses.getItem(SETTINGS_KEY)
  const base = parseSettings(fromBridge || readBrowserKey(SETTINGS_KEY))
  if (base.locationToken) return base
  const adopted =
    adoptAiToken(await glasses.getItem(AI_APP_SETTINGS_KEY), base) ??
    adoptAiToken(readBrowserKey(AI_APP_SETTINGS_KEY), base)
  return adopted ?? base
}

function persist(next: Settings): void {
  const raw = JSON.stringify(next)
  void glasses.setItem(SETTINGS_KEY, raw)
  try {
    localStorage.setItem(SETTINGS_KEY, raw)
  } catch {
    /* private mode */
  }
}

let settings = await loadSettings()
const store = new FavoriteStore(glasses)
await store.load()

const geo = ui.lensGeometry()

// ── 상태 ─────────────────────────────────────────────────────────────────
let favorites = store.favorites
let current: StopRef | null = favorites[0] ?? null
let payload: ArrivalPayload | null = null
let busy = false
let note = ''
let fix: GeoFix | null = null
let relayState: string = ''
let tracker: PositionTracker | null = null
let autoTimer: ReturnType<typeof setTimeout> | null = null
let hudShown = false
/** 마지막으로 안경에 보낸 글자 — 같은 글자를 다시 보내지 않는다(블루투스 아끼기). */
let lastPainted = ''
let requestSeq = 0

const PAINT_MIN_GAP_MS = 600
let paintAt = 0
let paintTimer: ReturnType<typeof setTimeout> | null = null

function nowLabel(at: number): string {
  try {
    const d = new Date(at)
    const hh = String(d.getHours()).padStart(2, '0')
    const mm = String(d.getMinutes()).padStart(2, '0')
    return `갱신 ${hh}:${mm}`
  } catch {
    return ''
  }
}

function hudArrivals(): HudArrival[] {
  return (payload?.arrivals ?? []).map(toHudArrival)
}

function hudInput(): HudInput {
  const index = current ? Math.max(0, favorites.findIndex((item) => sameStop(item, current))) : 0
  const target = current ? { name: current.label || current.name, kind: current.kind as StopKind } : null
  return {
    target,
    index,
    count: favorites.length,
    arrivals: hudArrivals(),
    updatedText: payload ? nowLabel(payload.updatedAt) : '',
    auto: settings.auto,
    autoSeconds: settings.autoSeconds,
    busy,
    note,
  }
}

async function paint(force = false): Promise<void> {
  const texts = hudTexts(hudInput(), geo)
  const key = `${texts.top}\u0000${texts.center}\u0000${texts.bottom}`
  if (!force && key === lastPainted) return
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
  lastPainted = key
  if (!hudShown) {
    hudShown = await glasses.showHud(texts)
    if (!hudShown && glasses.isReal) ui.setStatus('error', '안경 화면을 만들지 못했습니다. 안경 연결을 확인하세요.')
    return
  }
  await glasses.updateHud(texts)
}

function renderPhone(): void {
  ui.setCurrentStop(current)
  ui.renderNow(current, payload, busy, note)
  ui.renderFavorites(favorites, current, {
    onSelectFavorite: (stop) => selectStop(stop),
    onRenameFavorite: (stop) => void renameStop(stop),
    onRemoveFavorite: (stop) => void removeStop(stop),
  })
  ui.syncAuto(settings.auto, settings.autoSeconds)
  ui.syncFavoriteButton(!!current && favorites.some((item) => sameStop(item, current)))
}

function render(): void {
  renderPhone()
  void paint()
}

// ── 자동 갱신 ─────────────────────────────────────────────────────────────
function clearAuto(): void {
  if (autoTimer) {
    clearTimeout(autoTimer)
    autoTimer = null
  }
}

function scheduleAuto(): void {
  clearAuto()
  if (!settings.auto || !current) return
  autoTimer = setTimeout(() => {
    autoTimer = null
    void refresh()
  }, settings.autoSeconds * 1000)
}

// ── 도착 받아 오기 ────────────────────────────────────────────────────────
async function refresh(): Promise<void> {
  if (!current) {
    note = '아래에서 정류장이나 역을 먼저 골라 주세요.'
    ui.setStatus('error', '정류장 없음')
    render()
    return
  }
  const stop = current
  const seq = ++requestSeq
  busy = true
  note = ''
  ui.setStatus('busy', `${stop.label || stop.name} 도착 확인 중…`)
  render()
  const at = fix && isFresh(fix) ? { lat: fix.lat, lon: fix.lon } : null
  const target = arriveUrl(settings.relayUrl, stop, at, settings.dataKey || undefined)
  const result = await requestTransit(target)
  if (seq !== requestSeq) return
  busy = false
  if (!result.ok) {
    note = result.failure
    ui.setStatus('error', result.failure)
    // 지난 값을 지우지 않는다 — 방금 받은 도착이 있으면 그대로 보여 주고 오류만 알린다.
    render()
    scheduleAuto()
    return
  }
  const parsed = parseArrivalPayload(result.json)
  if (!parsed) {
    note = '중계가 알아볼 수 없는 답을 보냈습니다.'
    ui.setStatus('error', note)
    render()
    scheduleAuto()
    return
  }
  payload = parsed
  note = parsed.warning || ''
  // 중계가 ARS 번호를 알려 줬으면 즐겨찾기에 남긴다(다음부터 한 번에 묻는다).
  const resolved = parsed.stop
  if (resolved.arsId && !stop.arsId) {
    favorites = await store.merge({ ...stop, arsId: resolved.arsId, ...(resolved.stId ? { stId: resolved.stId } : {}) })
    if (current && sameStop(current, stop)) current = { ...current, arsId: resolved.arsId, ...(resolved.stId ? { stId: resolved.stId } : {}) }
  }
  const count = parsed.arrivals.length
  ui.setStatus(
    count ? 'ok' : 'error',
    count ? `${stop.label || stop.name} · ${count}개 도착` : note || `${stop.label || stop.name} · 도착 없음`,
  )
  render()
  scheduleAuto()
}

// ── 정류장 고르기 ─────────────────────────────────────────────────────────
function toStopRef(candidate: StopCandidate | StopRef): StopRef {
  const stop: StopRef = {
    id: candidate.id,
    kind: candidate.kind,
    name: candidate.name,
    ...(candidate.arsId ? { arsId: candidate.arsId } : {}),
    ...(candidate.stId ? { stId: candidate.stId } : {}),
    ...(candidate.cityCode ? { cityCode: candidate.cityCode } : {}),
    ...(candidate.nodeId ? { nodeId: candidate.nodeId } : {}),
    ...(candidate.lat !== undefined && candidate.lon !== undefined ? { lat: candidate.lat, lon: candidate.lon } : {}),
    ...('label' in candidate && candidate.label ? { label: candidate.label } : {}),
  }
  return stop
}

function selectStop(stop: StopRef, options: { quiet?: boolean } = {}): void {
  current = stop
  payload = null
  note = ''
  lastPainted = ''
  if (!options.quiet) {
    ui.setSearchNote(`${stop.label || stop.name} — 도착을 불러옵니다.`, 'ok')
  }
  render()
  void refresh()
}

async function pickCandidate(candidate: StopCandidate): Promise<void> {
  const stop = toStopRef(candidate)
  current = stop
  payload = null
  const exists = favorites.some((item) => sameStop(item, stop))
  if (!exists) {
    ui.setSearchNote(`${stop.name} — 즐겨찾기에 넣고 도착을 봅니다.`, 'ok')
    favorites = await store.toggle(stop)
  }
  render()
  void refresh()
}

async function toggleFavorite(stop: StopRef): Promise<void> {
  favorites = await store.toggle(stop)
  const on = favorites.some((item) => sameStop(item, stop))
  ui.setSearchNote(on ? `${stop.name} 즐겨찾기에 넣었습니다.` : `${stop.name} 즐겨찾기에서 뺐습니다.`, on ? 'ok' : '')
  render()
}

async function renameStop(stop: StopRef): Promise<void> {
  const answer = typeof prompt === 'function' ? prompt('이름표 (예: 집 앞 정류장). 비우면 지웁니다.', stop.label || '') : null
  if (answer === null) return
  favorites = await store.rename(stop.id, answer)
  if (current && sameStop(current, stop)) current = favorites.find((item) => sameStop(item, stop)) ?? current
  render()
}

async function removeStop(stop: StopRef): Promise<void> {
  favorites = await store.remove(stop.id)
  if (current && sameStop(current, stop)) {
    current = favorites[0] ?? null
    payload = null
    if (current) void refresh()
    else void paint(true)
  }
  render()
}

// ── 검색·주변 ────────────────────────────────────────────────────────────
async function doSearch(query: string): Promise<void> {
  const at = fix && isFresh(fix) ? { lat: fix.lat, lon: fix.lon } : fix ? { lat: fix.lat, lon: fix.lon } : null
  ui.setSearchNote('찾는 중…', 'busy')
  ui.setStatus('busy', `“${query}” 찾는 중…`)
  const result = await requestTransit(searchUrl(settings.relayUrl, query, at))
  if (!result.ok) {
    ui.setSearchNote(result.failure, 'error')
    ui.setStatus('error', '검색 실패')
    return
  }
  const list = parseCandidates(result.json)
  ui.renderCandidates(list, (item) => void pickCandidate(item))
  ui.setSearchNote(
    list.length ? `${list.length}곳 — 하나를 누르면 즐겨찾기에 넣고 안경에 띄웁니다.` : '찾지 못했습니다. 이름을 짧게 적어 보세요.',
    list.length ? 'ok' : 'error',
  )
  ui.setStatus(list.length ? 'ok' : 'error', list.length ? `${list.length}곳` : '찾지 못했습니다')
}

async function doNear(): Promise<void> {
  if (!fix) {
    ui.setSearchNote('위치를 아직 받지 못했습니다. 폰 GPS 를 켜거나 설정에 MacroDroid 위치를 넣어 주세요.', 'error')
    tracker?.refresh()
    return
  }
  ui.setSearchNote('주변을 찾는 중…', 'busy')
  ui.setStatus('busy', '주변 정류장 찾는 중…')
  const result = await requestTransit(nearUrl(settings.relayUrl, { lat: fix.lat, lon: fix.lon }, 500))
  if (!result.ok) {
    ui.setSearchNote(result.failure, 'error')
    ui.setStatus('error', '주변 검색 실패')
    return
  }
  const list = parseCandidates(result.json)
  ui.renderCandidates(list, (item) => void pickCandidate(item))
  ui.setSearchNote(
    list.length ? `주변 ${list.length}곳 — 누르면 즐겨찾기에 넣고 도착을 봅니다.` : '주변에서 정류장을 찾지 못했습니다.',
    list.length ? 'ok' : 'error',
  )
  ui.setStatus(list.length ? 'ok' : 'error', list.length ? `주변 ${list.length}곳` : '주변 없음')
}

// ── 위치 ─────────────────────────────────────────────────────────────────
function startTracker(): void {
  tracker?.stop()
  tracker = new PositionTracker({
    relayUrl: settings.relayUrl,
    token: settings.locationToken,
    onRelay: (state) => {
      relayState = state
      if (state === 'off') ui.setRelayNote(fix ? '폰 GPS 로 위치를 받습니다.' : '위치 중계 없음 — 폰 GPS 만 씁니다.')
      else if (state === 'empty') ui.setRelayNote('중계에 위치가 아직 없습니다(MacroDroid 매크로 확인).', 'error')
      else if (state === 'error') ui.setRelayNote('중계에 닿지 못했습니다.', 'error')
      else ui.setRelayNote('중계 위치 연결됨', 'ok')
    },
    onFix: (next) => {
      fix = next
      const at = new Date(next.updatedAt)
      const hhmm = `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`
      const how = next.source === 'gps' ? 'GPS' : 'MacroDroid'
      ui.setGps(`위치 ${how} ${hhmm}`, isFresh(next) ? 'ok' : 'warn')
    },
  })
  tracker.start()
}

// ── 안경 입력 ─────────────────────────────────────────────────────────────
glasses.onInput((input) => {
  if (input === 'tap') {
    void refresh()
    return
  }
  if (input === 'doubleTap') {
    const next = nextAuto(settings.auto, settings.autoSeconds)
    settings = { ...settings, ...next }
    persist(settings)
    ui.syncSettings(settings)
    ui.setSearchNote(
      next.auto ? `자동 갱신 ${next.autoSeconds}초` : '자동 갱신을 껐습니다(톡으로 새로고침).',
      'ok',
    )
    scheduleAuto()
    render()
    return
  }
  if (input === 'scrollUp' || input === 'scrollDown') {
    if (!favorites.length) {
      ui.setStatus('error', '즐겨찾기가 없습니다')
      return
    }
    const at = current ? favorites.findIndex((item) => sameStop(item, current)) : -1
    const base = at < 0 ? 0 : at
    const step = input === 'scrollDown' ? 1 : -1
    const next = (base + step + favorites.length) % favorites.length
    selectStop(favorites[next], { quiet: true })
    return
  }
  if (input === 'foregroundEnter') {
    void refresh()
  }
})

if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      tracker?.refresh()
      if (current) void refresh()
    }
  })
}

// ── 폰 화면 ───────────────────────────────────────────────────────────────
function applySettings(next: Settings, locationInput: string): void {
  const link = splitLocationInput(locationInput)
  // 비우면 지운다 — 주소를 넣었는데 토큰이 없으면 지금 값을 지킨다(오타로 잃지 않게).
  const token = locationInput ? (link ? link.token : settings.locationToken) : ''
  const merged: Settings = { ...next, locationToken: token }
  const before = settings
  settings = parseSettings(JSON.stringify(merged))
  persist(settings)
  ui.syncSettings(settings)
  ui.syncAuto(settings.auto, settings.autoSeconds)
  if (before.relayUrl !== settings.relayUrl || before.locationToken !== settings.locationToken) {
    startTracker()
  }
  if (before.auto !== settings.auto || before.autoSeconds !== settings.autoSeconds) scheduleAuto()
  ui.showSaveNote(
    settings.locationToken
      ? '저장했습니다. 폰 GPS 와 MacroDroid 위치를 함께 씁니다.'
      : '저장했습니다. 폰 GPS 로 위치를 받습니다.',
    'ok',
  )
  lastPainted = ''
  void paint(true)
}

async function checkRelay(text: string): Promise<void> {
  const link = splitLocationInput(text)
  ui.showRelayCheck('확인 중…', 'busy')
  if (!link) {
    ui.showRelayCheck('중계 주소에 token=… 이 있어야 합니다(또는 6자 이상 토큰).', 'error')
    return
  }
  const res = await requestTransit(locationUrl(settings.relayUrl, link.token))
  if (!res.ok) {
    ui.showRelayCheck(res.failure, 'error')
    return
  }
  const body = res.json as { ok?: unknown; hasLocation?: unknown; updatedAt?: unknown }
  if (body.ok !== true) {
    ui.showRelayCheck('중계가 오류를 돌려줬습니다.', 'error')
    return
  }
  if (body.hasLocation !== true) {
    ui.showRelayCheck('연결됨 — 아직 저장된 위치가 없습니다.', 'error')
    return
  }
  ui.showRelayCheck('연결됨 — 위치를 읽었습니다.', 'ok')
}

ui.mountUi(settings, glasses.isReal, {
  onSearch: (query) => void doSearch(query),
  onNear: () => void doNear(),
  onPick: (candidate) => void pickCandidate(candidate),
  onRefresh: () => void refresh(),
  onToggleAuto: () => {
    const next = nextAuto(settings.auto, settings.autoSeconds)
    settings = { ...settings, ...next }
    persist(settings)
    ui.syncSettings(settings)
    scheduleAuto()
    render()
  },
  onToggleFavorite: (stop) => void toggleFavorite(stop),
  onSelectFavorite: (stop) => selectStop(stop),
  onRenameFavorite: (stop) => void renameStop(stop),
  onRemoveFavorite: (stop) => void removeStop(stop),
  onSave: (next, locationInput) => applySettings(next, locationInput),
  onCheckRelay: (text) => void checkRelay(text),
})

// ── 시작 ─────────────────────────────────────────────────────────────────
async function start(): Promise<void> {
  render()
  const created = await glasses.showHud(hudTexts(hudInput(), geo))
  hudShown = created
  if (!created && glasses.isReal) ui.setStatus('error', '안경 화면을 만들지 못했습니다.')
  startTracker()
  if (current) {
    void refresh()
  } else {
    ui.setStatus('idle', '정류장을 골라 주세요')
    ui.setSearchNote('정류장·역 이름을 검색하거나 “내 주변”을 눌러 시작하세요.')
  }
  // 중계가 transit 액션을 아는 빌드인지 조용히 확인한다(모르면 안내만).
  void (async () => {
    const res = await requestTransit(healthUrl(settings.relayUrl))
    if (!res.ok) return
    const body = res.json as { version?: unknown; limits?: { transitTtlSeconds?: unknown } }
    if (!body.limits || body.limits.transitTtlSeconds === undefined) {
      ui.setStatus('error', '중계가 예전 빌드입니다 — transit 액션이 없습니다.')
      ui.setSearchNote('중계(txdenton)에 action=transit 이 아직 배포되지 않았습니다. 배포 뒤 다시 열어 주세요.', 'error')
    }
  })()
}

await start()

// 테스트·디버깅용(브라우저 콘솔에서 상태를 본다).
if (typeof window !== 'undefined') {
  ;(window as unknown as { evenTransit?: unknown }).evenTransit = {
    state: () => ({ settings, favorites, current, payload, busy, note, fix, relayState }),
    refresh: () => refresh(),
  }
}
