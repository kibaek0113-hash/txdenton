// The lens empties itself after the wearer's chosen time (1.0.6). These tests
// pin the countdown, the choices and the fact that it only ever touches the
// lens: the phone's answer is the app's own business, not this timer's.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  AUTO_CLEAR_CHOICES,
  AutoClearTimer,
  DEFAULT_AUTO_CLEAR_SEC,
  autoClearLabel,
  clampAutoClearSec,
} from '../src/autoclear'

describe('the auto-clear setting', () => {
  it('offers 끄기 · 15초 · 30초 · 1분 and starts at 30 seconds', () => {
    expect([...AUTO_CLEAR_CHOICES]).toEqual([0, 15, 30, 60])
    expect(DEFAULT_AUTO_CLEAR_SEC).toBe(30)
  })

  it('keeps only an offered value, picking the nearest one', () => {
    expect(clampAutoClearSec(0)).toBe(0)
    expect(clampAutoClearSec(15)).toBe(15)
    expect(clampAutoClearSec(30)).toBe(30)
    expect(clampAutoClearSec(60)).toBe(60)
    expect(clampAutoClearSec(14)).toBe(15)
    expect(clampAutoClearSec(45)).toBe(30)
    expect(clampAutoClearSec(120)).toBe(60)
    // Nothing usable means off, not a surprise lens that empties itself.
    expect(clampAutoClearSec(-5)).toBe(0)
    expect(clampAutoClearSec('soon')).toBe(0)
    expect(clampAutoClearSec(undefined)).toBe(0)
    // The picker's value is a string.
    expect(clampAutoClearSec('15')).toBe(15)
  })

  it('names the choice the way the picker and notes say it', () => {
    expect(autoClearLabel(0)).toBe('끄기')
    expect(autoClearLabel(15)).toBe('15초')
    expect(autoClearLabel(30)).toBe('30초')
    expect(autoClearLabel(60)).toBe('1분')
    expect(autoClearLabel(61)).toBe('1분')
  })
})

describe('the auto-clear countdown', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('calls back once when the time is up', () => {
    const onFire = vi.fn()
    const timer = new AutoClearTimer(onFire)
    timer.start(15)
    expect(timer.active).toBe(true)
    expect(timer.seconds).toBe(15)

    vi.advanceTimersByTime(14_900)
    expect(onFire).not.toHaveBeenCalled()
    vi.advanceTimersByTime(200)
    expect(onFire).toHaveBeenCalledTimes(1)
    expect(timer.active).toBe(false)

    // It goes quiet: a cleared lens must not be cleared again.
    vi.advanceTimersByTime(60_000)
    expect(onFire).toHaveBeenCalledTimes(1)
  })

  it('starts over on every page the wearer looks at', () => {
    const onFire = vi.fn()
    const timer = new AutoClearTimer(onFire)
    timer.start(30)
    vi.advanceTimersByTime(20_000)
    // A tap or a swipe: the same answer stays up for another full 30 s.
    timer.restart()
    vi.advanceTimersByTime(20_000)
    expect(onFire).not.toHaveBeenCalled()
    vi.advanceTimersByTime(10_100)
    expect(onFire).toHaveBeenCalledTimes(1)
  })

  it('takes a new value at once', () => {
    const onFire = vi.fn()
    const timer = new AutoClearTimer(onFire)
    timer.start(60)
    vi.advanceTimersByTime(20_000)
    timer.start(15)
    expect(timer.seconds).toBe(15)
    vi.advanceTimersByTime(15_100)
    expect(onFire).toHaveBeenCalledTimes(1)
  })

  it('never fires when it is off or cancelled', () => {
    const onFire = vi.fn()
    const timer = new AutoClearTimer(onFire)
    timer.start(0)
    expect(timer.active).toBe(false)
    vi.advanceTimersByTime(300_000)
    expect(onFire).not.toHaveBeenCalled()

    // restart() with nothing armed is a no-op.
    timer.restart()
    expect(timer.active).toBe(false)

    timer.start(30)
    timer.cancel()
    expect(timer.active).toBe(false)
    vi.advanceTimersByTime(60_000)
    expect(onFire).not.toHaveBeenCalled()
  })
})
