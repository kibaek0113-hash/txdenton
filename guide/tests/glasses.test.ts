// The one place the glasses events are read: CLICK_EVENT is one tap, and a
// double tap arrives as its own DOUBLE_CLICK_EVENT. 1.0.4 made the double tap
// 정지, so this file keeps the two from ever being confused.

import { OsEventTypeList } from '@evenrealities/even_hub_sdk'
import { describe, expect, it } from 'vitest'
import { classifyInput } from '../src/glasses'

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

  it('ignores an event that carries nothing, and any type it does not know', () => {
    expect(classifyInput(OsEventTypeList.CLICK_EVENT, false)).toBeNull()
    expect(classifyInput(undefined, false)).toBeNull()
    expect(classifyInput(OsEventTypeList.DOUBLE_CLICK_EVENT, false)).toBeNull()
    const unknown = 9999 as unknown as OsEventTypeList
    expect(classifyInput(unknown, true)).toBeNull()
  })
})
