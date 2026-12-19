// @vitest-environment happy-dom
// The Even app's microphone. The host blocks getUserMedia, so every mic here has
// to go through the Even SDK bridge (`audioControl`); asking the WebView instead
// is what used to end in a "permission denied" note nobody could act on.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { AudioInputSource, OsEventTypeList, type EvenAppBridge } from '@evenrealities/even_hub_sdk'
import { RealGlasses, type LensLayout } from '../src/glasses'

function makeBridge(answers: Partial<Record<string, boolean>> = {}) {
  const calls: { on: boolean; source?: string }[] = []
  const bridge = {
    onEvenHubEvent: vi.fn(),
    audioControl: vi.fn(async (on: boolean, source?: string) => {
      calls.push({ on, source })
      if (!on) return true
      const key = String(source)
      return answers[key] !== false
    }),
    getLocalStorage: vi.fn(async () => ''),
    setLocalStorage: vi.fn(async () => {}),
    createStartUpPageContainer: vi.fn(async () => 0),
    rebuildPageContainer: vi.fn(async () => true),
    textContainerUpgrade: vi.fn(async () => {}),
    shutDownPageContainer: vi.fn(async () => {}),
  }
  return { bridge, calls }
}

function glassesWith(answers: Partial<Record<string, boolean>> = {}) {
  const { bridge, calls } = makeBridge(answers)
  const glasses = new RealGlasses(bridge as unknown as EvenAppBridge)
  return { glasses, calls }
}

afterEach(() => {
  vi.restoreAllMocks()
  delete (navigator as unknown as { mediaDevices?: unknown }).mediaDevices
})

describe('the Even app microphone', () => {
  it('opens the phone mic through the glasses bridge', async () => {
    const { glasses, calls } = glassesWith()
    const r = await glasses.startMic('phone')
    expect(r).toEqual({ ok: true, via: 'bridge' })
    expect(calls[0]).toEqual({ on: true, source: AudioInputSource.Phone })
  })

  it('opens the glasses mic for the glasses choice', async () => {
    const { glasses, calls } = glassesWith()
    const r = await glasses.startMic('glasses')
    expect(r.ok).toBe(true)
    expect(calls[0]).toEqual({ on: true, source: AudioInputSource.Glasses })
  })

  it('never falls back to the WebView microphone the host blocks', async () => {
    const getUserMedia = vi.fn(async () => {
      throw Object.assign(new Error('denied'), { name: 'NotAllowedError' })
    })
    Object.defineProperty(navigator, 'mediaDevices', {
      value: { getUserMedia },
      configurable: true,
    })
    // "browser" cannot work inside the Even app: it means the glasses mic here.
    const browserChoice = glassesWith()
    const r = await browserChoice.glasses.startMic('browser')
    expect(r).toEqual({ ok: true, via: 'bridge' })
    expect(browserChoice.calls[0]).toEqual({ on: true, source: AudioInputSource.Glasses })

    // And a refused phone mic is retried on the glasses, not on getUserMedia.
    const refused = glassesWith({ phone: false })
    const phone = await refused.glasses.startMic('phone')
    expect(phone.ok).toBe(true)
    expect(refused.calls.map((c) => c.source)).toEqual([
      AudioInputSource.Phone,
      AudioInputSource.Glasses,
    ])
    expect(getUserMedia).not.toHaveBeenCalled()
  })

  it('says a connection problem, never a permission the wearer cannot grant', async () => {
    const { glasses } = glassesWith({ phone: false, glasses: false })
    const r = await glasses.startMic('phone')
    expect(r.ok).toBe(false)
    expect(r.error).toContain('마이크를 열지 못했어요')
    expect(r.error).not.toContain('권한')
    expect(r.error).toContain('직접 적어')
  })

  it('closes the mic through the same bridge call', async () => {
    const { glasses, calls } = glassesWith()
    await glasses.startMic('phone')
    await glasses.stopMic()
    expect(calls[calls.length - 1]).toEqual({ on: false, source: undefined })
  })
})

// 1.0.6: a swipe on the temple (or the R1 ring) turns the lens page. The SDK
// can deliver it in a text event or in a system event, and the same swipe can
// arrive more than once — so the mapping has to read both and the burst has to
// count as one page.
describe('temple and ring swipes', () => {
  type HubEvent = {
    textEvent?: { eventType?: OsEventTypeList }
    sysEvent?: { eventType?: OsEventTypeList }
  }

  function hooked() {
    const { bridge } = makeBridge()
    const glasses = new RealGlasses(bridge as unknown as EvenAppBridge)
    const seen: string[] = []
    glasses.onInput((i) => seen.push(i))
    const handler = bridge.onEvenHubEvent.mock.calls[0][0] as (e: HubEvent) => void
    return { seen, handler }
  }

  afterEach(() => {
    vi.useRealTimers()
  })

  it('reads a scroll from the body text container', () => {
    vi.useFakeTimers()
    const { seen, handler } = hooked()
    handler({ textEvent: { eventType: OsEventTypeList.SCROLL_BOTTOM_EVENT } })
    vi.advanceTimersByTime(300)
    handler({ textEvent: { eventType: OsEventTypeList.SCROLL_TOP_EVENT } })
    expect(seen).toEqual(['scrollDown', 'scrollUp'])
  })

  it('reads a scroll that arrives as a system event (the R1 ring)', () => {
    vi.useFakeTimers()
    const { seen, handler } = hooked()
    handler({ sysEvent: { eventType: OsEventTypeList.SCROLL_TOP_EVENT } })
    vi.advanceTimersByTime(300)
    handler({ sysEvent: { eventType: OsEventTypeList.SCROLL_BOTTOM_EVENT } })
    expect(seen).toEqual(['scrollUp', 'scrollDown'])
  })

  it('counts a burst of the same swipe as one page', () => {
    vi.useFakeTimers()
    const { seen, handler } = hooked()
    for (let i = 0; i < 4; i++) {
      handler({ sysEvent: { eventType: OsEventTypeList.SCROLL_BOTTOM_EVENT } })
      vi.advanceTimersByTime(20)
    }
    expect(seen).toEqual(['scrollDown'])
    vi.advanceTimersByTime(300)
    handler({ sysEvent: { eventType: OsEventTypeList.SCROLL_BOTTOM_EVENT } })
    expect(seen).toEqual(['scrollDown', 'scrollDown'])
  })

  it('still delivers taps and double taps, and leaves scrolls alone', () => {
    const { seen, handler } = hooked()
    handler({ textEvent: { eventType: OsEventTypeList.CLICK_EVENT } })
    handler({ sysEvent: { eventType: OsEventTypeList.DOUBLE_CLICK_EVENT } })
    expect(seen).toEqual(['tap', 'doubleTap'])
  })
})

// 1.1.1: the lens is not one body any more. The idle dashboard needs three boxes
// and a slim strip needs its own whole page, so the app creates once and rebuilds
// when the shape changes — with the fields the SDK actually reads.
describe('the page shapes (1.1.1)', () => {
  type Model = {
    containerTotalNum: number
    textObject: Record<string, unknown>[]
  }

  async function paint(glasses: RealGlasses, layout: LensLayout, texts: Record<number, string>) {
    return glasses.setPage(layout, texts)
  }

  it('creates the page once, then rebuilds it only when the shape changes', async () => {
    const { bridge } = makeBridge()
    const glasses = new RealGlasses(bridge as unknown as EvenAppBridge)
    const create = bridge.createStartUpPageContainer as unknown as { mock: { calls: [Model][] } }
    const rebuild = bridge.rebuildPageContainer as unknown as { mock: { calls: [Model][] } }

    expect(await paint(glasses, 'page', { 1: '답변', 2: '낮에는 27도예요' })).toBe(true)
    expect(create.mock.calls).toHaveLength(1)
    expect(rebuild.mock.calls).toHaveLength(0)
    const first = create.mock.calls[0][0]
    expect(first.containerTotalNum).toBe(2)
    expect(first.textObject[1]).toMatchObject({
      containerID: 2,
      containerName: 'body',
      xPosition: 0,
      yPosition: 34,
      width: 576,
      height: 254,
      isEventCapture: 1,
      content: '낮에는 27도예요',
    })

    // The same shape is not rebuilt at all: main.ts writes the one box instead,
    // which is the call that keeps a price tick cheap (see the last test here).
    await glasses.setText(2, 'body', '다른 답')
    expect(rebuild.mock.calls).toHaveLength(0)

    // A new shape rebuilds with all three boxes at once.
    expect(
      await paint(glasses, 'cols2', { 3: '11:40', 4: '삼성전자 175,900 ▼5.9%', 1: '시세 · 두 번 톡: 접기' }),
    ).toBe(true)
    expect(rebuild.mock.calls).toHaveLength(1)
    const cols = rebuild.mock.calls[0][0]
    expect(cols.containerTotalNum).toBe(3)
    expect(cols.textObject.map((b) => [b.containerID, b.xPosition, b.yPosition, b.width, b.height])).toEqual([
      [3, 0, 0, 172, 248],
      [4, 180, 0, 396, 248],
      [1, 0, 252, 576, 36],
    ])
    // One hairline border on the clock card, and exactly one box takes the tap.
    expect(cols.textObject[0]).toMatchObject({ borderWidth: 1, borderRadius: 6, paddingLength: 6 })
    expect(cols.textObject.map((b) => b.isEventCapture)).toEqual([0, 1, 0])
    expect(cols.textObject[1].content).toBe('삼성전자 175,900 ▼5.9%')
  })

  it('gives the slim strip a page of its own, top or bottom, with no status bar', async () => {
    const { bridge } = makeBridge()
    let glasses = new RealGlasses(bridge as unknown as EvenAppBridge)
    const rebuild = bridge.rebuildPageContainer as unknown as { mock: { calls: [Model][] } }
    await paint(glasses, 'page', { 1: 'Even AI', 2: '' })

    await paint(glasses, 'slimTop', { 2: '11:40 · 다낭 맑음 30°' })
    expect(rebuild.mock.calls.at(-1)![0].containerTotalNum).toBe(1)
    expect(rebuild.mock.calls.at(-1)![0].textObject[0]).toMatchObject({
      xPosition: 0,
      yPosition: 0,
      width: 576,
      height: 96,
      isEventCapture: 1,
      content: '11:40 · 다낭 맑음 30°',
    })

    glasses = new RealGlasses(bridge as unknown as EvenAppBridge)
    await paint(glasses, 'slimBottom', { 2: '11:40 · 다낭 맑음 30°' })
    const bottom = (bridge.createStartUpPageContainer as unknown as { mock: { calls: [Model][] } }).mock.calls.at(-1)![0]
    expect(bottom.textObject[0]).toMatchObject({ yPosition: 192, height: 96 })
  })

  it('folds to one empty box that still takes the tap', async () => {
    const { bridge } = makeBridge()
    const glasses = new RealGlasses(bridge as unknown as EvenAppBridge)
    const rebuild = bridge.rebuildPageContainer as unknown as { mock: { calls: [Model][] } }
    await paint(glasses, 'cols2', { 3: '11:40', 4: '삼성전자', 1: '시세' })
    await paint(glasses, 'blank', { 2: '' })
    const folded = rebuild.mock.calls.at(-1)![0]
    expect(folded.containerTotalNum).toBe(1)
    expect(folded.textObject[0]).toMatchObject({
      xPosition: 0,
      yPosition: 0,
      width: 576,
      height: 288,
      content: '',
      isEventCapture: 1,
    })
  })

  it('writes one box at a time once the shape is up', async () => {
    const { bridge } = makeBridge()
    const glasses = new RealGlasses(bridge as unknown as EvenAppBridge)
    const upgrade = bridge.textContainerUpgrade as unknown as { mock: { calls: [{ containerID: number; containerName: string; content: string }][] } }
    await paint(glasses, 'cols2', { 3: '11:40', 4: '삼성전자 175,900', 1: '시세' })
    await glasses.setText(4, 'right', '삼성전자 175,900 ▼5.9%')
    // 1.5.2: text writes ride the 120 ms batcher (see glasses-batch.test.ts).
    await new Promise((r) => setTimeout(r, 160))
    expect(upgrade.mock.calls.at(-1)![0]).toEqual({
      containerID: 4,
      containerName: 'right',
      content: '삼성전자 175,900 ▼5.9%',
    })
  })
})
