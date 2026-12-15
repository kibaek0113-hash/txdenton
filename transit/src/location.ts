// 지금 어디인가 — 두 겹으로 받는다.
//
//   1) 폰의 GPS: navigator.geolocation. 크롬·삼성 인터넷에서는 그대로 되고,
//      Even 앱의 WebView 에서는 막히거나 느릴 때가 있다(거부는 조용히 실패한다).
//   2) MacroDroid 가 자기 폰 위치를 밀어 넣은 중계(?action=location): Even 앱
//      안에서 확실히 되는 길이다. 12초마다 읽어 GPS 가 멈춘 자리를 메운다.
//
// 둘 중 더 새로운 좌표를 쓴다. 어느 쪽도 없으면 위치는 없는 것이고, 앱은
// "내 주변" 대신 즐겨찾기와 검색만 보여 준다 — 위치를 지어내지 않는다.

import { locationUrl } from './settings'

export interface GeoFix {
  lat: number
  lon: number
  accuracy?: number
  source: 'gps' | 'relay'
  updatedAt: number
}

/** 중계 위치를 읽는 간격 — GPS 가 신선하면 건너뛴다. */
export const RELAY_POLL_MS = 12_000
/** GPS 가 이보다 새로우면 중계를 부르지 않는다. */
export const GPS_FRESH_SKIP_MS = 6_000
/** 첫 GPS 를 이만큼 기다리고, 안 오면 중계 값으로 시작한다. */
export const GPS_TIMEOUT_MS = 8000
/** 이보다 오래된 좌표는 "지금"이 아니다. */
export const FIX_STALE_MS = 120_000
export const RELAY_TIMEOUT_MS = 5000
/** 중계는 하루를 보관한다. */
export const RELAY_MAX_AGE_MS = 24 * 60 * 60 * 1000

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

export interface PositionLike {
  coords?: { latitude?: number; longitude?: number; accuracy?: number }
}

export interface GeolocationLike {
  getCurrentPosition: (
    ok: (p: PositionLike) => void,
    fail?: (e: unknown) => void,
    opts?: PositionOptions,
  ) => void
  watchPosition?: (ok: (p: PositionLike) => void, fail?: (e: unknown) => void, opts?: PositionOptions) => number
  clearWatch?: (id: number) => void
}

export function isCoordinate(lat: unknown, lon: unknown): boolean {
  const a = Number(lat)
  const b = Number(lon)
  return Number.isFinite(a) && Number.isFinite(b) && Math.abs(a) <= 90 && Math.abs(b) <= 180 && !(a === 0 && b === 0)
}

/** 중계의 답 → 좌표. `hasLocation` 이 아니면 null. */
export function parseRelayFix(json: unknown, now: number = Date.now()): GeoFix | null {
  if (!json || typeof json !== 'object' || Array.isArray(json)) return null
  const body = json as Record<string, unknown>
  if (body.ok !== true || body.hasLocation !== true) return null
  if (!isCoordinate(body.lat, body.lon)) return null
  let at = typeof body.updatedAt === 'string' ? Date.parse(body.updatedAt) : NaN
  if (!Number.isFinite(at)) {
    const age = Number(body.ageMs)
    at = Number.isFinite(age) && age >= 0 ? now - age : now
  }
  if (now - at > RELAY_MAX_AGE_MS) return null
  const acc = Number(body.accuracy)
  return {
    lat: Number(body.lat),
    lon: Number(body.lon),
    ...(Number.isFinite(acc) && acc >= 0 ? { accuracy: Math.round(acc) } : {}),
    source: 'relay',
    updatedAt: at,
  }
}

/** 브라우저 위치 → 좌표. */
export function fixFromPosition(position: PositionLike | null | undefined, now: number = Date.now()): GeoFix | null {
  if (!isCoordinate(position?.coords?.latitude, position?.coords?.longitude)) return null
  const acc = Number(position?.coords?.accuracy)
  return {
    lat: Number(position?.coords?.latitude),
    lon: Number(position?.coords?.longitude),
    ...(Number.isFinite(acc) && acc >= 0 ? { accuracy: Math.round(acc) } : {}),
    source: 'gps',
    updatedAt: now,
  }
}

/** 더 새로운 좌표. 같으면 GPS 를 남긴다(정확도가 보통 더 좋다). */
export function fresher(a: GeoFix | null, b: GeoFix | null): GeoFix | null {
  if (!a) return b
  if (!b) return a
  if (a.updatedAt === b.updatedAt) return a.source === 'gps' ? a : b
  return a.updatedAt > b.updatedAt ? a : b
}

export function isFresh(fix: GeoFix | null, now: number = Date.now(), maxAge = FIX_STALE_MS): boolean {
  if (!fix) return false
  const age = now - fix.updatedAt
  return age >= -30_000 && age <= maxAge
}

function browserGeolocation(): GeolocationLike | null {
  try {
    const geo = (globalThis as { navigator?: { geolocation?: GeolocationLike } }).navigator?.geolocation
    return geo && typeof geo.getCurrentPosition === 'function' ? geo : null
  } catch {
    return null
  }
}

export interface TrackerDeps {
  relayUrl: string
  token: string
  onFix: (fix: GeoFix) => void
  onRelay?: (state: 'ok' | 'empty' | 'error' | 'off') => void
  fetchImpl?: FetchLike
  geolocation?: GeolocationLike | null
  now?: () => number
  setIntervalFn?: (fn: () => void, ms: number) => unknown
  clearIntervalFn?: (id: unknown) => void
}

/** GPS 와 중계를 함께 보는 감시자 — 한 번 start 하면 stop 까지 돈다. */
export class PositionTracker {
  private gps: GeoFix | null = null
  private relay: GeoFix | null = null
  private timer: unknown = null
  private started = false
  private polling = false
  private readonly fetchImpl: FetchLike
  private readonly geo: GeolocationLike | null
  private readonly now: () => number
  private readonly setIntervalFn: (fn: () => void, ms: number) => unknown
  private readonly clearIntervalFn: (id: unknown) => void

  constructor(private deps: TrackerDeps) {
    this.fetchImpl =
      deps.fetchImpl ??
      ((input, init) => {
        const f = (globalThis as { fetch?: typeof fetch }).fetch
        if (!f) return Promise.reject(new Error('fetch is not available here'))
        return f(input, init)
      })
    this.geo = deps.geolocation === undefined ? browserGeolocation() : deps.geolocation
    this.now = deps.now ?? Date.now
    this.setIntervalFn = deps.setIntervalFn ?? ((fn, ms) => setInterval(fn, ms) as unknown as number)
    this.clearIntervalFn = deps.clearIntervalFn ?? ((id) => clearInterval(id as number))
  }

  best(): GeoFix | null {
    return fresher(this.gps, this.relay)
  }

  start(): void {
    if (this.started) return
    this.started = true
    void this.pollRelay()
    this.getCurrent()
    if (this.geo?.watchPosition) {
      try {
        this.geo.watchPosition(
          (position) => this.accept(fixFromPosition(position, this.now())),
          () => undefined,
          { enableHighAccuracy: true, maximumAge: 5000, timeout: 15_000 },
        )
      } catch {
        /* 권한이 없거나 WebView 가 막았다 */
      }
    }
    this.timer = this.setIntervalFn(() => {
      void this.pollRelay()
      if (!this.gps || this.now() - this.gps.updatedAt > 15_000) this.getCurrent()
    }, RELAY_POLL_MS)
  }

  stop(): void {
    this.started = false
    if (this.timer !== null) {
      this.clearIntervalFn(this.timer)
      this.timer = null
    }
  }

  /** 손으로 한 번 갱신(톡·"위치 갱신"). */
  refresh(): void {
    this.getCurrent()
    void this.pollRelay(true)
  }

  private getCurrent(): void {
    if (!this.geo) return
    try {
      this.geo.getCurrentPosition(
        (position) => this.accept(fixFromPosition(position, this.now())),
        () => undefined,
        { enableHighAccuracy: true, maximumAge: 5000, timeout: GPS_TIMEOUT_MS },
      )
    } catch {
      /* 조용히 넘어간다 */
    }
  }

  private accept(fix: GeoFix | null): void {
    if (!fix) return
    this.gps = fix
    this.deps.onFix(fix)
  }

  private async pollRelay(force = false): Promise<void> {
    if (this.polling) return
    const token = String(this.deps.token ?? '').trim()
    if (!token || !this.deps.relayUrl) {
      this.deps.onRelay?.('off')
      return
    }
    if (!force && this.gps && this.now() - this.gps.updatedAt < GPS_FRESH_SKIP_MS) return
    const url = locationUrl(this.deps.relayUrl, token)
    if (!url) return
    this.polling = true
    const controller = typeof AbortController === 'function' ? new AbortController() : undefined
    const timer = controller ? setTimeout(() => controller.abort(), RELAY_TIMEOUT_MS) : undefined
    try {
      const res = await this.fetchImpl(url, {
        headers: { Accept: 'application/json' },
        cache: 'no-store',
        ...(controller ? { signal: controller.signal } : {}),
      })
      if (!res.ok) {
        this.deps.onRelay?.('error')
        return
      }
      const fix = parseRelayFix(await res.json(), this.now())
      if (!fix) {
        this.deps.onRelay?.('empty')
        return
      }
      this.deps.onRelay?.('ok')
      this.relay = fix
      this.deps.onFix(fix)
    } catch {
      this.deps.onRelay?.('error')
    } finally {
      this.polling = false
      if (timer) clearTimeout(timer)
    }
  }
}
