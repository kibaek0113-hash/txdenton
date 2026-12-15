// 폰이 지금 어느 쪽을 보고 있는가(나침반 방위).
//
// 걷는 중에는 "길이 어디로 뻗었나"보다 "내가 어디를 보고 있나"가 중요하다.
// 그래서 그림은 내가 보는 방향이 위(12시)가 되게 돌려 그린다(heading-up).
//
// 방위를 얻는 순서:
//   1) 폰의 나침반 — `deviceorientationabsolute`(절대 방위) 또는 iOS 의
//      `webkitCompassHeading`. 상대 alpha(`deviceorientation` 에 absolute=false)는
//      켤 때의 자리가 0 이라 나침반이 아니므로 쓰지 않는다.
//   2) GPS 가 알려 준 이동 방향(`coords.heading`, 걷고 있을 때만 유효, 모르면 -1).
//   3) 경로가 있으면 지금 위치에서 앞쪽으로 뻗은 방위(길을 위로 두는 그림).
// 셋 다 없으면 방위는 "모름"이고, 그림에는 나침반 대신 사실대로 그 사실이 드러난다.

/** 마지막 나침반 값이 이보다 오래되면 믿지 않는다. */
export const HEADING_STALE_MS = 8000
/** 평균에 쓰는 최근 표본 수·시간(손떨림·자기 간섭을 눅인다). */
export const HEADING_SAMPLE_MAX = 8
export const HEADING_SAMPLE_WINDOW_MS = 3000

/** 0..360 으로 접는다. */
export function normalizeDeg(deg: number): number {
  const d = Number(deg)
  if (!Number.isFinite(d)) return 0
  return ((d % 360) + 360) % 360
}

/** 두 방위의 차이(작은 쪽, 0..180). */
export function angleDelta(a: number, b: number): number {
  const d = Math.abs(normalizeDeg(a) - normalizeDeg(b)) % 360
  return d > 180 ? 360 - d : d
}

/** DeviceOrientationEvent 에서 우리가 보는 값만. */
export interface OrientationLike {
  alpha?: number | null
  beta?: number | null
  gamma?: number | null
  absolute?: boolean | null
  webkitCompassHeading?: number | null
  webkitCompassAccuracy?: number | null
}

/**
 * 한 표본 → 나침반 방위(0..360, 시계방향 북 기준). 나침반이 아니면 null.
 *
 * `absoluteEvent` 는 이 표본이 `deviceorientationabsolute` 로 왔는지 — 안드로이드
 * 크롬은 이 이벤트의 alpha 가 절대 방위(북 기준, 반시계)라 360-alpha 가 나침반이다.
 */
export function headingFromOrientation(
  sample: OrientationLike | null | undefined,
  absoluteEvent = false,
): number | null {
  if (!sample) return null
  const webkit = sample.webkitCompassHeading
  if (typeof webkit === 'number' && Number.isFinite(webkit)) {
    const acc = sample.webkitCompassAccuracy
    // 음수 정확도는 "지금 믿을 수 없다"는 뜻(iOS).
    if (typeof acc === 'number' && Number.isFinite(acc) && acc < 0) return null
    return normalizeDeg(webkit)
  }
  const alpha = sample.alpha
  if (typeof alpha !== 'number' || !Number.isFinite(alpha)) return null
  if (!absoluteEvent && sample.absolute !== true) return null
  return normalizeDeg(360 - alpha)
}

/** 원형 평균 — 350°와 10°의 평균이 0°가 되게. */
export function circularMean(values: readonly number[]): number | null {
  if (!values.length) return null
  let x = 0
  let y = 0
  for (const value of values) {
    const rad = (normalizeDeg(value) * Math.PI) / 180
    x += Math.cos(rad)
    y += Math.sin(rad)
  }
  if (Math.abs(x) < 1e-9 && Math.abs(y) < 1e-9) return null
  return normalizeDeg((Math.atan2(y, x) * 180) / Math.PI)
}

/**
 * 그릴 때 쓸 방위 하나. 나침반 → GPS 이동 방향 → 경로 방위 순.
 * GPS 의 heading 은 모를 때 -1 이므로 그 값은 버린다.
 */
export function pickHeading(
  compass: number | null,
  gpsHeading: number | null,
  routeBearing: number | null,
): number | null {
  if (compass !== null && Number.isFinite(compass)) return normalizeDeg(compass)
  if (gpsHeading !== null && Number.isFinite(gpsHeading) && gpsHeading >= 0) return normalizeDeg(gpsHeading)
  if (routeBearing !== null && Number.isFinite(routeBearing)) return normalizeDeg(routeBearing)
  return null
}

/** 이벤트를 받을 대상(브라우저에서는 window). 테스트는 가짜를 넣는다. */
export interface HeadingTarget {
  addEventListener(type: string, cb: (event: unknown) => void): void
  removeEventListener?(type: string, cb: (event: unknown) => void): void
}

function browserTarget(): HeadingTarget | null {
  try {
    const w = (globalThis as { window?: HeadingTarget }).window
    return w && typeof w.addEventListener === 'function' ? w : null
  } catch {
    return null
  }
}

export interface HeadingTrackerOptions {
  target?: HeadingTarget | null
  now?: () => number
  staleMs?: number
}

/**
 * 나침반 값 모으기. 이벤트가 없거나 오래되면 `heading()` 이 null 이고,
 * 부르는 쪽은 GPS·경로 방위로 넘어간다.
 */
export class HeadingTracker {
  private target: HeadingTarget | null
  private now: () => number
  private staleMs: number
  private samples: { at: number; deg: number }[] = []
  private lastAt = 0
  private value: number | null = null
  private listening = false
  private readonly onSample = (event: unknown) => this.accept(event, false)
  private readonly onAbsolute = (event: unknown) => this.accept(event, true)

  constructor(opts: HeadingTrackerOptions = {}) {
    this.target = opts.target === undefined ? browserTarget() : opts.target
    this.now = opts.now ?? Date.now
    this.staleMs = opts.staleMs ?? HEADING_STALE_MS
  }

  start(): void {
    if (this.listening || !this.target) return
    this.listening = true
    try {
      this.target.addEventListener('deviceorientationabsolute', this.onAbsolute)
      this.target.addEventListener('deviceorientation', this.onSample)
    } catch {
      this.listening = false
    }
  }

  stop(): void {
    if (!this.target) return
    this.listening = false
    try {
      this.target.removeEventListener?.('deviceorientationabsolute', this.onAbsolute)
      this.target.removeEventListener?.('deviceorientation', this.onSample)
    } catch {
      /* 없어도 그만 */
    }
  }

  /** 지금 믿을 수 있는 방위(0..360). 모르면 null. */
  heading(): number | null {
    if (this.value === null) return null
    if (this.now() - this.lastAt > this.staleMs) return null
    return this.value
  }

  /** 다듬기 전 마지막 값(디버깅·표시용). */
  raw(): number | null {
    return this.value
  }

  private accept(event: unknown, absoluteEvent: boolean): void {
    const sample = event as OrientationLike | null
    const deg = headingFromOrientation(sample, absoluteEvent)
    if (deg === null) return
    const at = this.now()
    this.samples.push({ at, deg })
    const horizon = at - HEADING_SAMPLE_WINDOW_MS
    while (this.samples.length > HEADING_SAMPLE_MAX || (this.samples[0] && this.samples[0].at < horizon)) {
      this.samples.shift()
    }
    this.value = circularMean(this.samples.map((s) => s.deg))
    this.lastAt = at
  }
}
