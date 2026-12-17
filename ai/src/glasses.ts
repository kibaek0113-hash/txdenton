// Thin layer over the Even Hub SDK bridge.
// Inside the Even app it talks to the real glasses. In a normal browser (for
// development and for the phone-only preview) it falls back to a preview: the
// lens is drawn on the page and the computer's microphone stands in for the
// glasses mic.

import {
  AudioInputSource,
  CreateStartUpPageContainer,
  OsEventTypeList,
  RebuildPageContainer,
  TextContainerProperty,
  TextContainerUpgrade,
  waitForEvenAppBridge,
  type EvenAppBridge,
} from '@evenrealities/even_hub_sdk'
import { SAMPLE_RATE } from './recorder'
import type { MicSource } from './settings'

export const LENS_W = 576
export const LENS_H = 288
export const LINE_H = 27
export const PAD = 4
export const STATUS_H = 34

export const STATUS_ID = 1
export const STATUS_NAME = 'status'
export const BODY_ID = 2
export const BODY_NAME = 'body'
/** The two-column idle dashboard's boxes (1.1.1). */
export const LEFT_ID = 3
export const LEFT_NAME = 'left'
export const RIGHT_ID = 4
export const RIGHT_NAME = 'right'

/**
 * One box on the lens. The geometry is fixed per layout (see LENS_LAYOUTS) and
 * the text is filled in afterwards, so the phone's preview and the glasses can
 * be drawn from the same numbers.
 */
export interface LensContainer {
  id: number
  name: string
  x: number
  y: number
  width: number
  height: number
  /** Space between the border and the text, on every side. */
  padding: number
  borderWidth: number
  /** Brightness of the border, 0–4 like textColor. */
  borderColor?: number
  borderRadius?: number
  /** Exactly one box per page captures taps (temple tap / R1 ring). */
  capture: boolean
  /** Text brightness 0–4; omitted means the device default (4). */
  textColor?: number
}

/**
 * The page shapes the app uses (1.1.1):
 *  - `page` — a one-line status bar and one full body: answers, notifications,
 *    the invitation, the microphone states. 1.0's layout, unchanged.
 *  - `cols2` / `slimTop` / `slimBottom` — the idle dashboard's three shapes.
 *  - `blank` — a folded dashboard: one empty box, a clear lens.
 */
export type LensLayout = 'page' | 'cols2' | 'slimTop' | 'slimBottom' | 'blank'

export const LENS_LAYOUTS: Record<LensLayout, readonly LensContainer[]> = {
  page: [
    {
      id: STATUS_ID,
      name: STATUS_NAME,
      x: 0,
      y: 0,
      width: LENS_W,
      height: STATUS_H,
      padding: PAD,
      borderWidth: 0,
      capture: false,
      textColor: 2,
    },
    {
      id: BODY_ID,
      name: BODY_NAME,
      x: 0,
      y: STATUS_H,
      width: LENS_W,
      height: LENS_H - STATUS_H,
      padding: PAD,
      borderWidth: 0,
      capture: true,
    },
  ],
  cols2: [
    {
      id: LEFT_ID,
      name: LEFT_NAME,
      x: 0,
      y: 0,
      width: 172,
      // 1.4.6: as tall as the right column. The wearer chooses what goes in this
      // box, and the eighth line is what lets a fuller set (memo · D-Day · world
      // clock) keep its place instead of dropping one of them.
      height: 248,
      padding: 6,
      borderWidth: 1,
      // A dim hairline: enough to read as a card, quiet enough to walk with.
      borderColor: 2,
      borderRadius: 6,
      capture: false,
    },
    {
      id: RIGHT_ID,
      name: RIGHT_NAME,
      x: 180,
      y: 0,
      width: 396,
      height: 248,
      padding: 6,
      borderWidth: 0,
      capture: true,
    },
    {
      id: STATUS_ID,
      name: STATUS_NAME,
      x: 0,
      y: 252,
      width: LENS_W,
      height: LENS_H - 252,
      padding: PAD,
      borderWidth: 0,
      capture: false,
      textColor: 2,
    },
  ],
  slimTop: [
    {
      id: BODY_ID,
      name: BODY_NAME,
      x: 0,
      y: 0,
      width: LENS_W,
      height: 96,
      padding: 6,
      borderWidth: 0,
      capture: true,
    },
  ],
  slimBottom: [
    {
      id: BODY_ID,
      name: BODY_NAME,
      x: 0,
      y: LENS_H - 96,
      width: LENS_W,
      height: 96,
      padding: 6,
      borderWidth: 0,
      capture: true,
    },
  ],
  blank: [
    {
      id: BODY_ID,
      name: BODY_NAME,
      x: 0,
      y: 0,
      width: LENS_W,
      height: LENS_H,
      padding: 0,
      borderWidth: 0,
      capture: true,
    },
  ],
}

/** The boxes of one layout, in the order they are created on the glasses. */
export function lensContainers(layout: LensLayout): readonly LensContainer[] {
  return LENS_LAYOUTS[layout]
}

/** The text area inside one box: what a line may be wide, and how many fit. */
export function boxGeometry(box: LensContainer) {
  const frame = 2 * box.padding + 2 * box.borderWidth
  return {
    maxWidth: Math.max(20, box.width - frame),
    maxLines: Math.max(1, Math.floor((box.height - frame) / LINE_H)),
    width: box.width,
    height: box.height,
  }
}

export type GlassesInput =
  | 'tap'
  | 'doubleTap'
  | 'scrollUp'
  | 'scrollDown'
  | 'foregroundExit'
  | 'foregroundEnter'
// 'tap'            one tap on the temple or the R1 ring: ask, or ask again
// 'doubleTap'      two quick taps: 정지 while an answer is being read; otherwise
//                  put the answer away on the lens, or bring it back (1.0.6)
// 'scrollUp' / 'scrollDown'  a swipe on the temple or the R1 ring: the glasses
//                  firmware scrolls the answer itself (1.0.8); the event marks
//                  the top / bottom edge so the answer stays up while read
// 'foregroundExit' / 'foregroundEnter'  the app leaving / returning to screen

/** Result of opening a microphone, including which route actually works. */
export interface MicStart {
  ok: boolean
  /** 'bridge' = the Even app delivers audio; 'browser' = WebView getUserMedia. */
  via: 'bridge' | 'browser'
  /** Human-readable reason when ok is false. */
  error?: string
}

export interface Glasses {
  readonly isReal: boolean
  getItem(key: string): Promise<string>
  setItem(key: string, value: string): Promise<void>
  /** Creates the page, or rebuilds it into `layout`, with this text filled in. */
  setPage(layout: LensLayout, texts: Record<number, string>): Promise<boolean>
  /** Rewrites one box of the page that is already up. */
  setText(id: number, name: string, text: string): Promise<void>
  startMic(source: MicSource): Promise<MicStart>
  stopMic(): Promise<void>
  onAudio(cb: (pcm: Uint8Array) => void): void
  onInput(cb: (input: GlassesInput) => void): void
  /**
   * The glasses' battery percentage, when the host can tell (1.4.6). Optional:
   * a preview or a test double has no battery, and the left box then shows the
   * phone's alone.
   */
  battery?(): Promise<number | null>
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

/** Hosts may hand audio over as Uint8Array, number[] or base64 — normalise it. */
export function toPcmBytes(raw: unknown): Uint8Array | null {
  if (!raw) return null
  if (raw instanceof Uint8Array) return raw
  if (raw instanceof ArrayBuffer) return new Uint8Array(raw)
  if (Array.isArray(raw)) return Uint8Array.from(raw as number[])
  if (typeof raw === 'string') {
    try {
      const bin = atob(raw)
      const out = new Uint8Array(bin.length)
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
      return out
    } catch {
      return null
    }
  }
  const obj = raw as { length?: number }
  if (typeof obj.length === 'number') {
    const out = new Uint8Array(obj.length)
    for (let i = 0; i < obj.length; i++) out[i] = (raw as Record<number, number>)[i] ?? 0
    return out
  }
  return null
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

function pageModel(layout: LensLayout, texts: Record<number, string>) {
  const boxes = lensContainers(layout)
  return {
    containerTotalNum: boxes.length,
    textObject: boxes.map(
      (box) =>
        new TextContainerProperty({
          xPosition: box.x,
          yPosition: box.y,
          width: box.width,
          height: box.height,
          borderWidth: box.borderWidth,
          ...(box.borderWidth && box.borderColor !== undefined ? { borderColor: box.borderColor } : {}),
          ...(box.borderWidth && box.borderRadius !== undefined ? { borderRadius: box.borderRadius } : {}),
          paddingLength: box.padding,
          containerID: box.id,
          containerName: box.name,
          content: texts[box.id] ?? '',
          ...(box.textColor !== undefined ? { textColor: box.textColor } : {}),
          isEventCapture: box.capture ? 1 : 0,
        }),
    ),
  }
}

function classify(eventType: OsEventTypeList | undefined, present: boolean): GlassesInput | null {
  if (!present) return null
  // A swipe arrives as its own event type, from the text container or as a
  // system event (R1 ring) — both are read here (1.0.6).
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
 * separate one, so 정지 on a double tap can never eat a page turn.
 */
export const classifyInput = classify

/** The three envelopes the host can put an event in (1.2.0). */
export interface GlassesEventLike {
  textEvent?: { eventType?: OsEventTypeList }
  listEvent?: { eventType?: OsEventTypeList }
  sysEvent?: { eventType?: OsEventTypeList }
}

/**
 * Reads one host event from whichever envelope carries it (1.2.0).
 *
 * The G2's temple, the G2's left temple and the Even R1 ring all arrive as a
 * `sysEvent` (with `eventSource` saying which), while a tap on a text container
 * can arrive as a `textEvent` and a list selection as a `listEvent`. Every one of
 * them can carry CLICK, DOUBLE_CLICK, SCROLL_TOP and SCROLL_BOTTOM, so all four
 * are read from all three envelopes instead of trusting the first one present —
 * a host that sends a click in `textEvent` next to an IMU `sysEvent` used to lose
 * the click entirely.
 */
export function classifyEvent(event: GlassesEventLike | null | undefined): GlassesInput | null {
  if (!event) return null
  let tap: GlassesInput | null = null
  for (const key of ['sysEvent', 'textEvent', 'listEvent'] as const) {
    const payload = event[key]
    if (!payload) continue
    const input = classify(payload.eventType, true)
    if (!input) continue
    // A double tap is never swallowed by another envelope's plain tap.
    if (input === 'doubleTap') return 'doubleTap'
    if (input === 'tap') {
      tap ??= input
      continue
    }
    return input
  }
  return tap
}

/**
 * One page per swipe. The firmware can repeat a scroll event in a burst at the
 * start or end of a page, and one long swipe can arrive as two events; without
 * this a single swipe could jump two pages. 250 ms is shorter than any two
 * deliberate swipes.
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

/**
 * 1.5.2: the glasses' textContainerUpgrade writes are batched every 120 ms —
 * the HomeLabs trick against BLE stutter. A burst of lens updates (the status
 * line plus the body, interim subtitles, a stream of price ticks) collapses to
 * one write per box per window, carrying only the newest text.
 */
export const TEXT_BATCH_MS = 120

export interface TextUpdate {
  id: number
  name: string
  content: string
}

export interface TextBatcher {
  /** Queues the newest text for one box; a window opens on the first change. */
  setText(id: number, name: string, content: string): void
  /** Sends everything queued now, in one pass (tests and leaving). */
  flush(): Promise<void>
  /** Drops everything queued (a page rebuild owns the boxes from then on). */
  cancel(): void
}

export function createTextBatcher(
  send: (u: TextUpdate) => Promise<void>,
  delayMs = TEXT_BATCH_MS,
): TextBatcher {
  const pending = new Map<number, TextUpdate>()
  const lastSent = new Map<number, string>()
  let timer: ReturnType<typeof setTimeout> | null = null
  let chain: Promise<unknown> = Promise.resolve()

  function flush(): Promise<void> {
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
    const batch = [...pending.values()]
    pending.clear()
    for (const u of batch) {
      if (lastSent.get(u.id) === u.content) continue
      lastSent.set(u.id, u.content)
      chain = chain.then(() => send(u)).catch(() => undefined)
    }
    return chain.then(() => undefined)
  }

  return {
    setText(id: number, name: string, content: string) {
      pending.set(id, { id, name, content })
      // The window is not extended by later changes: at most one write per
      // 120 ms even while a translation keeps updating every frame.
      if (timer === null) {
        timer = setTimeout(() => {
          timer = null
          void flush()
        }, delayMs)
      }
    },
    flush,
    cancel() {
      if (timer) clearTimeout(timer)
      timer = null
      pending.clear()
      lastSent.clear()
    },
  }
}

export class RealGlasses implements Glasses {
  readonly isReal = true
  private serial = makeQueue()
  private batcher: TextBatcher = createTextBatcher((u) =>
    this.serial('text', () =>
      this.bridge.textContainerUpgrade(new TextContainerUpgrade({ containerID: u.id, containerName: u.name, content: u.content })),
    ).then(() => undefined),
  )
  private audioCbs: ((pcm: Uint8Array) => void)[] = []
  private inputCbs: ((i: GlassesInput) => void)[] = []
  private created = false

  /** When the host last handed us audio, to detect a silently dead mic. */
  private audioAt = 0
  private fallbackTimer: ReturnType<typeof setTimeout> | null = null
  private lastError = ''
  /** One page per swipe, however the firmware bursts the event. */
  private allowScroll = createScrollGate()

  constructor(private bridge: EvenAppBridge) {
    bridge.onEvenHubEvent((event) => {
      const raw = event.audioEvent?.audioPcm
      if (raw) {
        const pcm = toPcmBytes(raw)
        if (!pcm || !pcm.length) return
        this.audioAt = Date.now()
        for (const cb of this.audioCbs) cb(pcm)
        return
      }
      const input = classifyEvent(event)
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

  async setPage(layout: LensLayout, texts: Record<number, string>) {
    // A new page owns every box: text queued for the old one must not land on it.
    this.batcher.cancel()
    const model = pageModel(layout, texts)
    if (this.created) {
      try {
        const ok = await this.serial('rebuild', () => this.bridge.rebuildPageContainer(new RebuildPageContainer(model)))
        return !!ok
      } catch (err) {
        console.warn('[glasses] rebuild failed', err)
        return false
      }
    }
    try {
      const res = await this.serial('create', () =>
        this.bridge.createStartUpPageContainer(new CreateStartUpPageContainer(model)),
      )
      this.created = res === 0
      return this.created
    } catch (err) {
      console.warn('[glasses] create failed', err)
      return false
    }
  }

  async setText(id: number, name: string, content: string) {
    // 1.5.2: queued in the 120 ms batcher (see createTextBatcher). Resolving now
    // keeps a paint from waiting two windows for its status and body boxes.
    this.batcher.setText(id, name, content)
  }

  /**
   * Opens a microphone inside the Even app. The glasses bridge is the only
   * microphone that works here: the WebView blocks `getUserMedia` for security,
   * which is why asking it for a mic used to end in a "permission denied" note
   * the wearer could not act on. So `browser` means the glasses mic here, and a
   * refused phone mic is retried on the glasses rather than on getUserMedia.
   */
  async startMic(source: MicSource): Promise<MicStart> {
    this.clearFallback()
    this.audioAt = 0
    this.lastError = ''

    if (source === 'glasses' || source === 'browser') {
      const glasses = await this.openBridgeMic(AudioInputSource.Glasses)
      if (glasses.ok) return glasses
      const phone = await this.openBridgeMic(AudioInputSource.Phone)
      return phone.ok ? phone : { ok: false, via: 'bridge', error: this.micFailureNote() }
    }

    const phone = await this.openBridgeMic(AudioInputSource.Phone)
    if (phone.ok) {
      // Some hosts answer "true" but never actually push PCM. Give the bridge
      // 1.5 s, then listen through the glasses mic — never through the WebView,
      // which the Even app cannot open at all.
      this.fallbackTimer = setTimeout(() => {
        this.fallbackTimer = null
        if (this.audioAt) return
        console.warn('[glasses] no audio from host phone mic, switching to glasses mic')
        void this.openBridgeMic(AudioInputSource.Glasses)
      }, 1500)
      return phone
    }

    const glasses = await this.openBridgeMic(AudioInputSource.Glasses)
    return glasses.ok ? glasses : { ok: false, via: 'bridge', error: this.micFailureNote() }
  }

  /** One `audioControl(true, source)` call, through the serial queue. */
  private async openBridgeMic(src: AudioInputSource): Promise<MicStart> {
    let ok = false
    try {
      ok = await this.serial('mic on', () => this.bridge.audioControl(true, src), 6000)
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : String(err)
      console.warn('[glasses] audioControl failed', err)
    }
    if (!ok) console.warn('[glasses] audioControl returned false for', src, this.lastError)
    return ok ? { ok: true, via: 'bridge' } : { ok: false, via: 'bridge', error: this.lastError }
  }

  /**
   * Never says "permission denied": in the Even app the microphone permission
   * comes from the app manifest the wearer already installed, so a refusal here
   * is a connection problem, not something they can allow in a settings screen.
   */
  private micFailureNote(): string {
    return this.lastError.includes('timed out')
      ? '안경 연결이 응답하지 않아요. 안경을 다시 연결한 뒤 한 번 더 눌러 주세요. 급하면 아래에 질문을 직접 적어 주세요.'
      : '마이크를 열지 못했어요. 설정에서 마이크를 “안경 마이크”로 바꿔 보시고, 급하면 아래에 질문을 직접 적어 주세요.'
  }

  private clearFallback() {
    if (this.fallbackTimer) clearTimeout(this.fallbackTimer)
    this.fallbackTimer = null
  }

  async stopMic() {
    this.clearFallback()
    try {
      await this.serial('mic off', () => this.bridge.audioControl(false))
    } catch {
      /* ignore */
    }
  }

  onAudio(cb: (pcm: Uint8Array) => void) {
    this.audioCbs.push(cb)
  }

  onInput(cb: (i: GlassesInput) => void) {
    this.inputCbs.push(cb)
  }

  /**
   * The G2's own level from the Even app's device info (1.4.6). A null here is a
   * missing number, not a broken lens: the phone's battery still shows.
   */
  async battery(): Promise<number | null> {
    try {
      const info = await this.serial('device info', () => this.bridge.getDeviceInfo(), 3000)
      const level = Number(info?.status?.batteryLevel)
      return Number.isFinite(level) ? Math.max(0, Math.min(100, Math.round(level))) : null
    } catch (err) {
      console.warn('[glasses] battery read failed', err)
      return null
    }
  }

  async exit() {
    this.clearFallback()
    this.batcher.cancel()
    await this.serial('exit', () => this.bridge.shutDownPageContainer(1))
  }
}

/** Browser preview: lens drawn in #lens-preview, computer mic via Web Audio. */
class PreviewGlasses implements Glasses {
  readonly isReal = false
  private audioCbs: ((pcm: Uint8Array) => void)[] = []
  private inputCbs: ((i: GlassesInput) => void)[] = []
  private stopAudio: (() => void) | null = null
  private texts: Record<number, string> = {}
  private wired = false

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

  async setPage(layout: LensLayout, texts: Record<number, string>) {
    void layout
    this.texts = { ...texts }
    const lens = document.getElementById('lens-preview')
    if (lens && !this.wired) {
      this.wired = true
      lens.addEventListener('click', () => this.inputCbs.forEach((cb) => cb('tap')))
      lens.addEventListener('dblclick', () => this.inputCbs.forEach((cb) => cb('doubleTap')))
      // A mouse/trackpad wheel stands in for the temple (or R1 ring) swipe.
      const allowScroll = createScrollGate()
      lens.addEventListener('wheel', (e) => {
        if (!e.deltaY || !allowScroll()) return
        const input: GlassesInput = e.deltaY > 0 ? 'scrollDown' : 'scrollUp'
        this.inputCbs.forEach((cb) => cb(input))
      })
    }
    return true
  }

  async setText(id: number, text: string) {
    this.texts = { ...this.texts, [id]: text }
  }

  async startMic(): Promise<MicStart> {
    if (this.stopAudio) return { ok: true, via: 'browser' }
    try {
      this.stopAudio = await startBrowserMic((pcm) => this.audioCbs.forEach((cb) => cb(pcm)))
      return { ok: true, via: 'browser' }
    } catch (err) {
      this.stopAudio = null
      console.warn('[preview] mic unavailable', err)
      return { ok: false, via: 'browser', error: err instanceof Error ? err.message : String(err) }
    }
  }

  async stopMic() {
    this.stopAudio?.()
    this.stopAudio = null
  }

  onAudio(cb: (pcm: Uint8Array) => void) {
    this.audioCbs.push(cb)
  }

  onInput(cb: (i: GlassesInput) => void) {
    this.inputCbs.push(cb)
  }

  async exit() {
    await this.stopMic()
  }
}

/** Converts float samples (-1..1) to PCM s16le bytes. */
export function floatToPcm16(samples: Float32Array): Uint8Array {
  const out = new Uint8Array(samples.length * 2)
  const view = new DataView(out.buffer)
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]))
    view.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true)
  }
  return out
}

/** Linear resampling, used when the WebView ignores the 16 kHz request. */
export function resample(input: Float32Array, from: number, to: number): Float32Array {
  if (from === to || !input.length) return input
  const ratio = from / to
  const len = Math.max(1, Math.round(input.length / ratio))
  const out = new Float32Array(len)
  for (let i = 0; i < len; i++) {
    const pos = i * ratio
    const i0 = Math.floor(pos)
    const i1 = Math.min(input.length - 1, i0 + 1)
    const frac = pos - i0
    out[i] = input[i0] * (1 - frac) + input[i1] * frac
  }
  return out
}

export function describeMicError(err: unknown): string {
  const name = (err as { name?: string })?.name ?? ''
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return '마이크 권한이 거부됐어요. Even 앱(또는 브라우저) 설정에서 마이크를 허용해 주세요.'
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') return '마이크를 찾지 못했어요.'
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return '다른 앱이 마이크를 쓰고 있어요. 통화·녹음 앱을 닫고 다시 시도해 주세요.'
  }
  return err instanceof Error ? err.message : '마이크를 열지 못했어요.'
}

/** Opens whichever microphone this environment can actually give us. */
export async function startBrowserMic(onPcm: (pcm: Uint8Array) => void): Promise<() => void> {
  const media = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined
  if (!media?.getUserMedia) throw new Error('이 화면에서는 마이크를 쓸 수 없어요. 휴대폰에서 열어 주세요.')
  let stream: MediaStream
  try {
    stream = await media.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    })
  } catch (err) {
    throw new Error(describeMicError(err))
  }

  // Ask for 16 kHz; if the WebView refuses that rate, take the native rate and
  // resample, so a missing 16 kHz support cannot make the app deaf.
  let ctx: AudioContext
  try {
    ctx = new AudioContext({ sampleRate: SAMPLE_RATE })
  } catch {
    ctx = new AudioContext()
  }

  const src = ctx.createMediaStreamSource(stream)
  const proc = ctx.createScriptProcessor(2048, 1, 1)
  proc.onaudioprocess = (e) => {
    const data = e.inputBuffer.getChannelData(0)
    const pcm = floatToPcm16(ctx.sampleRate === SAMPLE_RATE ? data : resample(data, ctx.sampleRate, SAMPLE_RATE))
    onPcm(pcm)
  }
  src.connect(proc)
  proc.connect(ctx.destination)

  // Browsers (and Android WebViews) start audio suspended until the page is
  // touched; keep trying for a few seconds so a fresh open starts listening.
  const resume = () => {
    if (ctx.state === 'suspended') void ctx.resume().catch(() => {})
  }
  resume()
  const tick = setInterval(resume, 500)
  const stopTick = setTimeout(() => clearInterval(tick), 6000)
  document.addEventListener('pointerdown', resume, { once: false })
  document.addEventListener('visibilitychange', resume)

  return () => {
    clearInterval(tick)
    clearTimeout(stopTick)
    document.removeEventListener('pointerdown', resume)
    document.removeEventListener('visibilitychange', resume)
    proc.onaudioprocess = null
    proc.disconnect()
    src.disconnect()
    stream.getTracks().forEach((t) => t.stop())
    void ctx.close().catch(() => {})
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
