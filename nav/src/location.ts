// 지금 어디인가 — 두 겹으로 받는다.
//
//   1) 폰의 GPS: navigator.geolocation. 크롬·삼성 인터넷에서는 그대로 되고,
//      Even 앱의 WebView 에서는 막히거나 느릴 때가 있다(거부는 조용히 실패한다).
//   2) MacroDroid 가 자기 폰 위치를 밀어 넣은 중계(?action=location): Even 앱
//      안에서 확실히 되는 길이다. 4초마다 읽어 GPS 가 멈춘 자리를 메운다.
//
// 둘 중 더 새로운 좌표를 쓴다. 어느 쪽도 없으면 위치는 없는 것이고, 안경에는
// 그 사실을 적는다 — 위치를 지어내지 않는다.

import { isCoordinate, type LatLon } from './geo'

export interface GeoFix extends LatLon {
  accuracy?: number
  /** GPS 가 알려 준 이동 방향(0..360, 북 기준). 모르면 없거나 -1. */
  heading?: number
  /** 이동 속도(m/s) — 서 있으면 방향을 믿지 않는다. */
  speed?: number
  source: 'gps' | 'relay'
  updatedAt: number
}

export const DEFAULT_RELAY_URL = 'https://txdenton.vercel.app/api/relay'
/** 중계 위치를 읽는 간격 — 안내 중 위치가 12초씩 멈춰 보이지 않도록 4초마다. */
export const RELAY_POLL_MS = 4_000
/** GPS 가 이보다 새로우면 중계를 부르지 않는다(배터리·요청 아끼기). 4초 폴링에 맞춘다. */
export const GPS_FRESH_SKIP_MS = 4_000
/** 첫 GPS 를 이만큼 기다리고, 안 오면 중계 값으로 시작한다. */
export const GPS_TIMEOUT_MS = 8000
/** 이보다 오래된 좌표는 "지금"이 아니다. */
export const FIX_STALE_MS = 120_000
export const RELAY_TIMEOUT_MS = 5000
/** 중계는 하루를 보관한다. 그보다 오래된 값은 없는 것으로 본다. */
export const RELAY_MAX_AGE_MS = 24 * 60 * 60 * 1000
/** 걸어서 3m 도 안 움직였으면 그대로 둔다(화면 떨림 방지). */
export const MIN_MOVE_M = 3

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

export interface GeolocationLike {
  getCurrentPosition: (
    ok: (p: { coords: { latitude: number; longitude: number; accuracy?: number } }) => void,
    fail?: (e: unknown) => void,
    opts?: PositionOptions,
  ) => void
  watchPosition?: (
    ok: (p: { coords: { latitude: number; longitude: number; accuracy?: number } }) => void,
    fail?: (e: unknown) => void,
    opts?: PositionOptions,
  ) => number
  clearWatch?: (id: number) => void
}

/** 중계 주소에서 방 이름(token)을 뽑는다. 전체 URL 을 붙여넣어도 된다. */
export function parseLocationLink(text: string): { relayUrl: string; token: string } | null {
  const raw = String(text ?? '').trim()
  if (!raw) return null
  try {
    const url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`)
    const token = (url.searchParams.get('token') || '').trim()
    if (!token) return null
    // 주소에서 쿼리를 떼어 base 로 쓴다.
    const base = `${url.origin}${url.pathname}`
    return { relayUrl: base, token }
  } catch {
    return null
  }
}

/** 중계 위치 읽기 URL(`action=location`, 좌표 없이 = 저장된 값). */
export function relayLocationUrl(relayUrl: string, token: string): string {
  const base = String(relayUrl ?? '').trim()
  if (!base || !token) return ''
  try {
    const url = new URL(base)
    url.searchParams.set('action', 'location')
    url.searchParams.set('token', token)
    return url.toString()
  } catch {
    return ''
  }
}

/**
 * MacroDroid 매크로에 붙여넣을 한 줄(좌표를 밀어 넣는 쪽). 화면 안내에 쓴다.
 */
export function macroPushUrl(relayUrl: string, token: string): string {
  const base = relayLocationUrl(relayUrl, token)
  return base ? `${base}&lat=[last_loc_lat]&lon=[last_loc_long]` : ''
}

function parseTime(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string') {
    const at = Date.parse(value)
    if (Number.isFinite(at)) return at
  }
  return NaN
}

/** 중계의 답 → 좌표. `hasLocation` 이 아니면 null. */
export function parseRelayFix(json: unknown, now: number = Date.now()): GeoFix | null {
  if (!json || typeof json !== 'object' || Array.isArray(json)) return null
  const body = json as Record<string, unknown>
  if (body.ok !== true || body.hasLocation !== true) return null
  const lat = Number(body.lat)
  const lon = Number(body.lon)
  if (!isCoordinate(lat, lon)) return null
  let at = parseTime(body.updatedAt)
  if (!Number.isFinite(at)) {
    const age = Number(body.ageMs)
    at = Number.isFinite(age) && age >= 0 ? now - age : now
  }
  if (now - at > RELAY_MAX_AGE_MS) return null
  const acc = Number(body.accuracy)
  return {
    lat,
    lon,
    ...(Number.isFinite(acc) && acc >= 0 ? { accuracy: Math.round(acc) } : {}),
    source: 'relay',
    updatedAt: at,
  }
}

/** 브라우저 위치 → 좌표. */
export function fixFromPosition(
  position:
    | { coords?: { latitude?: number; longitude?: number; accuracy?: number; heading?: number; speed?: number } }
    | null
    | undefined,
  now: number = Date.now(),
): GeoFix | null {
  const lat = position?.coords?.latitude
  const lon = position?.coords?.longitude
  if (!isCoordinate(lat, lon)) return null
  const acc = position?.coords?.accuracy
  const heading = position?.coords?.heading
  const speed = position?.coords?.speed
  return {
    lat: lat as number,
    lon: lon as number,
    ...(typeof acc === 'number' && Number.isFinite(acc) && acc >= 0 ? { accuracy: Math.round(acc) } : {}),
    ...(typeof heading === 'number' && Number.isFinite(heading) && heading >= 0 ? { heading } : {}),
    ...(typeof speed === 'number' && Number.isFinite(speed) && speed >= 0 ? { speed } : {}),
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

/** 이 좌표로 "지금"을 말할 수 있는가. */
export function isFresh(fix: GeoFix | null, now: number = Date.now(), maxAge = FIX_STALE_MS): boolean {
  if (!fix) return false
  const age = now - fix.updatedAt
  return age >= -30_000 && age <= maxAge
}

function defaultFetch(input: string, init?: RequestInit): Promise<Response> {
  const f = (globalThis as { fetch?: typeof fetch }).fetch
  if (!f) return Promise.reject(new Error('fetch is not available here'))
  return f(input, init)
}

function browserGeolocation(): GeolocationLike | null {
  try {
    const geo = (globalThis as { navigator?: { geolocation?: GeolocationLike } }).navigator?.geolocation
    return geo && typeof geo.getCurrentPosition === 'function' ? geo : null
  } catch {
    return null
  }
}

export interface MonitorDeps {
  relayUrl: string
  token: string
  onFix: (fix: GeoFix) => void
  /** 중계 상태가 바뀔 때(연결됨/값 없음/못 닿음). */
  onRelay?: (state: 'ok' | 'empty' | 'error' | 'off') => void
  fetchImpl?: FetchLike
  geolocation?: GeolocationLike | null
  now?: () => number
  setIntervalFn?: (fn: () => void, ms: number) => unknown
  clearIntervalFn?: (id: unknown) => void
}

/**
 * GPS 와 중계를 함께 보는 감시자. 한 번 시작하면 stop() 까지 돈다.
 * Even 앱 WebView 에서 GPS 가 막혀도 4초마다 중계를 읽으므로 안내가 멈추지 않는다.
 */
export class LocationMonitor {
  private gps: GeoFix | null = null
  private relay: GeoFix | null = null
  private current: GeoFix | null = null
  private watchId: number | null = null
  private timer: unknown = null
  private started = false
  private polling = false
  private readonly fetchImpl: FetchLike
  private readonly geo: GeolocationLike | null
  private readonly now: () => number
  private readonly setIntervalFn: (fn: () => void, ms: number) => unknown
  private readonly clearIntervalFn: (id: unknown) => void

  constructor(private deps: MonitorDeps) {
    this.fetchImpl = deps.fetchImpl ?? defaultFetch
    this.geo = deps.geolocation === undefined ? browserGeolocation() : deps.geolocation
    this.now = deps.now ?? Date.now
    this.setIntervalFn =
      deps.setIntervalFn ?? ((fn, ms) => setInterval(fn, ms) as unknown as number)
    this.clearIntervalFn =
      deps.clearIntervalFn ?? ((id) => clearInterval(id as number))
  }

  /** 지금까지 받은 것 중 가장 새로운 좌표. */
  best(): GeoFix | null {
    return fresher(this.gps, this.relay)
  }

  get gpsFix(): GeoFix | null {
    return this.gps
  }

  get relayFix(): GeoFix | null {
    return this.relay
  }

  start(): void {
    if (this.started) return
    this.started = true
    // 중계를 먼저 한 번 읽는다: Even 앱에서 GPS 가 막힌 경우 이 값이 유일한 출발점이다.
    void this.pollRelay()
    this.getCurrent()
    if (this.geo?.watchPosition) {
      try {
        this.watchId = this.geo.watchPosition(
          (position) => this.acceptGps(fixFromPosition(position, this.now())),
          () => undefined,
          { enableHighAccuracy: true, maximumAge: 5000, timeout: 15_000 },
        )
      } catch {
        this.watchId = null
      }
    }
    this.timer = this.setIntervalFn(() => {
      this.pollRelay()
      // GPS 가 오래 잠잠하면 한 번 더 직접 물어본다(감시가 조용히 죽는 경우).
      if (!this.gps || this.now() - this.gps.updatedAt > 15_000) this.getCurrent()
    }, RELAY_POLL_MS)
  }

  stop(): void {
    this.started = false
    if (this.timer !== null) {
      this.clearIntervalFn(this.timer)
      this.timer = null
    }
    if (this.watchId !== null && this.geo?.clearWatch) {
      try {
        this.geo.clearWatch(this.watchId)
      } catch {
        /* ignore */
      }
      this.watchId = null
    }
  }

  /**
   * 손으로 한 번 갱신(톡). GPS 와 중계를 모두 다시 읽고, **둘 다 끝난 뒤** 지금
   * 좌표를 돌려준다 — 부르는 쪽이 응답 전에 옛 좌표로 그리지 않게 하기 위해서다.
   */
  async refresh(): Promise<GeoFix | null> {
    await Promise.all([this.getCurrentOnce(), this.pollRelay(true)])
    return this.best()
  }

  /**
   * 화면·앱 복귀용 — 백그라운드에서 밀린 setInterval 을 기다리지 않고 중계 위치를
   * 바로 한 번 읽는다(GPS 가 방금 왔어도 건너뛰지 않는다).
   */
  async pollRelayNow(): Promise<void> {
    await this.pollRelay(true)
  }

  /** 화면·앱 복귀용 — GPS 콜백도 한 번 직접 묻는다(오래 걸려도 중계를 막지 않는다). */
  requestGpsNow(): void {
    this.getCurrent()
  }

  /** getCurrentPosition 은 콜백이 안 올 수도 있어 한 번만 기다리는 Promise 로 감싼다. */
  private getCurrentOnce(): Promise<void> {
    if (!this.geo) return Promise.resolve()
    const geo = this.geo
    return new Promise<void>((resolve) => {
      let done = false
      let timer: ReturnType<typeof setTimeout> | null = null
      const finish = () => {
        if (done) return
        done = true
        if (timer) clearTimeout(timer)
        resolve()
      }
      timer = setTimeout(finish, GPS_TIMEOUT_MS + 500)
      // node 테스트에서는 이 타이머가 프로세스를 붙잡지 않게 한다.
      ;(timer as unknown as { unref?: () => void }).unref?.()
      try {
        geo.getCurrentPosition(
          (position) => {
            this.acceptGps(fixFromPosition(position, this.now()))
            finish()
          },
          () => finish(),
          { enableHighAccuracy: true, maximumAge: 5000, timeout: GPS_TIMEOUT_MS },
        )
      } catch {
        finish()
      }
    })
  }

  private getCurrent(): void {
    if (!this.geo) return
    const timeout = GPS_TIMEOUT_MS
    try {
      this.geo.getCurrentPosition(
        (position) => this.acceptGps(fixFromPosition(position, this.now())),
        () => undefined,
        { enableHighAccuracy: true, maximumAge: 5000, timeout },
      )
    } catch {
      /* 위치 권한이 없거나 WebView 가 막았다 — 조용히 넘어간다 */
    }
  }

  private acceptGps(fix: GeoFix | null): void {
    if (!fix) return
    this.gps = fix
    this.emit(fix)
  }

  private async pollRelay(force = false): Promise<void> {
    if (this.polling) return
    const token = String(this.deps.token ?? '').trim()
    if (!token || !this.deps.relayUrl) {
      this.deps.onRelay?.('off')
      return
    }
    // GPS 가 방금 들어왔으면 굳이 중계를 부르지 않는다(단, 손으로 갱신하면 부른다).
    if (!force && this.gps && this.now() - this.gps.updatedAt < GPS_FRESH_SKIP_MS) return
    const url = relayLocationUrl(this.deps.relayUrl, token)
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
      const json = await res.json()
      const fix = parseRelayFix(json, this.now())
      if (!fix) {
        this.deps.onRelay?.('empty')
        return
      }
      this.deps.onRelay?.('ok')
      this.relay = fix
      this.emit(fix)
    } catch {
      this.deps.onRelay?.('error')
    } finally {
      this.polling = false
      if (timer) clearTimeout(timer)
    }
  }

  /** 새 좌표를 알린다. 3m 안에서 3초 안이면 같은 자리로 보고 넘긴다. */
  private emit(fix: GeoFix): void {
    const last = this.current
    if (last) {
      const newer = fresher(last, fix)
      if (newer === last) {
        const moved = Math.abs(fix.lat - last.lat) + Math.abs(fix.lon - last.lon)
        // 위도 1도 ≈ 111km → 0.00003도 ≈ 3m
        if (moved < 0.00003 && Math.abs(fix.updatedAt - last.updatedAt) < 3000) return
      }
    }
    const best = this.best()
    if (!best) return
    if (last && fresher(last, best) === last && Math.abs(best.lat - last.lat) < 1e-9 && Math.abs(best.lon - last.lon) < 1e-9) {
      return
    }
    this.current = best
    this.deps.onFix(best)
  }
}
