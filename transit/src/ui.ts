// 폰 화면 — 검색 · 지금 보는 정류장의 도착 · 즐겨찾기 · 설정.
//
// 안경 HUD 와 같은 값을 그린다(같은 Arrival 목록). 여기서는 이모지를 써도 되지만,
// 안경에 가는 글자는 hud.ts 가 글자만 남긴다.

import type { Arrival, ArrivalPayload, StopCandidate } from './arrival'
import { displayName, MAX_FAVORITES, sameStop, type StopRef } from './favorites'
import type { LensGeometry } from './lens'
import { estimateWidth } from './lens'
import { centerGeometry } from './glasses'
import type { Settings } from './settings'

export interface UiHandlers {
  onSearch: (query: string) => void
  onNear: () => void
  onPick: (candidate: StopCandidate) => void
  onRefresh: () => void
  onToggleAuto: () => void
  onToggleFavorite: (stop: StopRef) => void
  onSelectFavorite: (stop: StopRef) => void
  onRenameFavorite: (stop: StopRef) => void
  onRemoveFavorite: (stop: StopRef) => void
  onSave: (next: Settings, locationInput: string) => void
  onCheckRelay: (text: string) => void
}

export type NoteKind = 'ok' | 'error' | 'busy' | 'warn' | ''

function $(id: string): HTMLElement | null {
  return typeof document === 'undefined' ? null : document.getElementById(id)
}

export function lensGeometry(): LensGeometry {
  const geo = centerGeometry()
  return { maxWidth: geo.maxWidth, maxLines: geo.maxLines, measure: estimateWidth }
}

export function setStatus(kind: string, text: string): void {
  const node = $('status')
  if (!node) return
  node.dataset.kind = kind
  node.textContent = text
}

export function setGps(text: string, kind: NoteKind = ''): void {
  const node = $('gps-pill')
  if (!node) return
  node.textContent = text
  if (kind) node.dataset.kind = kind
  else delete node.dataset.kind
}

export function setRelayNote(text: string, kind: NoteKind = ''): void {
  const node = $('relay-note')
  if (!node) return
  node.textContent = text
  if (kind) node.dataset.kind = kind
  else delete node.dataset.kind
}

export function setSearchNote(text: string, kind: NoteKind = ''): void {
  const node = $('search-note')
  if (!node) return
  node.textContent = text
  if (kind) node.dataset.kind = kind
  else delete node.dataset.kind
}

export function showSaveNote(text: string, kind: NoteKind = ''): void {
  const node = $('save-note')
  if (!node) return
  node.textContent = text
  if (kind) node.dataset.kind = kind
  else delete node.dataset.kind
}

export function showRelayCheck(text: string, kind: NoteKind = ''): void {
  const node = $('relay-check-note')
  if (!node) return
  node.textContent = text
  if (kind) node.dataset.kind = kind
  else delete node.dataset.kind
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (className) node.className = className
  return node
}

function distanceText(item: StopCandidate): string {
  if (item.distance !== undefined) return item.distance < 1000 ? `${item.distance}m` : `${(item.distance / 1000).toFixed(1)}km`
  if (item.walkSec !== undefined) return `도보 ${Math.max(1, Math.round(item.walkSec / 60))}분`
  return ''
}

/** 검색·주변 결과 목록. */
export function renderCandidates(list: readonly StopCandidate[], onPick: (item: StopCandidate) => void): void {
  const box = $('results')
  if (!box) return
  box.textContent = ''
  if (!list.length) {
    box.hidden = true
    return
  }
  box.hidden = false
  // 중계가 이미 쓸 만한 순서(이름 일치 → 역 → 가까운 순)로 준다.
  for (const item of list) {
    const row = el('div', 'place')
    const kind = el('span', item.kind === 'subway' ? 'kind subway' : 'kind')
    if (item.kind === 'subway') {
      kind.textContent = item.lines && item.lines.length ? item.lines.join('·') : '지하철'
    } else {
      kind.textContent = item.region || '버스'
    }
    if (item.noArs) {
      kind.className = 'kind off'
      kind.textContent = 'ARS 없음'
    }
    const grow = el('div', 'grow')
    const name = el('div', 'name')
    name.textContent = item.name
    const addr = el('div', 'addr')
    addr.textContent = [item.kind === 'subway' ? '지하철역' : '버스 정류장', item.region].filter(Boolean).join(' · ')
    grow.append(name, addr)
    const dist = el('div', 'dist')
    dist.textContent = distanceText(item)
    row.append(kind, grow, dist)
    row.addEventListener('click', () => onPick(item))
    box.append(row)
  }
}

/** 즐겨찾기 목록 — 누르면 그 정류장으로, ✎ 이름표, ✕ 삭제. */
export function renderFavorites(
  list: readonly StopRef[],
  current: StopRef | null,
  handlers: Pick<UiHandlers, 'onSelectFavorite' | 'onRenameFavorite' | 'onRemoveFavorite'>,
): void {
  const box = $('favorites')
  const count = $('fav-count')
  if (count) count.textContent = `${list.length}/${MAX_FAVORITES}`
  if (!box) return
  box.textContent = ''
  if (!list.length) {
    const empty = el('p', 'empty big')
    empty.textContent = '아직 없습니다. 검색해서 “☆ 즐겨찾기”를 누르면 안경에서 쓸기로 넘길 수 있습니다.'
    box.append(empty)
    return
  }
  for (const stop of list) {
    const row = el('div', sameStop(stop, current) ? 'fav on' : 'fav')
    const grow = el('div', 'grow')
    const name = el('div', 'name')
    name.textContent = displayName(stop)
    const sub = el('div', 'sub')
    sub.textContent = [stop.kind === 'subway' ? '지하철' : stop.arsId ? `버스 ${stop.arsId}` : '버스', stop.label ? stop.name : '']
      .filter(Boolean)
      .join(' · ')
    grow.append(name, sub)
    grow.addEventListener('click', () => handlers.onSelectFavorite(stop))
    const rename = el('button', 'ghost')
    rename.type = 'button'
    rename.textContent = '✎'
    rename.title = '이름표'
    rename.addEventListener('click', () => handlers.onRenameFavorite(stop))
    const del = el('button', 'ghost')
    del.type = 'button'
    del.textContent = '✕'
    del.title = '즐겨찾기에서 빼기'
    del.addEventListener('click', () => handlers.onRemoveFavorite(stop))
    row.append(grow, rename, del)
    box.append(row)
  }
}

function arrivalRow(item: Arrival): HTMLElement {
  const row = el('div', item.last ? 'arr last' : 'arr')
  const route = el('span', item.kind === 'subway' ? 'route subway' : 'route')
  route.textContent = item.kind === 'subway' ? item.route : /^[A-Z]?\d+(-\d+)?$/.test(item.route) ? `${item.route}번` : item.route
  const eta = el('span', item.etaSec !== null && item.etaSec <= 120 ? 'eta soon' : 'eta')
  eta.textContent = item.etaText
  const where = el('span', 'where')
  const bits: string[] = []
  if (item.dir) bits.push(item.dir)
  if (item.stops !== null && item.stops !== undefined && item.stops > 0) bits.push(`${item.stops}정거장`)
  if (item.kind === 'subway' && item.where) bits.push(item.where)
  if (item.last) bits.push('막차')
  where.textContent = bits.join(' · ')
  row.append(route, eta, where)
  return row
}

/** 지금 보는 정류장의 도착 목록. */
export function renderNow(stop: StopRef | null, payload: ArrivalPayload | null, busy: boolean, note: string): void {
  const name = $('now-name')
  const mode = $('now-mode')
  const box = $('now-arrivals')
  const foot = $('now-note')
  if (name) {
    name.textContent = stop ? displayName(stop) : '아직 고르지 않았습니다. 아래에서 정류장이나 역을 찾아보세요.'
  }
  if (mode) {
    mode.textContent = !stop ? '–' : stop.kind === 'subway' ? '지하철' : '버스'
    mode.dataset.kind = stop ? 'ok' : ''
  }
  if (box) {
    box.textContent = ''
    if (payload && payload.arrivals.length) {
      for (const item of payload.arrivals) box.append(arrivalRow(item))
    } else {
      const empty = el('p', 'empty big')
      empty.textContent = busy ? '불러오는 중…' : note || (stop ? '도착 예정이 없습니다.' : '정류장을 고르면 도착이 뜹니다.')
      box.append(empty)
    }
  }
  if (foot) {
    foot.textContent = payload
      ? [payload.source, payload.warning || payload.note].filter(Boolean).join(' · ')
      : note
    foot.dataset.kind = payload && payload.warning ? 'error' : ''
  }
}

export function syncAuto(auto: boolean, seconds: number): void {
  const node = $('auto-btn')
  if (!node) return
  node.textContent = auto ? `자동 ${seconds}초` : '자동 꺼짐'
  node.setAttribute('aria-pressed', auto ? 'true' : 'false')
}

export function syncFavoriteButton(isFavorite: boolean): void {
  const node = $('fav-toggle')
  if (!node) return
  node.textContent = isFavorite ? '★ 즐겨찾기됨' : '☆ 즐겨찾기'
  node.setAttribute('aria-pressed', isFavorite ? 'true' : 'false')
}

export function syncSettings(settings: Settings): void {
  const relay = $('set-relay') as HTMLInputElement | null
  const token = $('set-token') as HTMLInputElement | null
  const key = $('set-key') as HTMLInputElement | null
  const auto = $('set-auto') as HTMLSelectElement | null
  if (relay) relay.value = settings.relayUrl
  if (token) token.value = settings.locationToken
  if (key) key.value = settings.dataKey
  if (auto) auto.value = settings.auto ? String(settings.autoSeconds) : '0'
}

export function relayInputs(): { relay: string; token: string; key: string; auto: string } {
  const relay = $('set-relay') as HTMLInputElement | null
  const token = $('set-token') as HTMLInputElement | null
  const key = $('set-key') as HTMLInputElement | null
  const auto = $('set-auto') as HTMLSelectElement | null
  return {
    relay: relay ? relay.value : '',
    token: token ? token.value : '',
    key: key ? key.value : '',
    auto: auto ? auto.value : '25',
  }
}

export function mountUi(settings: Settings, isReal: boolean, handlers: UiHandlers): void {
  if (typeof document === 'undefined') return

  const previewNote = $('preview-note')
  if (previewNote) previewNote.hidden = isReal

  // Even 앱 안(WebView)에서도 미리보기는 안경에 보내는 화면을 그대로 보여 준다.
  const lensHint = $('lens-hint')
  if (lensHint && isReal) {
    lensHint.textContent =
      '안경에 보내는 화면을 그대로 보여 줍니다 — 위 칸 정류장 이름·몇 번째·갱신 시각, 가운데 칸 도착 4줄, 아래 칸 조작 안내. 조작은 안경에서 쓸기·톡으로 합니다.'
  }

  const form = $('search-form') as HTMLFormElement | null
  const input = $('q') as HTMLInputElement | null
  form?.addEventListener('submit', (event) => {
    event.preventDefault()
    const query = input ? input.value.trim() : ''
    if (!query) {
      setSearchNote('찾을 정류장이나 역 이름을 적어 주세요.', 'error')
      return
    }
    handlers.onSearch(query)
  })

  $('near-btn')?.addEventListener('click', () => handlers.onNear())
  $('refresh-btn')?.addEventListener('click', () => handlers.onRefresh())
  $('auto-btn')?.addEventListener('click', () => handlers.onToggleAuto())
  $('fav-toggle')?.addEventListener('click', () => {
    const stop = currentStop
    if (stop) handlers.onToggleFavorite(stop)
  })

  const settingsForm = $('settings-form') as HTMLFormElement | null
  settingsForm?.addEventListener('submit', (event) => {
    event.preventDefault()
    const values = relayInputs()
    const autoStep = Number(values.auto)
    const next: Settings = {
      ...settings,
      relayUrl: values.relay.trim() || settings.relayUrl,
      auto: autoStep > 0,
      autoSeconds: (autoStep > 0 ? autoStep : settings.autoSeconds) as Settings['autoSeconds'],
      dataKey: values.key.trim(),
    }
    handlers.onSave(next, values.token.trim())
  })

  $('relay-check-btn')?.addEventListener('click', () => {
    const values = relayInputs()
    handlers.onCheckRelay(values.token.trim() || values.relay.trim())
  })

  syncSettings(settings)
  syncAuto(settings.auto, settings.autoSeconds)
}

/**
 * mountUi 안에서 “지금 보는 정류장”을 알아야 즐겨찾기 단추가 동작한다.
 * main 이 select 때마다 이 값을 바꾼다.
 */
let currentStop: StopRef | null = null

export function setCurrentStop(stop: StopRef | null): void {
  currentStop = stop
}
