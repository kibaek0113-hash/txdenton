import { describe, expect, it } from 'vitest'
import { OsEventTypeList } from '@evenrealities/even_hub_sdk'
import type { EvenAppBridge } from '@evenrealities/even_hub_sdk'
import {
  BOTTOM_ID,
  CENTER_ID,
  HUD_BOXES,
  LENS_H,
  LENS_W,
  MAP_BOX,
  MAP_H,
  MAP_ID,
  MAP_NAME,
  MAP_W,
  RealGlasses,
  TOP_ID,
  boxGeometry,
  centerGeometry,
  classifyEvent,
  classifyInput,
  createScrollGate,
  hudPage,
} from '../src/glasses'
import type { SketchModel } from '../src/minimap'

/** 두 사각형이 겹치는가(맞닿는 것은 겹침이 아니다). */
function overlaps(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
}

describe('HUD 배치', () => {
  it('세 글자 칸이 576×288 안에 겹치지 않고 들어간다', () => {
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

  it('그림 칸은 SDK 제약(가로 20~288, 세로 20~144) 안이고 화면 안에 있다', () => {
    expect(MAP_W).toBeGreaterThanOrEqual(20)
    expect(MAP_W).toBeLessThanOrEqual(288)
    expect(MAP_H).toBeGreaterThanOrEqual(20)
    expect(MAP_H).toBeLessThanOrEqual(144)
    expect(MAP_BOX.x + MAP_BOX.width).toBeLessThanOrEqual(LENS_W)
    expect(MAP_BOX.y + MAP_BOX.height).toBeLessThanOrEqual(LENS_H)
  })

  it('그림 칸이 글자 칸을 덮지 않는다', () => {
    for (const box of HUD_BOXES) expect(overlaps(MAP_BOX, box)).toBe(false)
  })

  it('톡을 받는 칸은 하나뿐', () => {
    expect(HUD_BOXES.filter((b) => b.capture)).toHaveLength(1)
    expect(HUD_BOXES.find((b) => b.capture)?.id).toBe(CENTER_ID)
  })

  it('위 2줄 · 가운데 5줄 · 아래 2줄, 그림 옆 가운데는 360px', () => {
    const top = boxGeometry(HUD_BOXES[0])
    const center = centerGeometry()
    const bottom = boxGeometry(HUD_BOXES[2])
    expect(top.maxLines).toBe(2)
    expect(center.maxLines).toBe(5)
    expect(bottom.maxLines).toBe(2)
    expect(top.maxWidth).toBe(568)
    expect(center.maxWidth).toBe(360)
    expect(bottom.maxWidth).toBe(568)
  })
})

describe('hudPage', () => {
  it('글자 세 칸과 그림 한 칸을 담는다(모두 네 개)', () => {
    const page = hudPage({ top: 'T', center: 'C', bottom: 'B' })
    expect(page.containerTotalNum).toBe(4)
    const contents = page.textObject.map((t) => t.content)
    expect(contents).toEqual(['T', 'C', 'B'])
    expect(page.textObject.map((t) => t.containerID)).toEqual([TOP_ID, CENTER_ID, BOTTOM_ID])
    expect(page.textObject.map((t) => t.isEventCapture)).toEqual([0, 1, 0])
    expect(page.textObject[0].width).toBe(576)
    expect(page.textObject[0].textColor).toBe(2)
    expect(page.imageObject).toHaveLength(1)
    const image = page.imageObject[0]
    expect(image.containerID).toBe(MAP_ID)
    expect(image.containerName).toBe(MAP_NAME)
    expect([image.xPosition, image.yPosition, image.width, image.height]).toEqual([
      MAP_BOX.x,
      MAP_BOX.y,
      MAP_W,
      MAP_H,
    ])
    // 그림 칸은 톡을 받지 못한다(SDK 에 그 속성이 없다).
    expect((image as { isEventCapture?: number }).isEventCapture).toBeUndefined()
  })
})

describe('RealGlasses — 그림 칸', () => {
  const sketch: SketchModel = {
    kind: 'compass',
    me: { x: 0.5, y: 0.86 },
    path: [],
    turn: null,
    destination: null,
    northAngle: 0,
    radius: 150,
    heading: 0,
    northKnown: true,
  }

  function fakeBridge(createResult = 0) {
    const calls: { method: string; args: unknown[] }[] = []
    const bridge = {
      onEvenHubEvent: () => undefined,
      getLocalStorage: async () => '',
      setLocalStorage: async () => undefined,
      createStartUpPageContainer: async (model: unknown) => {
        calls.push({ method: 'create', args: [model] })
        return createResult
      },
      rebuildPageContainer: async () => true,
      textContainerUpgrade: async (upgrade: unknown) => {
        calls.push({ method: 'text', args: [upgrade] })
        return true
      },
      updateImageRawData: async (data: unknown) => {
        calls.push({ method: 'image', args: [data] })
        return 'success'
      },
      shutDownPageContainer: async () => undefined,
    }
    return { bridge: bridge as unknown as EvenAppBridge, calls }
  }

  it('페이지를 만들 때 그림 칸 자리를 함께 잡는다', async () => {
    const { bridge, calls } = fakeBridge()
    const glasses = new RealGlasses(bridge)
    expect(await glasses.showHud({ top: 'T', center: 'C', bottom: 'B' })).toBe(true)
    const model = calls.find((c) => c.method === 'create')?.args[0] as {
      containerTotalNum: number
      imageObject: { containerID: number }[]
    }
    expect(model.containerTotalNum).toBe(4)
    expect(model.imageObject[0].containerID).toBe(MAP_ID)
  })

  it('페이지를 못 만들면 그림도 보내지 않는다', async () => {
    const { bridge, calls } = fakeBridge(1)
    const glasses = new RealGlasses(bridge)
    expect(await glasses.showHud({ top: 'T', center: 'C', bottom: 'B' })).toBe(false)
    expect(await glasses.updateMap(sketch)).toBe(false)
    expect(calls.some((c) => c.method === 'image')).toBe(false)
  })

  it('캔버스가 없으면(노드) 그림 보내기를 포기하고 글자는 계속한다', async () => {
    const { bridge, calls } = fakeBridge()
    const glasses = new RealGlasses(bridge)
    await glasses.showHud({ top: 'T', center: 'C', bottom: 'B' })
    expect(await glasses.updateMap(sketch)).toBe(false)
    expect(calls.some((c) => c.method === 'image')).toBe(false)
    // 글자 갱신은 그대로 된다.
    await glasses.updateHud({ top: 'T2', center: 'C2', bottom: 'B2' })
    expect(calls.filter((c) => c.method === 'text')).toHaveLength(3)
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
