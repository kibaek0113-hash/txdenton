import { describe, expect, it } from 'vitest'
import {
  HEADING_STALE_MS,
  HeadingTracker,
  angleDelta,
  circularMean,
  headingFromOrientation,
  normalizeDeg,
  pickHeading,
  type HeadingTarget,
} from '../src/heading'

describe('normalizeDeg / angleDelta', () => {
  it('0..360 으로 접는다', () => {
    expect(normalizeDeg(0)).toBe(0)
    expect(normalizeDeg(360)).toBe(0)
    expect(normalizeDeg(-90)).toBe(270)
    expect(normalizeDeg(450)).toBe(90)
    expect(normalizeDeg(Number.NaN)).toBe(0)
  })

  it('두 방위의 차이는 작은 쪽(0..180)', () => {
    expect(angleDelta(350, 10)).toBe(20)
    expect(angleDelta(10, 350)).toBe(20)
    expect(angleDelta(0, 180)).toBe(180)
    expect(angleDelta(90, 90)).toBe(0)
  })
})

describe('headingFromOrientation', () => {
  it('iOS 의 webkitCompassHeading 을 그대로 쓴다', () => {
    expect(headingFromOrientation({ webkitCompassHeading: 135 })).toBe(135)
    expect(headingFromOrientation({ webkitCompassHeading: 0 })).toBe(0)
  })

  it('정확도가 음수면 믿지 않는다', () => {
    expect(headingFromOrientation({ webkitCompassHeading: 135, webkitCompassAccuracy: -1 })).toBeNull()
    expect(headingFromOrientation({ webkitCompassHeading: 135, webkitCompassAccuracy: 20 })).toBe(135)
  })

  it('절대 방위 alpha 는 360-alpha 가 나침반이다', () => {
    expect(headingFromOrientation({ alpha: 0, absolute: true })).toBe(0)
    expect(headingFromOrientation({ alpha: 90, absolute: true })).toBe(270)
    expect(headingFromOrientation({ alpha: 270 }, true)).toBe(90)
  })

  it('상대 alpha(absolute=false)는 나침반이 아니다', () => {
    expect(headingFromOrientation({ alpha: 90 }, false)).toBeNull()
    expect(headingFromOrientation({ alpha: 90, absolute: false }, false)).toBeNull()
    expect(headingFromOrientation(null)).toBeNull()
    expect(headingFromOrientation({ beta: 10 })).toBeNull()
  })
})

describe('circularMean', () => {
  it('350°와 10°의 평균은 0°', () => {
    expect(circularMean([350, 10])).toBeCloseTo(0, 5)
    expect(circularMean([350, 10, 0])).toBeCloseTo(0, 5)
  })

  it('보통 평균', () => {
    expect(circularMean([10, 20, 30])).toBeCloseTo(20, 5)
    expect(circularMean([])).toBeNull()
  })

  it('정반대 둘은 방향을 정할 수 없다', () => {
    expect(circularMean([0, 180])).toBeNull()
  })
})

describe('pickHeading — 나침반 → GPS → 경로', () => {
  it('나침반이 있으면 그것', () => {
    expect(pickHeading(120, 30, 60)).toBe(120)
  })

  it('나침반이 없으면 GPS 이동 방향, -1 은 버린다', () => {
    expect(pickHeading(null, 200, 60)).toBe(200)
    expect(pickHeading(null, -1, 60)).toBe(60)
    expect(pickHeading(null, null, 60)).toBe(60)
  })

  it('아무것도 없으면 null', () => {
    expect(pickHeading(null, null, null)).toBeNull()
    expect(pickHeading(null, -1, null)).toBeNull()
  })
})

describe('HeadingTracker', () => {
  function fakeTarget() {
    const listeners = new Map<string, ((event: unknown) => void)[]>()
    const target: HeadingTarget = {
      addEventListener(type, cb) {
        listeners.set(type, [...(listeners.get(type) ?? []), cb])
      },
      removeEventListener(type, cb) {
        listeners.set(type, (listeners.get(type) ?? []).filter((f) => f !== cb))
      },
    }
    const fire = (type: string, event: unknown) => {
      for (const cb of listeners.get(type) ?? []) cb(event)
    }
    return { target, fire, listeners }
  }

  it('절대 방위 이벤트를 모아 평균을 낸다', () => {
    const { target, fire } = fakeTarget()
    let now = 1000
    const tracker = new HeadingTracker({ target, now: () => now })
    tracker.start()
    fire('deviceorientationabsolute', { alpha: 90, absolute: true })
    expect(tracker.heading()).toBeCloseTo(270, 5)
    now += 100
    fire('deviceorientationabsolute', { alpha: 80, absolute: true })
    expect(tracker.heading()).toBeCloseTo(275, 5)
    expect(tracker.raw()).toBeCloseTo(275, 5)
  })

  it('이벤트가 없으면 null, 오래되면 null', () => {
    const { target, fire } = fakeTarget()
    let now = 1000
    const tracker = new HeadingTracker({ target, now: () => now })
    expect(tracker.heading()).toBeNull()
    tracker.start()
    fire('deviceorientationabsolute', { alpha: 0, absolute: true })
    expect(tracker.heading()).toBe(0)
    now += HEADING_STALE_MS + 1
    expect(tracker.heading()).toBeNull()
  })

  it('상대 alpha 는 세지 않는다', () => {
    const { target, fire } = fakeTarget()
    const tracker = new HeadingTracker({ target, now: () => 1000 })
    tracker.start()
    fire('deviceorientation', { alpha: 45, absolute: false })
    expect(tracker.heading()).toBeNull()
  })

  it('stop 하면 더 받지 않는다', () => {
    const { target, fire, listeners } = fakeTarget()
    const tracker = new HeadingTracker({ target, now: () => 1000 })
    tracker.start()
    expect(listeners.get('deviceorientationabsolute')?.length).toBe(1)
    tracker.stop()
    expect(listeners.get('deviceorientationabsolute')?.length).toBe(0)
    fire('deviceorientationabsolute', { alpha: 10, absolute: true })
    expect(tracker.heading()).toBeNull()
  })
})
