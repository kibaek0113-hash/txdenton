// 폰 화면: 내 위치, 목적지 검색, 즐겨찾기·최근, 경로와 단계, 안경 미리보기, 설정.

import { getTextWidth } from '@evenrealities/pretext'
import { formatCoordinate, formatDistance, formatDuration, formatEta, ageText, isCoordinate } from './geo'
import { centerGeometry } from './glasses'
import { MODE_LABEL } from './hud'
import { macroPushUrl, type GeoFix } from './location'
import { ICON_PHONE, type MapLinks, type Route, type RouteProgress, type TravelMode } from './route'
import type { Settings } from './settings'
import type { SavedPlace } from './storage'
import { TTS_SAMPLE, clampTtsRate, koreanVoice, speak, speechAvailable, stopSpeaking } from './tts'
import type { Place } from './geocode'
import { NO_SPEECH_TEXT } from './tts'

export type StatusKind = 'idle' | 'busy' | 'ok' | 'error'

export interface UiHandlers {
  onSearch: (query: string) => void
  onMode: (mode: TravelMode) => void
  onPick: (place: SavedPlace) => void
  onToggleFavorite: (place: SavedPlace) => void
  onPickSlot: (slot: string) => void
  onRefreshHere: () => void
  onStart: () => void
  onStop: () => void
  onSave: (next: Settings) => void
  onCheckRelay: (text: string) => void
  onTtsTest: () => void
}

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T

let handlers: UiHandlers
let current: Settings
let favorites: SavedPlace[] = []
let recent: SavedPlace[] = []
let lastRoute: Route | null = null
let lastProgress: RouteProgress | null = null
let lastFix: GeoFix | null = null
let previewIndex: number | null = null

export function mountUi(settings: Settings, isReal: boolean, h: UiHandlers): void {
  handlers = h
  current = settings

  if (!isReal) {
    $('#preview-note').hidden = false
    $<HTMLDetailsElement>('#lens-box').open = true
  }
  fillForm(settings)
  syncSettings(settings)

  $('#search-form').addEventListener('submit', (e) => {
    e.preventDefault()
    const q = $<HTMLInputElement>('#q').value.trim()
    if (q) handlers.onSearch(q)
  })

  for (const btn of Array.from(document.querySelectorAll<HTMLButtonElement>('.seg-btn'))) {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.mode as TravelMode | undefined
      if (!mode) return
      handlers.onMode(mode)
    })
  }

  $('#here-refresh').addEventListener('click', () => handlers.onRefreshHere())
  $('#start-btn').addEventListener('click', () => handlers.onStart())
  $('#stop-btn').addEventListener('click', () => handlers.onStop())
  $('#tts-test-btn').addEventListener('click', () => handlers.onTtsTest())
  $('#relay-check-btn').addEventListener('click', () =>
    handlers.onCheckRelay($<HTMLInputElement>('#set-relay-link').value.trim()),
  )

  const rate = $<HTMLInputElement>('#set-tts-rate')
  rate.addEventListener('change', () => {
    current = { ...current, ttsRate: clampTtsRate(Number(rate.value)) }
  })

  $('#settings-form').addEventListener('submit', (e) => {
    e.preventDefault()
    handlers.onSave({
      ...current,
      mode: current.mode,
      relayUrl: current.relayUrl,
      locationToken: current.locationToken,
      ttsWebhookUrl: $<HTMLInputElement>('#set-tts-webhook').value.trim(),
      voice: $<HTMLInputElement>('#set-voice').checked,
      ttsRate: clampTtsRate(Number($<HTMLInputElement>('#set-tts-rate').value)),
      gpsMode: $<HTMLSelectElement>('#set-gps-mode').value as Settings['gpsMode'],
    })
  })

  // 설정 폼에 붙여넣은 주소는 그 자리에서 풀어 보여 준다.
  $<HTMLInputElement>('#set-relay-link').addEventListener('input', () => {
    updateMacroUrl($<HTMLInputElement>('#set-relay-link').value.trim())
  })
  updateMacroUrl(relayLinkText(settings))
}

export function relayLinkText(s: Settings): string {
  if (!s.locationToken) return ''
  try {
    const url = new URL(s.relayUrl)
    url.searchParams.set('action', 'location')
    url.searchParams.set('token', s.locationToken)
    return url.toString()
  } catch {
    return s.locationToken
  }
}

function updateMacroUrl(text: string): void {
  const node = $('#macro-url')
  if (!node) return
  const at = text.indexOf('token=')
  const token = at >= 0 ? text.slice(at + 6).split('&')[0] : /^[A-Za-z0-9_-]{6,200}$/.test(text) ? text : ''
  const base = at >= 0 ? text.slice(0, at).replace(/[?&]$/, '') : ''
  node.textContent = token ? macroPushUrl(base || current.relayUrl, token) || '—' : '—'
}

function fillForm(s: Settings): void {
  $<HTMLInputElement>('#set-relay-link').value = relayLinkText(s)
  $<HTMLInputElement>('#set-tts-webhook').value = s.ttsWebhookUrl
  $<HTMLInputElement>('#set-voice').checked = s.voice
  $<HTMLSelectElement>('#set-gps-mode').value = s.gpsMode
  $<HTMLInputElement>('#set-tts-rate').value = String(s.ttsRate)
  $<HTMLInputElement>('#q').value = s.lastQuery
}

/** 저장된 설정이 바뀌면 폼과 스위츠를 맞춘다. */
export function syncSettings(s: Settings): void {
  current = s
  setModeButtons(s.mode)
  $<HTMLInputElement>('#set-voice').checked = s.voice
  $<HTMLSelectElement>('#set-gps-mode').value = s.gpsMode
  $<HTMLInputElement>('#set-tts-rate').value = String(s.ttsRate)
  $<HTMLInputElement>('#set-relay-link').value = relayLinkText(s)
  $<HTMLInputElement>('#set-tts-webhook').value = s.ttsWebhookUrl
  updateMacroUrl(relayLinkText(s))
  showVoiceAvailability(s)
}

function showVoiceAvailability(s: Settings): void {
  if (!s.voice) return
  const node = $('#save-note')
  if (node.dataset.kind) return
  if (speechAvailable()) {
    node.textContent = koreanVoice()
      ? '이 화면은 폰 음성으로 회전 안내를 읽습니다.'
      : '한국어 음성이 기기에 없어 기본 음성으로 읽습니다(안드로이드 설정 → 텍스트 음성 변환).'
    return
  }
  node.textContent = s.ttsWebhookUrl
    ? 'Even 앱 화면에는 음성 엔진이 없어 MacroDroid 웹훅이 이어폰으로 안내합니다.'
    : NO_SPEECH_TEXT
}

export function setStatus(kind: StatusKind, text: string): void {
  const node = $('#status')
  node.dataset.kind = kind
  node.textContent = text
}

/** 위쪽 GPS 알약: "위치 GPS · 3분 전". */
export function setGps(fix: GeoFix | null, note?: string): void {
  const node = $('#gps-pill')
  if (note) {
    node.textContent = note
    node.dataset.kind = 'warn'
    return
  }
  if (!fix) {
    node.textContent = '위치 없음'
    node.dataset.kind = 'error'
    return
  }
  node.textContent = `위치 ${fix.source === 'gps' ? 'GPS' : '중계'} · ${ageText(Date.now() - fix.updatedAt)}`
  node.dataset.kind = 'ok'
}

export function showHere(fix: GeoFix | null, note?: string): void {
  lastFix = fix
  setGps(fix, note)
  const line = $('#here-line')
  const age = $('#here-age')
  if (!fix) {
    line.textContent = note ?? '위치를 아직 받지 못했습니다. 폰 GPS 를 켜거나 설정에 MacroDroid 위치를 넣어 주세요.'
    age.textContent = '–'
    age.dataset.kind = 'error'
    return
  }
  const where = isCoordinate(fix.lat, fix.lon) ? formatCoordinate(fix) : '알 수 없음'
  const acc = fix.accuracy ? ` · 오차 ±${Math.round(fix.accuracy)}m` : ''
  line.textContent = `${where}${acc}`
  age.textContent = `${fix.source === 'gps' ? 'GPS' : 'MacroDroid 중계'} · ${ageText(Date.now() - fix.updatedAt)}`
  age.dataset.kind = 'ok'
}

export function setRelayNote(text: string, kind?: 'ok' | 'error'): void {
  const node = $('#relay-note')
  node.textContent = text
  if (kind) node.dataset.kind = kind
  else delete node.dataset.kind
}

export function showRelayCheck(text: string, kind: 'ok' | 'error' | 'busy'): void {
  const node = $('#relay-check-note')
  node.textContent = text
  node.dataset.kind = kind === 'busy' ? '' : kind
}

export function showSaveNote(text: string, kind?: 'ok' | 'error'): void {
  const node = $('#save-note')
  node.textContent = text
  if (kind) node.dataset.kind = kind
  else delete node.dataset.kind
}

export function showSearchNote(text: string, kind?: 'ok' | 'error'): void {
  const node = $('#search-note')
  node.textContent = text
  if (kind) node.dataset.kind = kind
  else delete node.dataset.kind
}

export function showRouteNote(text: string, kind?: 'ok' | 'error'): void {
  const node = $('#route-note')
  node.textContent = text
  if (kind) node.dataset.kind = kind
  else delete node.dataset.kind
}

export function setModeButtons(mode: TravelMode): void {
  for (const btn of Array.from(document.querySelectorAll<HTMLButtonElement>('.seg-btn'))) {
    btn.setAttribute('aria-pressed', btn.dataset.mode === mode ? 'true' : 'false')
  }
}

export function setQuery(q: string): void {
  $<HTMLInputElement>('#q').value = q
}

/** 설정 폼에 지금 적힌 위치 주소(저장 버튼이 이 값을 쓴다). */
export function relayLinkValue(): string {
  return $<HTMLInputElement>('#set-relay-link')?.value.trim() ?? ''
}

/** 경로 카드의 지금 남은 거리·시간(걷는 동안 매 초 갱신). */
export function setLive(distance: number, duration: number, navigating: boolean): void {
  const meta = $('#route-meta')
  if (!meta) return
  const mode = lastRoute?.mode ?? current.mode
  meta.textContent = `${MODE_LABEL[mode]} · ${formatDistance(distance)} · ${formatDuration(duration)}${navigating ? ' 남음' : ''}`
  meta.dataset.kind = navigating ? 'ok' : ''
}

// ── 검색 결과 ─────────────────────────────────────────────────────────────

function placeRow(place: SavedPlace, opts: { distance?: number; onPick: () => void; star?: boolean }): HTMLElement {
  const row = document.createElement('div')
  row.className = 'place'
  row.setAttribute('role', 'button')
  row.tabIndex = 0

  const grow = document.createElement('div')
  grow.className = 'grow'
  const name = document.createElement('div')
  name.className = 'name'
  name.textContent = place.name
  const addr = document.createElement('div')
  addr.className = 'addr'
  addr.textContent = place.address || ' '
  grow.append(name, addr)
  row.append(grow)

  if (opts.distance !== undefined) {
    const dist = document.createElement('span')
    dist.className = 'dist'
    dist.textContent = formatDistance(opts.distance)
    row.append(dist)
  }

  if (opts.star) {
    const star = document.createElement('button')
    star.type = 'button'
    star.className = 'star'
    const on = favorites.some((f) => samePlace(f, place))
    star.setAttribute('aria-pressed', on ? 'true' : 'false')
    star.setAttribute('aria-label', on ? '즐겨찾기에서 빼기' : '즐겨찾기에 넣기')
    star.textContent = on ? '★' : '☆'
    star.addEventListener('click', (e) => {
      e.stopPropagation()
      handlers.onToggleFavorite(place)
    })
    row.append(star)
  }

  const pick = () => opts.onPick()
  row.addEventListener('click', pick)
  row.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      pick()
    }
  })
  return row
}

function samePlace(a: SavedPlace, b: SavedPlace): boolean {
  return (
    a.name.trim().toLowerCase() === b.name.trim().toLowerCase() &&
    Math.abs(a.lat - b.lat) < 0.0005 &&
    Math.abs(a.lon - b.lon) < 0.0005
  )
}

/** 검색 결과 목록(별 버튼 포함). */
export function renderResults(places: readonly Place[], query: string): void {
  const box = $('#results')
  box.textContent = ''
  box.hidden = false
  if (!places.length) {
    const p = document.createElement('p')
    p.className = 'empty'
    p.textContent = `“${query}” 로 찾은 곳이 없습니다.`
    box.append(p)
    return
  }
  for (const place of places) {
    box.append(
      placeRow(
        { name: place.name, address: place.address, lat: place.lat, lon: place.lon },
        { ...(place.distance === undefined ? {} : { distance: place.distance }), star: true, onPick: () => handlers.onPick(place) },
      ),
    )
  }
}

export function clearResults(): void {
  const box = $('#results')
  box.textContent = ''
  box.hidden = true
}

/** 즐겨찾기 자리(집·회사)와 최근 목적지. */
export function setPlaces(next: { favorites: SavedPlace[]; recent: SavedPlace[] }): void {
  favorites = next.favorites.slice()
  recent = next.recent.slice()
  renderSlots()
  renderRecent()
}

export const SLOTS = ['집', '회사'] as const

function renderSlots(): void {
  const box = $('#slot-row')
  box.textContent = ''
  for (const slot of SLOTS) {
    const saved = favorites.find((f) => f.name.trim() === slot) ?? null
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.className = 'chip'
    btn.textContent = saved ? `${slot === '집' ? '🏠' : '🏢'} ${slot}` : `＋ ${slot}`
    if (saved) btn.title = `${saved.name} · ${saved.address}`
    btn.addEventListener('click', () => handlers.onPickSlot(slot))
    box.append(btn)
  }
  const others = favorites.filter((f) => !SLOTS.includes(f.name.trim() as (typeof SLOTS)[number]))
  for (const place of others.slice(0, 6)) {
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.className = 'chip'
    btn.textContent = `★ ${place.name}`
    btn.addEventListener('click', () => handlers.onPick(place))
    box.append(btn)
  }
}

function renderRecent(): void {
  const box = $('#recent-list')
  box.textContent = ''
  if (!recent.length) {
    const p = document.createElement('p')
    p.className = 'empty'
    p.textContent = '아직 없습니다. 목적지를 고르면 여기에 쌓입니다.'
    box.append(p)
    return
  }
  for (const place of recent) {
    box.append(placeRow(place, { onPick: () => handlers.onPick(place), star: true }))
  }
}

// ── 경로 ─────────────────────────────────────────────────────────────────

/** 지도 앱으로 넘기는 링크 버튼들. */
function renderMapLinks(links: MapLinks | null): void {
  const maps = $('#map-links')
  maps.textContent = ''
  if (!links) return
  for (const [label, href] of [
    ['🗺️ 구글지도', links.google],
    ['🟡 카카오맵', links.kakao],
    ['🟢 네이버지도', links.naver],
  ] as const) {
    const a = document.createElement('a')
    a.className = 'btn'
    a.href = href
    a.target = '_blank'
    a.rel = 'noopener noreferrer'
    a.textContent = label
    maps.append(a)
  }
}

/**
 * 경로를 만들지 못해도 목적지와 지도 앱 버튼은 남긴다.
 * (위치를 못 받았거나 OSRM 이 죽었을 때 길이 아예 없어지면 안 된다.)
 */
export function showDestination(place: SavedPlace, links: MapLinks | null): void {
  lastRoute = null
  lastProgress = null
  const card = $('#route-card')
  card.hidden = false
  $('#route-title').textContent = place.name || '목적지'
  $('#route-meta').textContent = '지도 앱으로 열기'
  renderMapLinks(links)
  $('#steps').textContent = ''
  setNavigating(false)
}

export function showRoute(route: Route | null, links: MapLinks | null): void {
  lastRoute = route
  const card = $('#route-card')
  if (!route) {
    card.hidden = true
    lastProgress = null
    return
  }
  card.hidden = false
  $('#route-title').textContent = route.destination.name || '목적지'
  $('#route-meta').textContent = `${MODE_LABEL[route.mode]} · ${formatDistance(route.distance)} · ${formatDuration(route.duration)}`

  const maps = $('#map-links')
  maps.textContent = ''
  renderMapLinks(links)
  const list = $('#steps')
  list.textContent = ''
  route.steps.forEach((step, i) => {
    const li = document.createElement('li')
    li.dataset.step = String(i)
    const ico = document.createElement('span')
    ico.className = 'ico'
    ico.textContent = ICON_PHONE[step.kind] ?? '•'
    const txt = document.createElement('span')
    txt.className = 'txt'
    txt.textContent = step.road ? `${step.instruction} · ${step.road}` : step.instruction
    const d = document.createElement('span')
    d.className = 'd'
    d.textContent = i === 0 ? '출발' : formatDistance(step.distance)
    li.append(ico, txt, d)
    list.append(li)
  })
  showRouteNote(
    route.mode === 'foot'
      ? '도보 시간은 4.8km/h 기준으로 계산했습니다. 공개 OSRM 데모는 도보·차량에 같은 도로망을 씁니다.'
      : '차량 경로는 OSRM 데모 서버 기준입니다(실시간 교통 반영 없음).',
  )
  setNavigating(false)
  setStepProgress(route, null, null)
}

/** 지금 구간을 목록에 표시한다(지난 구간은 흐리게, 지금 구간은 테두리). */
export function setStepProgress(route: Route | null, progress: RouteProgress | null, preview: number | null): void {
  if (!route) return
  lastRoute = route
  lastProgress = progress
  previewIndex = preview
  const focus = preview ?? progress?.index ?? 0
  const list = $('#steps')
  for (const li of Array.from(list.children) as HTMLElement[]) {
    const i = Number(li.dataset.step)
    li.classList.toggle('on', i === focus)
    li.classList.toggle('done', progress !== null && !progress.arrived && i < progress.index)
  }
  const at = list.querySelector('.on') as HTMLElement | null
  if (at && typeof at.scrollIntoView === 'function') at.scrollIntoView({ block: 'nearest' })
}

export function setNavigating(on: boolean, arrived = false): void {
  const start = $<HTMLButtonElement>('#start-btn')
  const stop = $<HTMLButtonElement>('#stop-btn')
  start.disabled = on
  stop.disabled = !on
  if (arrived) {
    start.textContent = '▶ 다시 안내'
    stop.disabled = false
  } else {
    start.textContent = '▶ 안내 시작'
  }
}

/** 지금 떠 있는 경로(테스트·다음 걸음용). */
export function currentRoute(): Route | null {
  return lastRoute
}

export function currentProgress(): RouteProgress | null {
  return lastProgress
}

export function currentPreview(): number | null {
  return previewIndex
}

export function currentFix(): GeoFix | null {
  return lastFix
}

/** 안경 폰트 기준 폭 계산. */
export function lensGeometry() {
  const g = centerGeometry()
  return { maxWidth: g.maxWidth, maxLines: g.maxLines, measure: getTextWidth }
}

export function speakNow(text: string, rate: number): boolean {
  return speak(text, rate)
}

export function stopVoice(): void {
  stopSpeaking()
}

export function ttsSample(): string {
  return TTS_SAMPLE
}

export function etaText(seconds: number): string {
  return formatEta(seconds)
}
