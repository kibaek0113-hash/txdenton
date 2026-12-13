// Thin layer over the Even Hub SDK bridge.
// Inside the Even app it talks to the real glasses. In a normal browser (for
// development and for the phone-only preview) it falls back to a preview: the
// lens is drawn on the page, which is also where the phone's own buttons do the
// work.

import {
  CreateStartUpPageContainer,
  OsEventTypeList,
  RebuildPageContainer,
  TextContainerProperty,
  TextContainerUpgrade,
  waitForEvenAppBridge,
  type EvenAppBridge,
} from '@evenrealities/even_hub_sdk'

export const LENS_W = 576
export const LENS_H = 288
export const LINE_H = 27
export const PAD = 4
export const STATUS_H = 34

export const STATUS_ID = 1
export const STATUS_NAME = 'status'
export const BODY_ID = 2
export const BODY_NAME = 'body'

/**
 * A tap on the temple, a tap on the R1 ring, a swipe, and (on firmware that
 * sends it) a double tap all arrive here. A tap while the camera is live is the
 * shutter, while the relay waits it buys more time, and otherwise it keeps the
 * explanation up; a swipe scrolls the lens; a double tap is 정지 — it stops the
 * narration in the earphones, and in the Even app it makes the app post
 * __STOP__ to the MacroDroid webhook.
 */
export type GlassesInput =
  | 'tap'
  | 'doubleTap'
  | 'scrollUp'
  | 'scrollDown'
  | 'foregroundExit'
  | 'foregroundEnter'
// 'scrollUp' / 'scrollDown'  a swipe on the temple or the R1 ring: the glasses
//                  firmware scrolls the explanation itself (1.0.5); the event
//                  marks the top / bottom edge so the lens stays up while read
// 'foregroundExit' / 'foregroundEnter'  the app leaving / returning to screen

export interface Glasses {
  readonly isReal: boolean
  getItem(key: string): Promise<string>
  setItem(key: string, value: string): Promise<void>
  createPage(status: string, body: string): Promise<boolean>
  setStatus(text: string): Promise<void>
  setBody(text: string): Promise<void>
  onInput(cb: (input: GlassesInput) => void): void
  exit(): Promise<void>
}

/** Body area: below the one-line status bar. */
export function bodyGeometry() {
  const height = LENS_H - STATUS_H
  return {
    y: STATUS_H,
    width: LENS_W,
    height,
    maxWidth: LENS_W - 2 * PAD - 8,
    maxLines: Math.floor((height - 2 * PAD) / LINE_H),
  }
}

// The SDK can break the BLE link if calls overlap, and a call can hang. Every
// call goes through one queue with a timeout.
function makeQueue() {
  let chain: Promise<unknown> = Promise.resolve()
  return function serial<T>(label: string, fn: () => Promise<T>, ms = 4000): Promise<T> {
    const run = chain.then(() =>
      Promise.race([
        fn(),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`${label} timed out`)), ms)),
      ]),
    )
    chain = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }
}

function pageLayout(status: string, body: string) {
  const g = bodyGeometry()
  return {
    containerTotalNum: 2,
    textObject: [
      new TextContainerProperty({
        xPosition: 0,
        yPosition: 0,
        width: LENS_W,
        height: STATUS_H,
        borderWidth: 0,
        paddingLength: PAD,
        containerID: STATUS_ID,
        containerName: STATUS_NAME,
        content: status,
        textColor: 2,
        isEventCapture: 0,
      }),
      new TextContainerProperty({
        xPosition: 0,
        yPosition: g.y,
        width: LENS_W,
        height: g.height,
        borderWidth: 0,
        paddingLength: PAD,
        containerID: BODY_ID,
        containerName: BODY_NAME,
        content: body,
        // Events land here so the wearer can scroll the explanation, take the
        // shot or stop the reading with the temple or the ring.
        isEventCapture: 1,
      }),
    ],
  }
}

function classify(eventType: OsEventTypeList | undefined, present: boolean): GlassesInput | null {
  if (!present) return null
  // A swipe arrives as its own event type, from the text container or as a
  // system event (R1 ring) — both are read here (1.0.5).
  if (eventType === OsEventTypeList.SCROLL_TOP_EVENT) return 'scrollUp'
  if (eventType === OsEventTypeList.SCROLL_BOTTOM_EVENT) return 'scrollDown'
  // On hardware a plain tap can arrive with eventType undefined (CLICK_EVENT = 0).
  if (eventType === undefined || eventType === OsEventTypeList.CLICK_EVENT) return 'tap'
  if (eventType === OsEventTypeList.DOUBLE_CLICK_EVENT) return 'doubleTap'
  if (eventType === OsEventTypeList.FOREGROUND_EXIT_EVENT) return 'foregroundExit'
  if (eventType === OsEventTypeList.FOREGROUND_ENTER_EVENT) return 'foregroundEnter'
  return null
}

/**
 * The same mapping, named for tests: one tap is one event and a double tap is a
 * separate one, so 정지 on a double tap can never eat a shutter press.
 */
export const classifyInput = classify

/**
 * One scroll event per swipe. The firmware can repeat a scroll event in a burst
 * at the start or end of the text, and one long swipe can arrive as two events;
 * without this a single swipe could count as several readings. 250 ms is shorter
 * than any two deliberate swipes.
 */
export const SCROLL_COOLDOWN_MS = 250

/** A gate that lets one scroll through per `ms`, and drops the rest of a burst. */
export function createScrollGate(ms = SCROLL_COOLDOWN_MS): (now?: number) => boolean {
  let last = Number.NEGATIVE_INFINITY
  return (now = Date.now()) => {
    if (now - last < ms) return false
    last = now
    return true
  }
}

export class RealGlasses implements Glasses {
  readonly isReal = true
  private serial = makeQueue()
  private inputCbs: ((i: GlassesInput) => void)[] = []
  private created = false
  /** One scroll event per swipe, however the firmware bursts it. */
  private allowScroll = createScrollGate()

  constructor(private bridge: EvenAppBridge) {
    bridge.onEvenHubEvent((event) => {
      const input =
        classify(event.textEvent?.eventType, !!event.textEvent) ??
        classify(event.sysEvent?.eventType, !!event.sysEvent) ??
        classify(event.listEvent?.eventType, !!event.listEvent)
      if (!input) return
      if ((input === 'scrollUp' || input === 'scrollDown') && !this.allowScroll()) return
      for (const cb of this.inputCbs) cb(input)
    })
  }

  async getItem(key: string) {
    try {
      return (await this.bridge.getLocalStorage(key)) ?? ''
    } catch {
      return ''
    }
  }

  async setItem(key: string, value: string) {
    await this.bridge.setLocalStorage(key, value)
  }

  async createPage(status: string, body: string) {
    const layout = pageLayout(status, body)
    if (this.created) {
      return this.serial('rebuild', () => this.bridge.rebuildPageContainer(new RebuildPageContainer(layout)))
    }
    const res = await this.serial('create', () =>
      this.bridge.createStartUpPageContainer(new CreateStartUpPageContainer(layout)),
    )
    this.created = res === 0
    return this.created
  }

  async setStatus(text: string) {
    await this.upgrade(STATUS_ID, STATUS_NAME, text)
  }

  async setBody(text: string) {
    await this.upgrade(BODY_ID, BODY_NAME, text)
  }

  private async upgrade(id: number, name: string, content: string) {
    try {
      await this.serial('text', () =>
        this.bridge.textContainerUpgrade(new TextContainerUpgrade({ containerID: id, containerName: name, content })),
      )
    } catch (err) {
      console.warn('[glasses] text update failed', err)
    }
  }

  onInput(cb: (i: GlassesInput) => void) {
    this.inputCbs.push(cb)
  }

  async exit() {
    await this.serial('exit', () => this.bridge.shutDownPageContainer(1))
  }
}

/** Browser preview: lens drawn in #lens-preview. */
class PreviewGlasses implements Glasses {
  readonly isReal = false
  private inputCbs: ((i: GlassesInput) => void)[] = []
  private status = ''
  private body = ''

  async getItem(key: string) {
    try {
      return localStorage.getItem(key) ?? ''
    } catch {
      return ''
    }
  }

  async setItem(key: string, value: string) {
    try {
      localStorage.setItem(key, value)
    } catch {
      /* private mode */
    }
  }

  async createPage(status: string, body: string) {
    this.status = status
    this.body = body
    this.draw()
    const lens = document.getElementById('lens-preview')
    lens?.addEventListener('click', () => this.inputCbs.forEach((cb) => cb('tap')))
    lens?.addEventListener('dblclick', () => this.inputCbs.forEach((cb) => cb('doubleTap')))
    // A mouse/trackpad wheel stands in for the temple (or R1 ring) swipe.
    const allowScroll = createScrollGate()
    lens?.addEventListener('wheel', (e) => {
      if (!e.deltaY || !allowScroll()) return
      const input: GlassesInput = e.deltaY > 0 ? 'scrollDown' : 'scrollUp'
      this.inputCbs.forEach((cb) => cb(input))
    })
    return true
  }

  async setStatus(text: string) {
    this.status = text
    this.draw()
  }

  async setBody(text: string) {
    this.body = text
    this.draw()
  }

  private draw() {
    const s = document.querySelector('#lens-preview .lens-status')
    const b = document.querySelector('#lens-preview .lens-body')
    if (s) s.textContent = this.status
    if (b) b.textContent = this.body
  }

  onInput(cb: (i: GlassesInput) => void) {
    this.inputCbs.push(cb)
  }

  async exit() {
    /* nothing to close in a browser tab */
  }
}

function hasNativeBridge(): boolean {
  const w = window as unknown as { flutter_inappwebview?: { callHandler?: unknown } }
  return typeof w.flutter_inappwebview?.callHandler === 'function'
}

/** Connects to the Even app, or returns the browser preview after a short wait. */
export async function connectGlasses(timeoutMs = 2500): Promise<Glasses> {
  const deadline = Date.now() + timeoutMs
  while (!hasNativeBridge() && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 100))
  }
  if (!hasNativeBridge()) return new PreviewGlasses()
  const bridge = await waitForEvenAppBridge()
  return new RealGlasses(bridge)
}
