// Even Hub SDK 위의 얇은 층: 안경 HUD 세 칸 + 그림 한 칸(미니 지도) + 입력.
//
// 화면은 TextContainer 세 개와 ImageContainer 하나다(목록 컴포넌트가 아니다 —
// HUD 는 고정된 칸이고, 쓸기는 안경 펌웨어가 아니라 이 앱이 "구간 넘기기"로
// 해석한다).
//
//   ┌ TOP     0 …  64   목적지 / 남은 거리·시간                (576 폭)
//   ├ MAP     4 … 204 ┐  미니 지도·나침반 (200×144)
//   │        y 72 … 216┘
//   │ CENTER 208 … 576   아이콘 · 다음 회전 · 도로명 · 구간   (368 폭)
//   └ BOTTOM 222 … 288  그다음 회전 · 조작 안내               (576 폭)
//
// 그림 칸은 SDK 0.0.16 의 ImageContainerProperty 제약(가로 20~288, 세로 20~144)을
// 지켰고, 그리는 내용은 minimap-draw.encodeSketch 가 만든 PNG 다(호스트가 4bit
// 회색으로 바꾼다). 페이지 컨테이너는 모두 네 개 — SDK 상한(그림 4 + 나머지 8) 안.
//
// 쓸기(SCROLL_TOP/BOTTOM)는 내용이 넘치지 않아도 이벤트로 온다(ai 1.3.1 에서
// 확인). 펌웨어가 같은 이벤트를 몰아 보내므로 문 하나(250ms)를 두고, 한 번
// 쓸기에 한 구간만 넘긴다.

import {
  CreateStartUpPageContainer,
  ImageContainerProperty,
  ImageRawDataUpdate,
  ImageRawDataUpdateResult,
  OsEventTypeList,
  RebuildPageContainer,
  StartUpPageCreateResult,
  TextContainerProperty,
  TextContainerUpgrade,
  waitForEvenAppBridge,
  type EvenAppBridge,
} from '@evenrealities/even_hub_sdk'
import type { HudTexts } from './hud'
import { encodeSketch, drawSketch, type SketchCtx } from './minimap-draw'
import type { SketchModel } from './minimap'

export const LENS_W = 576
export const LENS_H = 288
export const LINE_H = 27
export const PAD = 4

export const TOP_ID = 1
export const TOP_NAME = 'top'
export const CENTER_ID = 2
export const CENTER_NAME = 'center'
export const BOTTOM_ID = 3
export const BOTTOM_NAME = 'bottom'

/** 그림 칸(미니 지도·나침반) — SDK 제약: 가로 20~288, 세로 20~144. */
export const MAP_ID = 4
export const MAP_NAME = 'map'
export const MAP_X = 4
export const MAP_Y = 72
export const MAP_W = 200
export const MAP_H = 144
/** 안경 그림 한 장을 기다리는 시간(넘으면 건너뛰고 글자부터 보낸다). */
export const IMAGE_TIMEOUT_MS = 5000

export interface HudBox {
  id: number
  name: string
  x: number
  y: number
  width: number
  height: number
  padding: number
  borderWidth: number
  capture: boolean
  textColor?: number
}

/** 세 글자 칸의 자리 — 폰 미리보기도 같은 숫자로 그린다. */
export const HUD_BOXES: readonly HudBox[] = [
  { id: TOP_ID, name: TOP_NAME, x: 0, y: 0, width: LENS_W, height: 64, padding: PAD, borderWidth: 0, capture: false, textColor: 2 },
  { id: CENTER_ID, name: CENTER_NAME, x: 208, y: 66, width: 368, height: 156, padding: PAD, borderWidth: 0, capture: true },
  { id: BOTTOM_ID, name: BOTTOM_NAME, x: 0, y: 222, width: LENS_W, height: 64, padding: PAD, borderWidth: 0, capture: false, textColor: 2 },
]

/** 그림 칸의 자리(테스트·폰 미리보기용). */
export const MAP_BOX = { x: MAP_X, y: MAP_Y, width: MAP_W, height: MAP_H } as const

/** 한 상자의 글자 영역: 폭과 줄 수. */
export function boxGeometry(box: HudBox) {
  const frame = 2 * box.padding + 2 * box.borderWidth
  return {
    maxWidth: Math.max(20, box.width - frame),
    maxLines: Math.max(1, Math.floor((box.height - frame) / LINE_H)),
    width: box.width,
    height: box.height,
  }
}

/** 가운데 칸의 글자 영역(테스트·폰 미리보기용). */
export function centerGeometry() {
  return boxGeometry(HUD_BOXES[1])
}

export type GlassesInput =
  | 'tap'
  | 'doubleTap'
  | 'scrollUp'
  | 'scrollDown'
  | 'foregroundExit'
  | 'foregroundEnter'

export interface Glasses {
  readonly isReal: boolean
  getItem(key: string): Promise<string>
  setItem(key: string, value: string): Promise<void>
  /** 네 칸을 모두 새로 그린다(처음 한 번, 또는 배치가 바뀔 때). */
  showHud(texts: HudTexts, sketch?: SketchModel | null): Promise<boolean>
  /** 칸 안의 글자만 바꾼다(걷는 동안 매 초 — 깜빡임 없이). */
  updateHud(texts: HudTexts): Promise<void>
  /** 그림 칸에 미니 지도를 새로 보낸다. 안경에 못 보냈으면 false. */
  updateMap(sketch: SketchModel | null): Promise<boolean>
  onInput(cb: (input: GlassesInput) => void): void
  exit(): Promise<void>
}

// SDK 는 BLE 링크가 끊기지 않게 호출을 겹치지 않게 보내야 하고, 한 호출이 멈출
// 수 있다. 모든 호출을 한 줄로 세우고 시간 제한을 둔다.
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

function boxModel(box: HudBox, content: string) {
  return new TextContainerProperty({
    xPosition: box.x,
    yPosition: box.y,
    width: box.width,
    height: box.height,
    borderWidth: box.borderWidth,
    paddingLength: box.padding,
    containerID: box.id,
    containerName: box.name,
    content,
    isEventCapture: box.capture ? 1 : 0,
    ...(box.textColor !== undefined ? { textColor: box.textColor } : {}),
  })
}

/** 그림 칸 모델 — 자리만 잡고 내용은 updateImageRawData 로 채운다. */
export function mapModel() {
  return new ImageContainerProperty({
    xPosition: MAP_X,
    yPosition: MAP_Y,
    width: MAP_W,
    height: MAP_H,
    containerID: MAP_ID,
    containerName: MAP_NAME,
  })
}

/** 네 칸짜리 페이지 모델. */
export function hudPage(texts: HudTexts) {
  return {
    containerTotalNum: HUD_BOXES.length + 1,
    textObject: HUD_BOXES.map((box) =>
      boxModel(box, box.id === TOP_ID ? texts.top : box.id === CENTER_ID ? texts.center : texts.bottom),
    ),
    imageObject: [mapModel()],
  }
}

/** 안경 입력 → 우리가 아는 여섯 가지. */
export function classifyInput(eventType: OsEventTypeList | undefined, present: boolean): GlassesInput | null {
  if (!present) return null
  if (eventType === OsEventTypeList.SCROLL_TOP_EVENT) return 'scrollUp'
  if (eventType === OsEventTypeList.SCROLL_BOTTOM_EVENT) return 'scrollDown'
  // 하드웨어에서 평범한 톡은 eventType 없이(CLICK_EVENT=0) 올 수 있다.
  if (eventType === undefined || eventType === OsEventTypeList.CLICK_EVENT) return 'tap'
  if (eventType === OsEventTypeList.DOUBLE_CLICK_EVENT) return 'doubleTap'
  if (eventType === OsEventTypeList.FOREGROUND_EXIT_EVENT) return 'foregroundExit'
  if (eventType === OsEventTypeList.FOREGROUND_ENTER_EVENT) return 'foregroundEnter'
  return null
}

export interface GlassesEventLike {
  textEvent?: { eventType?: OsEventTypeList }
  listEvent?: { eventType?: OsEventTypeList }
  sysEvent?: { eventType?: OsEventTypeList }
}

/**
 * 호스트 이벤트를 어느 봉투에 담아 보내든 읽는다. 안경 다리·왼쪽 다리·R1 링은
 * sysEvent 로, 글자 상자 톡은 textEvent 로 오고, 한 봉투에 IMU 이벤트가 같이
 * 와도 클릭을 잃지 않는다. 두 번 톡은 다른 봉투의 한 번 톡에 먹히지 않는다.
 */
export function classifyEvent(event: GlassesEventLike | null | undefined): GlassesInput | null {
  if (!event) return null
  let tap: GlassesInput | null = null
  for (const key of ['sysEvent', 'textEvent', 'listEvent'] as const) {
    const payload = event[key]
    if (!payload) continue
    const input = classifyInput(payload.eventType, true)
    if (!input) continue
    if (input === 'doubleTap') return 'doubleTap'
    if (input === 'tap') {
      tap ??= input
      continue
    }
    return input
  }
  return tap
}

/** 한 번 쓸기에 한 칸. 펌웨어가 같은 이벤트를 몰아 보낸다. */
export const SCROLL_COOLDOWN_MS = 250

export function createScrollGate(ms = SCROLL_COOLDOWN_MS): (now?: number) => boolean {
  let last = Number.NEGATIVE_INFINITY
  return (now = Date.now()) => {
    if (now - last < ms) return false
    last = now
    return true
  }
}

/** 폰 미리보기의 그림 칸 크기(안경 200×144 의 두 배로 또렷하게). */
export const PREVIEW_MAP_W = MAP_W * 2
export const PREVIEW_MAP_H = MAP_H * 2

/**
 * 폰 화면의 "안경 화면 미리보기"에 같은 내용을 그린다.
 * Even 앱 안(RealGlasses)에서도 같은 함수로 그려 미리보기가 비지 않게 한다.
 */
export function drawLensPreview(texts: HudTexts, sketch?: SketchModel | null): void {
  if (typeof document === 'undefined') return
  for (const [cls, key] of [
    ['lens-top', 'top'],
    ['lens-center', 'center'],
    ['lens-bottom', 'bottom'],
  ] as const) {
    const node = document.querySelector(`#lens-preview .${cls}`)
    if (node) node.textContent = texts[key]
  }
  drawPreviewMap(sketch)
}

/** 미리보기 그림 칸(canvas) — 캔버스가 없는 곳(happy-dom)에서는 조용히 넘어간다. */
export function drawPreviewMap(sketch: SketchModel | null | undefined): void {
  if (!sketch || typeof document === 'undefined') return
  const canvas = document.querySelector('#lens-preview .lens-map') as HTMLCanvasElement | null
  if (!canvas) return
  let ctx: CanvasRenderingContext2D | null = null
  try {
    canvas.width = PREVIEW_MAP_W
    canvas.height = PREVIEW_MAP_H
    ctx = canvas.getContext('2d')
  } catch {
    return
  }
  if (!ctx) return
  drawSketch(ctx as unknown as SketchCtx, sketch, PREVIEW_MAP_W, PREVIEW_MAP_H)
}

export class RealGlasses implements Glasses {
  readonly isReal = true
  private serial = makeQueue()
  private inputCbs: ((input: GlassesInput) => void)[] = []
  private created = false
  private allowScroll = createScrollGate()
  private lastTexts: HudTexts = { top: '', center: '', bottom: '' }
  private lastSketch: SketchModel | null = null
  /** 그림 칸을 계속 보낼 수 있는가(거부가 거듭되면 글자만 쓴다). */
  private imageOk = true
  private imageFails = 0

  constructor(private bridge: EvenAppBridge) {
    bridge.onEvenHubEvent((event) => {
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

  async showHud(texts: HudTexts, sketch?: SketchModel | null): Promise<boolean> {
    this.lastTexts = { ...texts }
    if (sketch !== undefined) this.lastSketch = sketch
    const model = hudPage(texts)
    if (this.created) {
      try {
        const ok = await this.serial('rebuild', () =>
          this.bridge.rebuildPageContainer(new RebuildPageContainer(model as never)),
        )
        if (ok !== false && this.lastSketch) void this.updateMap(this.lastSketch)
        return ok !== false
      } catch (err) {
        console.warn('[glasses] rebuild failed', err)
        return false
      }
    }
    try {
      const res = await this.serial('create', () =>
        this.bridge.createStartUpPageContainer(new CreateStartUpPageContainer(model as never)),
      )
      this.created = res === StartUpPageCreateResult.success
      if (!this.created) console.warn('[glasses] create result', res)
      return this.created
    } catch (err) {
      console.warn('[glasses] create failed', err)
      return false
    }
  }

  async updateHud(texts: HudTexts): Promise<void> {
    this.lastTexts = { ...texts }
    drawLensPreview(texts, this.lastSketch)
    const entries: [HudBox, string][] = [
      [HUD_BOXES[0], texts.top],
      [HUD_BOXES[1], texts.center],
      [HUD_BOXES[2], texts.bottom],
    ]
    for (const [box, content] of entries) {
      try {
        await this.serial(`text-${box.name}`, () =>
          this.bridge.textContainerUpgrade(
            new TextContainerUpgrade({ containerID: box.id, containerName: box.name, content }),
          ),
        )
      } catch (err) {
        console.warn('[glasses] text update failed', box.name, err)
        return
      }
    }
  }

  /**
   * 그림 칸에 미니 지도를 보낸다. 한 번에 하나만(serial), 그리고 5초를 넘기면
   * 건너뛴다 — 그림이 느리다고 글자 갱신이 막히면 안 된다.
   */
  async updateMap(sketch: SketchModel | null): Promise<boolean> {
    if (!sketch) return false
    this.lastSketch = sketch
    drawLensPreview(this.lastTexts, sketch)
    if (!this.created || !this.imageOk) return false
    const bytes = await encodeSketch(sketch, MAP_W, MAP_H)
    if (!bytes) {
      this.imageOk = false
      return false
    }
    try {
      const result = await this.serial(
        'map',
        () =>
          this.bridge.updateImageRawData(
            new ImageRawDataUpdate({
              containerID: MAP_ID,
              containerName: MAP_NAME,
              imageData: bytes,
            }),
          ),
        IMAGE_TIMEOUT_MS,
      )
      const ok = ImageRawDataUpdateResult.normalize(result) === ImageRawDataUpdateResult.success
      if (ok) {
        this.imageFails = 0
        return true
      }
      this.imageFails += 1
      console.warn('[glasses] image update rejected', result)
      if (this.imageFails >= 3) {
        this.imageOk = false
        console.warn('[glasses] 그림 칸을 그만 보냅니다 — 글자만 계속')
      }
      return false
    } catch (err) {
      this.imageFails += 1
      console.warn('[glasses] image update failed', err)
      if (this.imageFails >= 3) this.imageOk = false
      return false
    }
  }

  onInput(cb: (input: GlassesInput) => void) {
    this.inputCbs.push(cb)
  }

  async exit() {
    await this.serial('exit', () => this.bridge.shutDownPageContainer(1))
  }
}

/** 브라우저 미리보기: #lens-preview 에 같은 네 칸을 그리고 클릭·휠을 입력으로. */
class PreviewGlasses implements Glasses {
  readonly isReal = false
  private inputCbs: ((input: GlassesInput) => void)[] = []
  private texts: HudTexts = { top: '', center: '', bottom: '' }
  private sketch: SketchModel | null = null
  private allowScroll = createScrollGate()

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

  async showHud(texts: HudTexts, sketch?: SketchModel | null): Promise<boolean> {
    this.texts = { ...texts }
    if (sketch !== undefined) this.sketch = sketch
    this.bind()
    this.draw()
    return true
  }

  async updateHud(texts: HudTexts): Promise<void> {
    this.texts = { ...texts }
    this.draw()
  }

  async updateMap(sketch: SketchModel | null): Promise<boolean> {
    this.sketch = sketch
    this.draw()
    return !!sketch
  }

  private bind() {
    const lens = document.getElementById('lens-preview')
    if (!lens || lens.dataset.bound === '1') return
    lens.dataset.bound = '1'
    lens.addEventListener('click', (e) => {
      const row = (e.target as HTMLElement).closest('[data-nav]') as HTMLElement | null
      this.emit(row?.dataset.nav === 'next' ? 'scrollDown' : row?.dataset.nav === 'prev' ? 'scrollUp' : 'tap')
    })
    lens.addEventListener('dblclick', () => this.emit('doubleTap'))
    lens.addEventListener(
      'wheel',
      (e) => {
        if (!e.deltaY || !this.allowScroll()) return
        this.emit(e.deltaY > 0 ? 'scrollDown' : 'scrollUp')
      },
      { passive: true },
    )
  }

  private emit(input: GlassesInput) {
    for (const cb of this.inputCbs) cb(input)
  }

  private draw() {
    drawLensPreview(this.texts, this.sketch)
  }

  onInput(cb: (input: GlassesInput) => void) {
    this.inputCbs.push(cb)
  }

  async exit() {
    /* 브라우저 탭에서는 닫을 것이 없다 */
  }
}

function hasNativeBridge(): boolean {
  const w = window as unknown as { flutter_inappwebview?: { callHandler?: unknown } }
  return typeof w.flutter_inappwebview?.callHandler === 'function'
}

/** Even 앱에 붙거나, 잠깐 기다린 뒤 브라우저 미리보기로 돌아온다. */
export async function connectGlasses(timeoutMs = 2500): Promise<Glasses> {
  const deadline = Date.now() + timeoutMs
  while (!hasNativeBridge() && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 100))
  }
  if (!hasNativeBridge()) return new PreviewGlasses()
  const bridge = await waitForEvenAppBridge()
  return new RealGlasses(bridge)
}
