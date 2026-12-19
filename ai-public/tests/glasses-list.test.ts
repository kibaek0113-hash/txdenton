// @vitest-environment happy-dom
// 2026-12-19: the menu screens are drawn by the firmware itself — a native
// ListContainerProperty (Even Hub SDK 0.0.16) under a one-line status text.
// The firmware owns the highlight and the scroll (a swipe fires no event), and
// one tap reports `listEvent` CLICK with `currentSelectItemIndex`. The phone
// preview mirrors the same list (highlight + wheel/▲▼/row click).

import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  OsEventTypeList,
  validateEvenHubPageContainer,
  type EvenAppBridge,
} from '@evenrealities/even_hub_sdk'
import {
  LIST_ID,
  RealGlasses,
  connectGlasses,
  listItems,
  type ListSelection,
} from '../src/glasses'
import { previewLens } from '../src/ui'

type Model = {
  containerTotalNum: number
  textObject: Record<string, unknown>[]
  listObject?: Record<string, unknown>[]
}

function makeBridge() {
  const bridge = {
    onEvenHubEvent: vi.fn(),
    audioControl: vi.fn(async () => true),
    getLocalStorage: vi.fn(async () => ''),
    setLocalStorage: vi.fn(async () => {}),
    createStartUpPageContainer: vi.fn(async () => 0),
    rebuildPageContainer: vi.fn(async () => true),
    textContainerUpgrade: vi.fn(async () => {}),
    shutDownPageContainer: vi.fn(async () => {}),
  }
  return bridge
}

const HOME_ROWS = [
  '1. AI 비서 (말로 묻기 · 공항 변경)',
  '2. 내 공항 (혼잡도·환율·날씨)',
  '3. 라운지 · 흡연실 · 길안내',
  '4. 근처 맛집 · 길찾기',
  '5. 실시간 뉴스 · 통역',
]

afterEach(() => {
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

describe('native list menu (menu layout → ListContainerProperty)', () => {
  it('creates a status text line and one native list, and the SDK accepts the page', async () => {
    const bridge = makeBridge()
    const glasses = new RealGlasses(bridge as unknown as EvenAppBridge)
    const texts = { 1: '[비서] 공항 뉴스 통역 사진 소리 · 내 공항 · 인천공항 ICN', [LIST_ID]: HOME_ROWS.join('\n') }
    expect(await glasses.setPage('menu', texts)).toBe(true)

    const create = bridge.createStartUpPageContainer as unknown as { mock: { calls: [Model][] } }
    expect(create.mock.calls).toHaveLength(1)
    const model = create.mock.calls[0][0]
    expect(model.containerTotalNum).toBe(2)

    // The one-line status bar: a plain text box, not capturing input.
    expect(model.textObject).toHaveLength(1)
    expect(model.textObject[0]).toMatchObject({
      containerID: 1,
      containerName: 'status',
      xPosition: 0,
      yPosition: 0,
      width: 576,
      height: 34,
      textColor: 2,
      isEventCapture: 0,
      content: texts[1],
    })

    // The native list below it: between status (34) and the lens bottom (288),
    // capturing the tap, rows as itemName, selection border on.
    expect(model.listObject).toHaveLength(1)
    expect(model.listObject![0]).toMatchObject({
      containerID: LIST_ID,
      containerName: 'menu',
      xPosition: 0,
      yPosition: 34,
      width: 576,
      height: 254,
      paddingLength: 4,
      borderWidth: 0,
      isEventCapture: 1,
    })
    expect(model.listObject![0].itemContainer).toMatchObject({
      itemCount: 5,
      itemWidth: 0,
      isItemSelectBorderEn: 1,
      itemName: HOME_ROWS,
    })
    expect(validateEvenHubPageContainer(model as never).valid).toBe(true)
  })

  it('rebuilds into the list from a page, and back to a page without any listObject', async () => {
    const bridge = makeBridge()
    const glasses = new RealGlasses(bridge as unknown as EvenAppBridge)
    const rebuild = bridge.rebuildPageContainer as unknown as { mock: { calls: [Model][] } }
    await glasses.setPage('page', { 1: '상태', 2: '본문' })
    await glasses.setPage('menu', { 1: '상태', [LIST_ID]: '라운지 위치\n흡연실 위치' })
    const menu = rebuild.mock.calls[0][0]
    expect(menu.textObject).toHaveLength(1)
    expect(menu.listObject).toHaveLength(1)
    expect(menu.listObject![0].itemContainer).toMatchObject({ itemCount: 2, itemName: ['라운지 위치', '흡연실 위치'] })
    expect(validateEvenHubPageContainer(menu as never).valid).toBe(true)

    await glasses.setPage('page', { 1: '상태', 2: '본문' })
    const page = rebuild.mock.calls[1][0]
    expect(page.textObject).toHaveLength(2)
    expect(page.listObject).toBeUndefined()
    expect(page.containerTotalNum).toBe(2)
  })

  it('keeps rows within the SDK limits: 20 rows and 64 characters each', () => {
    const many = Array.from({ length: 30 }, (_, i) => `${i + 1}. ${'가'.repeat(80)}`)
    const rows = listItems(many.join('\n'))
    expect(rows).toHaveLength(20)
    for (const row of rows) expect([...row]).toHaveLength(64)
    // Blank lines are not rows.
    expect(listItems('라운지 위치\n\n흡연실 위치\n')).toEqual(['라운지 위치', '흡연실 위치'])
  })
})

describe('listEvent: the row the firmware highlight is on', () => {
  function hooked() {
    const bridge = makeBridge()
    const glasses = new RealGlasses(bridge as unknown as EvenAppBridge)
    const list: ListSelection[] = []
    const inputs: string[] = []
    glasses.onList((sel) => list.push(sel))
    glasses.onInput((i) => inputs.push(i))
    const handler = bridge.onEvenHubEvent.mock.calls[0][0] as (e: Record<string, unknown>) => void
    return { list, inputs, handler }
  }

  it('reads currentSelectItemIndex from a CLICK listEvent and does not also fire a plain tap', () => {
    const { list, inputs, handler } = hooked()
    handler({
      listEvent: {
        eventType: OsEventTypeList.CLICK_EVENT,
        currentSelectItemIndex: 2,
        currentSelectItemName: '3. 라운지 · 흡연실 · 길안내',
      },
    })
    expect(list).toEqual([{ index: 2, name: '3. 라운지 · 흡연실 · 길안내', event: 'tap' }])
    expect(inputs).toEqual([])
  })

  it('reads row 0 when the host leaves the zero out (protobuf omission), and numeric strings', () => {
    const { list, handler } = hooked()
    // A bare listEvent: CLICK_EVENT (0) and index 0 are both omitted on the wire.
    handler({ listEvent: {} })
    expect(list).toEqual([{ index: 0, name: '', event: 'tap' }])
    handler({ listEvent: { eventType: 0, currentSelectItemIndex: '3' } })
    expect(list.at(-1)).toEqual({ index: 3, name: '', event: 'tap' })
  })

  it('reads a list DOUBLE_CLICK as doubleTap, as it does the system double click', () => {
    const { list, inputs, handler } = hooked()
    handler({ listEvent: { eventType: OsEventTypeList.DOUBLE_CLICK_EVENT, currentSelectItemIndex: 1 } })
    expect(list.at(-1)).toMatchObject({ index: 1, event: 'doubleTap' })
    handler({ sysEvent: { eventType: OsEventTypeList.DOUBLE_CLICK_EVENT } })
    expect(inputs).toEqual(['doubleTap'])
  })

  it('leaves the list boundary swipes to the firmware — no cursor move, no repaint', () => {
    const { list, inputs, handler } = hooked()
    handler({ listEvent: { eventType: OsEventTypeList.SCROLL_BOTTOM_EVENT } })
    handler({ listEvent: { eventType: OsEventTypeList.SCROLL_TOP_EVENT } })
    expect(list).toEqual([])
    expect(inputs).toEqual([])
  })
})

describe('the phone preview of the native list', () => {
  const TEXTS = { 1: '상태 · 인천공항 ICN', [LIST_ID]: '1. AI 비서\n2. 내 공항\n3. 라운지' }

  function previewDom() {
    document.body.innerHTML =
      '<div id="lens-preview"></div><button id="lens-up"></button><button id="lens-down"></button><button id="lens-tap"></button>'
  }
  const rows = () => [...document.querySelectorAll<HTMLElement>('#lens-preview .lens-list-item')]
  const selected = () => rows().find((r) => r.classList.contains('selected'))?.dataset.index

  it('highlights a row, moves it with the wheel and ▲▼, and fires the list tap on a row click', async () => {
    previewDom()
    const preview = await connectGlasses(0)
    const seen: ListSelection[] = []
    const inputs: string[] = []
    preview.onList?.((sel) => seen.push(sel))
    preview.onInput((i) => inputs.push(i))

    await preview.setPage('menu', TEXTS)
    previewLens('menu', TEXTS)
    expect(rows().map((r) => r.textContent)).toEqual(['1. AI 비서', '2. 내 공항', '3. 라운지'])
    expect(selected()).toBe('0')

    // Wheel down moves the highlight — the firmware does the same on a swipe and
    // sends nothing to the app.
    document.getElementById('lens-preview')!.dispatchEvent(
      new WheelEvent('wheel', { deltaY: 40, bubbles: true, cancelable: true }),
    )
    expect(selected()).toBe('1')
    expect(seen).toEqual([])

    // ▼ one more, ▲ back to 2.
    document.getElementById('lens-down')!.click()
    expect(selected()).toBe('2')
    expect(selected()).not.toBe('3')
    document.getElementById('lens-up')!.click()
    expect(selected()).toBe('1')

    // 톡: a tap on the highlighted row — listEvent CLICK index 1.
    document.getElementById('lens-tap')!.click()
    expect(seen).toEqual([{ index: 1, name: '2. 내 공항', event: 'tap' }])

    // Clicking a row directly selects it and opens it.
    rows()[2].click()
    expect(seen.at(-1)).toEqual({ index: 2, name: '3. 라운지', event: 'tap' })
    expect(inputs).toEqual([])
  })

  it('a double click on the list background is the double tap (back)', async () => {
    previewDom()
    const preview = await connectGlasses(0)
    const seen: ListSelection[] = []
    const inputs: string[] = []
    preview.onList?.((sel) => seen.push(sel))
    preview.onInput((i) => inputs.push(i))
    await preview.setPage('menu', TEXTS)
    previewLens('menu', TEXTS)

    document.getElementById('lens-preview')!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    expect(inputs).toEqual(['doubleTap'])
    // A background click on the list does not open anything by itself.
    document.getElementById('lens-preview')!.click()
    expect(seen).toEqual([])
  })

  it('leaves a page layout to the plain tap/scroll inputs', async () => {
    previewDom()
    const preview = await connectGlasses(0)
    const inputs: string[] = []
    preview.onInput((i) => inputs.push(i))
    await preview.setPage('page', { 1: '상태', 2: '본문' })
    const lens = document.getElementById('lens-preview')!
    lens.click()
    lens.dispatchEvent(new WheelEvent('wheel', { deltaY: 40, bubbles: true, cancelable: true }))
    expect(inputs).toEqual(['tap', 'scrollDown'])
  })
})
