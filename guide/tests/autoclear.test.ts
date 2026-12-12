import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  AUTO_CLEAR_CHOICES,
  AutoClearTimer,
  DEFAULT_AUTO_CLEAR_SEC,
  autoClearLabel,
  clampAutoClearSec,
} from '../src/autoclear'

describe('the choices the wearer is offered', () => {
  it('are off, 15s, 30s, 1m and 2m', () => {
    expect([...AUTO_CLEAR_CHOICES]).toEqual([0, 15, 30, 60, 120])
    expect(DEFAULT_AUTO_CLEAR_SEC).toBe(30)
  })

  it('are labelled the way Korean reads them', () => {
    expect(autoClearLabel(0)).toBe('끄기')
    expect(autoClearLabel(15)).toBe('15초')
    expect(autoClearLabel(30)).toBe('30초')
    expect(autoClearLabel(60)).toBe('1분')
    expect(autoClearLabel(120)).toBe('2분')
  })
})

describe('clampAutoClearSec', () => {
  it('keeps every offered value as it is', () => {
    for (const choice of AUTO_CLEAR_CHOICES) expect(clampAutoClearSec(choice)).toBe(choice)
  })

  it('turns off anything that means off', () => {
    expect(clampAutoClearSec(0)).toBe(0)
    expect(clampAutoClearSec(-5)).toBe(0)
    expect(clampAutoClearSec('off')).toBe(0)
    expect(clampAutoClearSec(null)).toBe(0)
    expect(clampAutoClearSec(undefined)).toBe(0)
    expect(clampAutoClearSec(Number.NaN)).toBe(0)
  })

  it('pulls a stray number to the nearest offered value', () => {
    expect(clampAutoClearSec(1)).toBe(15)
    expect(clampAutoClearSec(20)).toBe(15)
    expect(clampAutoClearSec(45)).toBe(30)
    expect(clampAutoClearSec(50)).toBe(60)
    expect(clampAutoClearSec(600)).toBe(120)
    expect(clampAutoClearSec('60')).toBe(60)
  })
})

describe('AutoClearTimer', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('fires once after the chosen time', () => {
    const fire = vi.fn()
    const timer = new AutoClearTimer(fire)
    timer.start(15)
    expect(timer.active).toBe(true)
    vi.advanceTimersByTime(14_000)
    expect(fire).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1_000)
    expect(fire).toHaveBeenCalledTimes(1)
    expect(timer.active).toBe(false)
    vi.advanceTimersByTime(60_000)
    expect(fire).toHaveBeenCalledTimes(1)
  })

  it('restarts from full when a new page is shown', () => {
    const fire = vi.fn()
    const timer = new AutoClearTimer(fire)
    timer.start(30)
    vi.advanceTimersByTime(20_000)
    timer.restart()
    vi.advanceTimersByTime(20_000)
    expect(fire).not.toHaveBeenCalled()
    vi.advanceTimersByTime(10_000)
    expect(fire).toHaveBeenCalledTimes(1)
  })

  it('does nothing at all when it is off', () => {
    const fire = vi.fn()
    const timer = new AutoClearTimer(fire)
    timer.start(0)
    expect(timer.active).toBe(false)
    vi.advanceTimersByTime(600_000)
    expect(fire).not.toHaveBeenCalled()
  })

  it('cancel stops the countdown', () => {
    const fire = vi.fn()
    const timer = new AutoClearTimer(fire)
    timer.start(15)
    timer.cancel()
    vi.advanceTimersByTime(60_000)
    expect(fire).not.toHaveBeenCalled()
    expect(timer.active).toBe(false)
  })

  it('a new photo replaces the old countdown instead of stacking', () => {
    const fire = vi.fn()
    const timer = new AutoClearTimer(fire)
    timer.start(15)
    vi.advanceTimersByTime(10_000)
    timer.start(15)
    vi.advanceTimersByTime(10_000)
    expect(fire).not.toHaveBeenCalled()
    vi.advanceTimersByTime(5_000)
    expect(fire).toHaveBeenCalledTimes(1)
  })
})
