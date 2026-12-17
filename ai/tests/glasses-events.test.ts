// 1.2.0: every event is read from whichever envelope the host put it in. The G2's
// temple and the Even R1 ring arrive as a sysEvent (eventSource says which), a
// tap on a text container can arrive as a textEvent, and a list row as a
// listEvent — and all of them can carry CLICK, DOUBLE_CLICK, SCROLL_TOP and
// SCROLL_BOTTOM.

import { OsEventTypeList } from '@evenrealities/even_hub_sdk'
import { describe, expect, it } from 'vitest'
import { classifyEvent } from '../src/glasses'

const CLICK = OsEventTypeList.CLICK_EVENT
const DOUBLE = OsEventTypeList.DOUBLE_CLICK_EVENT
const TOP = OsEventTypeList.SCROLL_TOP_EVENT
const BOTTOM = OsEventTypeList.SCROLL_BOTTOM_EVENT

describe('one event, three envelopes', () => {
  it('reads the four gestures from a system event (the G2 temple and the R1 ring)', () => {
    expect(classifyEvent({ sysEvent: { eventType: CLICK } })).toBe('tap')
    expect(classifyEvent({ sysEvent: { eventType: DOUBLE } })).toBe('doubleTap')
    expect(classifyEvent({ sysEvent: { eventType: TOP } })).toBe('scrollUp')
    expect(classifyEvent({ sysEvent: { eventType: BOTTOM } })).toBe('scrollDown')
  })

  it('reads the same four from a text container', () => {
    expect(classifyEvent({ textEvent: { eventType: CLICK } })).toBe('tap')
    expect(classifyEvent({ textEvent: { eventType: DOUBLE } })).toBe('doubleTap')
    expect(classifyEvent({ textEvent: { eventType: TOP } })).toBe('scrollUp')
    expect(classifyEvent({ textEvent: { eventType: BOTTOM } })).toBe('scrollDown')
  })

  it('reads the same four from a list row', () => {
    expect(classifyEvent({ listEvent: { eventType: CLICK } })).toBe('tap')
    expect(classifyEvent({ listEvent: { eventType: DOUBLE } })).toBe('doubleTap')
    expect(classifyEvent({ listEvent: { eventType: TOP } })).toBe('scrollUp')
    expect(classifyEvent({ listEvent: { eventType: BOTTOM } })).toBe('scrollDown')
  })

  it('does not lose a click in one envelope because a system event is also there', () => {
    // An IMU report (eventType 8) next to the real click: the click must win.
    const event = {
      sysEvent: { eventType: OsEventTypeList.IMU_DATA_REPORT },
      textEvent: { eventType: CLICK },
    }
    expect(classifyEvent(event)).toBe('tap')
    expect(classifyEvent(event as never)).toBe('tap')
  })

  it('never lets another envelope’s plain tap swallow a double tap', () => {
    expect(classifyEvent({ textEvent: { eventType: CLICK }, sysEvent: { eventType: DOUBLE } })).toBe('doubleTap')
    expect(classifyEvent({ listEvent: { eventType: CLICK }, sysEvent: { eventType: BOTTOM } })).toBe('scrollDown')
  })

  it('ignores an envelope that carries nothing it knows', () => {
    expect(classifyEvent({})).toBeNull()
    expect(classifyEvent(null)).toBeNull()
    expect(classifyEvent({ sysEvent: { eventType: OsEventTypeList.IMU_DATA_REPORT } })).toBeNull()
    expect(classifyEvent({ sysEvent: { eventType: 9999 as unknown as OsEventTypeList } })).toBeNull()
  })

  it('still treats a bare click with no event type as one tap', () => {
    // Some firmware sends a plain temple tap with eventType undefined.
    expect(classifyEvent({ sysEvent: {} })).toBe('tap')
    expect(classifyEvent({ textEvent: {} })).toBe('tap')
    // 1.5.2: the raw numeric CLICK_EVENT (0) from a host JSON payload is a tap too.
    expect(OsEventTypeList.CLICK_EVENT).toBe(0)
    expect(classifyEvent({ sysEvent: { eventType: 0 as unknown as OsEventTypeList } })).toBe('tap')
    expect(classifyEvent({ textEvent: { eventType: 0 as unknown as OsEventTypeList } })).toBe('tap')
    expect(classifyEvent({ sysEvent: { eventType: undefined } })).toBe('tap')
  })
})
