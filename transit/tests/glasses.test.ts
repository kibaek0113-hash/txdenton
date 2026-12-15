import { describe, expect, it } from 'vitest'
import { OsEventTypeList } from '@evenrealities/even_hub_sdk'
import {
  BOTTOM_ID,
  CENTER_ID,
  HUD_BOXES,
  LENS_H,
  LENS_W,
  TOP_ID,
  boxGeometry,
  centerGeometry,
  classifyEvent,
  classifyInput,
  createScrollGate,
  hudPage,
} from '../src/glasses'

describe('HUD 배치', () => {
  it('576×288 안에서 세 칸이 겹치지 않는다', () => {
    expect(HUD_BOXES.map((box) => box.id)).toEqual([TOP_ID, CENTER_ID, BOTTOM_ID])
    for (const box of HUD_BOXES) {
      expect(box.x).toBeGreaterThanOrEqual(0)
      expect(box.x + box.width).toBeLessThanOrEqual(LENS_W)
      expect(box.y + box.height).toBeLessThanOrEqual(LENS_H)
    }
    for (let i = 1; i < HUD_BOXES.length; i += 1) {
      const prev = HUD_BOXES[i - 1]
      expect(HUD_BOXES[i].y).toBeGreaterThanOrEqual(prev.y + prev.height)
    }
  })

  it('가운데 칸은 도착 4~5줄을 담는다', () => {
    const geo = centerGeometry()
    expect(geo.maxLines).toBeGreaterThanOrEqual(4)
    expect(geo.maxWidth).toBeGreaterThan(500)
  })

  it('톡은 가운데 칸이 받는다', () => {
    expect(HUD_BOXES.find((box) => box.id === CENTER_ID)?.capture).toBe(true)
    expect(HUD_BOXES.find((box) => box.id === TOP_ID)?.capture).toBe(false)
  })

  it('상자 크기에서 글자 영역을 계산한다', () => {
    const geo = boxGeometry(HUD_BOXES[0])
    expect(geo.maxWidth).toBe(LENS_W - 8)
    expect(geo.maxLines).toBe(2)
  })

  it('페이지 모델은 세 칸을 모두 담는다', () => {
    const page = hudPage({ top: 'a', center: 'b', bottom: 'c' })
    expect(page.containerTotalNum).toBe(3)
    expect(page.textObject).toHaveLength(3)
  })
})

describe('classifyInput / classifyEvent', () => {
  it('톡·두 번 톡·쓸기·앞뒤 전환', () => {
    expect(classifyInput(undefined, true)).toBe('tap')
    expect(classifyInput(OsEventTypeList.CLICK_EVENT, true)).toBe('tap')
    expect(classifyInput(OsEventTypeList.DOUBLE_CLICK_EVENT, true)).toBe('doubleTap')
    expect(classifyInput(OsEventTypeList.SCROLL_TOP_EVENT, true)).toBe('scrollUp')
    expect(classifyInput(OsEventTypeList.SCROLL_BOTTOM_EVENT, true)).toBe('scrollDown')
    expect(classifyInput(OsEventTypeList.FOREGROUND_EXIT_EVENT, true)).toBe('foregroundExit')
    expect(classifyInput(OsEventTypeList.FOREGROUND_ENTER_EVENT, true)).toBe('foregroundEnter')
    expect(classifyInput(OsEventTypeList.CLICK_EVENT, false)).toBeNull()
  })

  it('어느 봉투로 와도 읽는다', () => {
    expect(classifyEvent({ sysEvent: { eventType: OsEventTypeList.CLICK_EVENT } })).toBe('tap')
    expect(classifyEvent({ textEvent: { eventType: OsEventTypeList.SCROLL_BOTTOM_EVENT } })).toBe('scrollDown')
    expect(classifyEvent({ listEvent: { eventType: OsEventTypeList.DOUBLE_CLICK_EVENT } })).toBe('doubleTap')
    expect(classifyEvent(null)).toBeNull()
    expect(classifyEvent({})).toBeNull()
  })

  it('두 번 톡은 한 번 톡에 먹히지 않는다', () => {
    expect(
      classifyEvent({ sysEvent: { eventType: OsEventTypeList.CLICK_EVENT }, textEvent: { eventType: OsEventTypeList.DOUBLE_CLICK_EVENT } }),
    ).toBe('doubleTap')
  })

  it('한 번 쓸기에 한 칸 — 250ms 안의 같은 쓸기는 버린다', () => {
    const gate = createScrollGate()
    expect(gate(1000)).toBe(true)
    expect(gate(1100)).toBe(false)
    expect(gate(1300)).toBe(true)
  })
})
