// The one place the glasses events are read: CLICK_EVENT is one tap and a double
// tap arrives as its own DOUBLE_CLICK_EVENT. 1.0.3 made the double tap 정지, so
// this file keeps the two from ever being confused with a page turn.

import { OsEventTypeList } from '@evenrealities/even_hub_sdk'
import { describe, expect, it } from 'vitest'
import { classifyInput, createScrollGate } from '../src/glasses'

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

  it('keeps the screen leave and return on their own events', () => {
    expect(classifyInput(OsEventTypeList.FOREGROUND_EXIT_EVENT, true)).toBe('foregroundExit')
    expect(classifyInput(OsEventTypeList.FOREGROUND_ENTER_EVENT, true)).toBe('foregroundEnter')
  })

  it('reads a swipe on the temple or ring as a page turn, both ways', () => {
    // The SDK's own numbers: 1 is up, 2 is down (1.0.6).
    expect(OsEventTypeList.SCROLL_TOP_EVENT).toBe(1)
    expect(OsEventTypeList.SCROLL_BOTTOM_EVENT).toBe(2)
    expect(classifyInput(OsEventTypeList.SCROLL_TOP_EVENT, true)).toBe('scrollUp')
    expect(classifyInput(OsEventTypeList.SCROLL_BOTTOM_EVENT, true)).toBe('scrollDown')
    // An empty envelope carries nothing, whatever type it names.
    expect(classifyInput(OsEventTypeList.SCROLL_TOP_EVENT, false)).toBeNull()
    expect(classifyInput(OsEventTypeList.SCROLL_BOTTOM_EVENT, false)).toBeNull()
  })

  it('lets one swipe through per quarter second, so a burst is one page', () => {
    const gate = createScrollGate(250)
    expect(gate(1000)).toBe(true)
    // The firmware repeating the same swipe, or one swipe delivered twice,
    // must not skip a page.
    expect(gate(1030)).toBe(false)
    expect(gate(1249)).toBe(false)
    expect(gate(1250)).toBe(true)
  })

  it('ignores an event that carries nothing, and any type it does not know', () => {
    expect(classifyInput(OsEventTypeList.CLICK_EVENT, false)).toBeNull()
    expect(classifyInput(undefined, false)).toBeNull()
    expect(classifyInput(OsEventTypeList.DOUBLE_CLICK_EVENT, false)).toBeNull()
    expect(classifyInput(9999 as unknown as OsEventTypeList, true)).toBeNull()
  })
})
