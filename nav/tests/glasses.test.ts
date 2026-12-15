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
  it('세 칸이 576×288 안에 겹치지 않고 들어간다', () => {
    expect(LENS_W).toBe(576)
    expect(LENS_H).toBe(288)
    for (const box of HUD_BOXES) {
      expect(box.x).toBeGreaterThanOrEqual(0)
      expect(box.y).toBeGreaterThanOrEqual(0)
      expect(box.x + box.width).toBeLessThanOrEqual(LENS_W)
      expect(box.y + box.height).toBeLessThanOrEqual(LENS_H)
    }
    for (let i = 0; i < HUD_BOXES.length - 1; i++) {
      expect(HUD_BOXES[i].y + HUD_BOXES[i].height).toBeLessThanOrEqual(HUD_BOXES[i + 1].y)
    }
  })

  it('톡을 받는 칸은 하나뿐', () => {
    expect(HUD_BOXES.filter((b) => b.capture)).toHaveLength(1)
    expect(HUD_BOXES.find((b) => b.capture)?.id).toBe(CENTER_ID)
  })

  it('위 2줄 · 가운데 5줄 · 아래 2줄', () => {
    const top = boxGeometry(HUD_BOXES[0])
    const center = centerGeometry()
    const bottom = boxGeometry(HUD_BOXES[2])
    expect(top.maxLines).toBe(2)
    expect(center.maxLines).toBe(5)
    expect(bottom.maxLines).toBe(2)
    expect(center.maxWidth).toBe(568)
    expect(bottom.maxWidth).toBe(568)
  })
})

describe('hudPage', () => {
  it('세 칸을 순서대로 담는다', () => {
    const page = hudPage({ top: 'T', center: 'C', bottom: 'B' })
    expect(page.containerTotalNum).toBe(3)
    const contents = page.textObject.map((t) => t.content)
    expect(contents).toEqual(['T', 'C', 'B'])
    expect(page.textObject.map((t) => t.containerID)).toEqual([TOP_ID, CENTER_ID, BOTTOM_ID])
    expect(page.textObject.map((t) => t.isEventCapture)).toEqual([0, 1, 0])
    expect(page.textObject[0].width).toBe(576)
    expect(page.textObject[0].textColor).toBe(2)
  })
})

describe('classifyInput', () => {
  it('여섯 가지 입력으로 읽는다', () => {
    expect(classifyInput(OsEventTypeList.CLICK_EVENT, true)).toBe('tap')
    expect(classifyInput(undefined, true)).toBe('tap')
    expect(classifyInput(OsEventTypeList.DOUBLE_CLICK_EVENT, true)).toBe('doubleTap')
    expect(classifyInput(OsEventTypeList.SCROLL_TOP_EVENT, true)).toBe('scrollUp')
    expect(classifyInput(OsEventTypeList.SCROLL_BOTTOM_EVENT, true)).toBe('scrollDown')
    expect(classifyInput(OsEventTypeList.FOREGROUND_ENTER_EVENT, true)).toBe('foregroundEnter')
    expect(classifyInput(OsEventTypeList.FOREGROUND_EXIT_EVENT, true)).toBe('foregroundExit')
    expect(classifyInput(OsEventTypeList.IMU_DATA_REPORT, true)).toBeNull()
    expect(classifyInput(OsEventTypeList.CLICK_EVENT, false)).toBeNull()
  })
})

describe('classifyEvent', () => {
  it('sysEvent(안경 다리·R1 링)를 읽는다', () => {
    expect(classifyEvent({ sysEvent: { eventType: OsEventTypeList.CLICK_EVENT } })).toBe('tap')
    expect(classifyEvent({ sysEvent: { eventType: OsEventTypeList.SCROLL_BOTTOM_EVENT } })).toBe('scrollDown')
  })

  it('textEvent 톡도 읽는다', () => {
    expect(classifyEvent({ textEvent: { eventType: OsEventTypeList.CLICK_EVENT } })).toBe('tap')
  })

  it('두 번 톡은 다른 봉투의 한 번 톡에 먹히지 않는다', () => {
    expect(
      classifyEvent({
        sysEvent: { eventType: OsEventTypeList.DOUBLE_CLICK_EVENT },
        textEvent: { eventType: OsEventTypeList.CLICK_EVENT },
      }),
    ).toBe('doubleTap')
  })

  it('IMU 이벤트가 같이 와도 톡을 잃지 않는다', () => {
    expect(
      classifyEvent({
        sysEvent: { eventType: OsEventTypeList.IMU_DATA_REPORT },
        textEvent: { eventType: OsEventTypeList.CLICK_EVENT },
      }),
    ).toBe('tap')
  })

  it('아무것도 없으면 null', () => {
    expect(classifyEvent(null)).toBeNull()
    expect(classifyEvent({})).toBeNull()
    expect(classifyEvent({ sysEvent: {} })).toBe('tap')
  })
})

describe('createScrollGate', () => {
  it('250ms 안의 두 번째 쓸기는 버린다', () => {
    const allow = createScrollGate()
    expect(allow(1000)).toBe(true)
    expect(allow(1200)).toBe(false)
    expect(allow(1250)).toBe(true)
  })

  it('간격을 바꿀 수 있다', () => {
    const allow = createScrollGate(50)
    expect(allow(0)).toBe(true)
    expect(allow(49)).toBe(false)
    expect(allow(50)).toBe(true)
  })
})
