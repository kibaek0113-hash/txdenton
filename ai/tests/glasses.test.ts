// @vitest-environment happy-dom
// The Even app's microphone. The host blocks getUserMedia, so every mic here has
// to go through the Even SDK bridge (`audioControl`); asking the WebView instead
// is what used to end in a "permission denied" note nobody could act on.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { AudioInputSource, OsEventTypeList, type EvenAppBridge } from '@evenrealities/even_hub_sdk'
import { RealGlasses } from '../src/glasses'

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
    rebuildPageContainer: vi.fn(async () => 0),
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
