import { describe, expect, it } from 'vitest'
import { OsEventTypeList } from '@evenrealities/even_hub_sdk'
import {
  LENS_H,
  LENS_W,
  STATUS_H,
  articlePage,
  bodyGeometry,
  classifyInput,
  createScrollGate,
  listPage,
  listTextPage,
} from '../src/glasses'

describe('안경 화면 배치', () => {
  it('본문은 상태줄 아래, 576 폭', () => {
    const g = bodyGeometry()
    expect(g.y).toBe(STATUS_H)
    expect(g.width).toBe(LENS_W)
    expect(g.height).toBe(LENS_H - STATUS_H)
    expect(g.maxLines).toBeGreaterThanOrEqual(8)
    expect(g.maxWidth).toBeLessThan(LENS_W)
  })

  it('목록 화면: 상태줄 + OS 목록, 목록이 입력을 받는다', () => {
    const page = listPage('주요 속보 · ▶1/5', ['1. 첫 기사', '2. 둘째 기사'])
    expect(page.containerTotalNum).toBe(2)
    expect(page.textObject).toHaveLength(1)
    expect(page.textObject[0].containerID).toBe(1)
    expect(page.textObject[0].isEventCapture).toBe(0)
    const list = page.listObject?.[0]
    expect(list?.containerID).toBe(2)
    expect(list?.isEventCapture).toBe(1)
    expect(list?.itemContainer?.itemCount).toBe(2)
    expect(list?.itemContainer?.itemName).toEqual(['1. 첫 기사', '2. 둘째 기사'])
    // 선택 표시는 OS 테두리
    expect(list?.itemContainer?.isItemSelectBorderEn).toBe(1)
  })

  it('빈 목록이어도 안경이 비지 않는다', () => {
    const page = listPage('받는 중', [])
    expect(page.listObject?.[0].itemContainer?.itemName).toEqual(['불러오는 중…'])
  })

  it('목록 컴포넌트를 못 쓰는 안경: 같은 5줄을 텍스트로 그리고 ▶ 도 글자로', () => {
    const page = listTextPage('주요 속보 · ▶2/5', ['1. 첫 기사', '▶2. 둘째 기사'])
    expect(page.listObject).toBeUndefined()
    expect(page.textObject).toHaveLength(2)
    expect(page.textObject[1].content).toBe('1. 첫 기사\n▶2. 둘째 기사')
    expect(page.textObject[1].isEventCapture).toBe(1)
  })

  it('기사 화면: 상태줄 + 넘치는 본문 한 덩어리', () => {
    const body = '제목\n\n· 첫 줄\n· 둘째 줄\n\n한겨레 · 16:17\n\n톡: 목록으로'
    const page = articlePage('기사 1/5 · 쓸기: 다음', body)
    expect(page.containerTotalNum).toBe(2)
    expect(page.listObject).toBeUndefined()
    expect(page.textObject).toHaveLength(2)
    expect(page.textObject[1].containerID).toBe(2)
    expect(page.textObject[1].isEventCapture).toBe(1)
    expect(page.textObject[1].content).toBe(body)
    expect(page.textObject[1].height).toBe(LENS_H - STATUS_H)
  })
})

describe('classifyInput', () => {
  it('톡 / 두 번 톡 / 쓸기 / 화면 전환', () => {
    expect(classifyInput(OsEventTypeList.CLICK_EVENT, true)).toEqual({ kind: 'tap', index: undefined })
    expect(classifyInput(undefined, true)).toEqual({ kind: 'tap', index: undefined })
    expect(classifyInput(OsEventTypeList.DOUBLE_CLICK_EVENT, true)).toEqual({
      kind: 'doubleTap',
      index: undefined,
    })
    expect(classifyInput(OsEventTypeList.SCROLL_TOP_EVENT, true)).toEqual({
      kind: 'scrollUp',
      index: undefined,
    })
    expect(classifyInput(OsEventTypeList.SCROLL_BOTTOM_EVENT, true)).toEqual({
      kind: 'scrollDown',
      index: undefined,
    })
    expect(classifyInput(OsEventTypeList.FOREGROUND_EXIT_EVENT, true)?.kind).toBe('foregroundExit')
    expect(classifyInput(OsEventTypeList.FOREGROUND_ENTER_EVENT, true)?.kind).toBe('foregroundEnter')
  })

  it('목록 이벤트는 지금 선택된 항목까지 알려 준다', () => {
    expect(classifyInput(OsEventTypeList.SCROLL_BOTTOM_EVENT, true, 3)).toEqual({
      kind: 'scrollDown',
      index: 3,
    })
    expect(classifyInput(OsEventTypeList.CLICK_EVENT, true, 0)?.index).toBe(0)
    // 이상한 인덱스는 버린다.
    expect(classifyInput(OsEventTypeList.CLICK_EVENT, true, -2)?.index).toBeUndefined()
    expect(classifyInput(OsEventTypeList.CLICK_EVENT, true, Number.NaN)?.index).toBeUndefined()
  })

  it('이벤트가 없으면 null (다른 컨테이너 이벤트를 먹지 않는다)', () => {
    expect(classifyInput(undefined, false)).toBeNull()
    expect(classifyInput(OsEventTypeList.IMU_DATA_REPORT, true)).toBeNull()
  })
})

describe('createScrollGate', () => {
  it('몰아 오는 쓸기 이벤트는 한 번만 통과', () => {
    const gate = createScrollGate(250)
    expect(gate(1000)).toBe(true)
    expect(gate(1100)).toBe(false)
    expect(gate(1251)).toBe(true)
  })
})
