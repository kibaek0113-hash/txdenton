// The one place the glasses events are read: CLICK_EVENT is one tap, a double tap
// arrives as its own DOUBLE_CLICK_EVENT, and a temple swipe is a SCROLL_* event.
// 1.0.4 made the double tap 정지, so this file keeps the gestures from ever being
// confused; 1.0.5 lets the firmware scroll the explanation on a swipe.

import { OsEventTypeList } from '@evenrealities/even_hub_sdk'
import { describe, expect, it } from 'vitest'
import { SCROLL_COOLDOWN_MS, classifyInput, createScrollGate } from '../src/glasses'

describe('glasses input events', () => {
  it('reads a single temple or ring tap as one tap', () => {
    expect(classifyInput(OsEventTypeList.CLICK_EVENT, true)).toBe('tap')
    // Some firmware sends a plain tap with no event type at all.
    expect(classifyInput(undefined, true)).toBe('tap')
  })

  it('reads a quick second tap as its own double tap', () => {
    expect(OsEventTypeList.DOUBLE_CLICK_EVENT).not.toBe(OsEventTypeList.CLICK_EVENT)
    expect(classifyInput(OsEventTypeList.DOUBLE_CLICK_EVENT, true)).toBe('doubleTap')
  })

  it('reads a temple swipe at either edge as a scroll', () => {
    expect(OsEventTypeList.SCROLL_TOP_EVENT).not.toBe(OsEventTypeList.SCROLL_BOTTOM_EVENT)
    expect(classifyInput(OsEventTypeList.SCROLL_TOP_EVENT, true)).toBe('scrollUp')
    expect(classifyInput(OsEventTypeList.SCROLL_BOTTOM_EVENT, true)).toBe('scrollDown')
  })

  it('keeps the screen leave and return on their own events', () => {
    expect(classifyInput(OsEventTypeList.FOREGROUND_EXIT_EVENT, true)).toBe('foregroundExit')
    expect(classifyInput(OsEventTypeList.FOREGROUND_ENTER_EVENT, true)).toBe('foregroundEnter')
  })

  it('ignores an event that carries nothing, and any type it does not know', () => {
    expect(classifyInput(OsEventTypeList.CLICK_EVENT, false)).toBeNull()
    expect(classifyInput(undefined, false)).toBeNull()
    expect(classifyInput(OsEventTypeList.DOUBLE_CLICK_EVENT, false)).toBeNull()
    expect(classifyInput(OsEventTypeList.SCROLL_BOTTOM_EVENT, false)).toBeNull()
    const unknown = 9999 as unknown as OsEventTypeList
    expect(classifyInput(unknown, true)).toBeNull()
  })
})

describe('the scroll gate', () => {
  it('lets one swipe through and drops the burst the firmware repeats', () => {
    const allow = createScrollGate(250)
    expect(allow(1000)).toBe(true)
    // The same swipe, reported again a few milliseconds later.
    expect(allow(1010)).toBe(false)
    expect(allow(1249)).toBe(false)
    // A deliberate second swipe after the cooldown is a new one.
    expect(allow(1250)).toBe(true)
  })

  it('is shorter than any two deliberate swipes', () => {
    expect(SCROLL_COOLDOWN_MS).toBeLessThanOrEqual(400)
  })
})
