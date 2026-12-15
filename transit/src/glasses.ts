// Even Hub SDK 위의 얇은 층: 안경 HUD 세 칸과 입력.
//
// 화면은 TextContainer 세 개다(목록 컴포넌트가 아니다 — HUD 는 고정된 세 칸이고,
// 쓸기는 안경 펌웨어가 아니라 이 앱이 "즐겨찾기 넘기기"로 해석한다).
//
//   ┌ TOP     0 …  68   정류장/역 이름 · 몇 번째 · 갱신 시각
//   ├ CENTER 70 … 220   도착 4줄 (360번 3분 후 (2정거장))
//   └ BOTTOM 222 … 286  조작 안내
//
// 쓸기(SCROLL_TOP/BOTTOM)는 내용이 넘치지 않아도 이벤트로 온다(ai 1.3.1 에서 확인).
// 펌웨어가 같은 이벤트를 몰아 보내므로 문 하나(250ms)를 두고, 한 번 쓸기에 하나만 넘긴다.

import {
  CreateStartUpPageContainer,
  OsEventTypeList,
  RebuildPageContainer,
  StartUpPageCreateResult,
  TextContainerProperty,
  TextContainerUpgrade,
  waitForEvenAppBridge,
  type EvenAppBridge,
} from '@evenrealities/even_hub_sdk'
import { clampLensText } from './lens'
import type { HudTexts } from './hud'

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

/** 세 칸의 자리 — 폰 미리보기도 같은 숫자로 그린다. */
export const HUD_BOXES: readonly HudBox[] = [
  { id: TOP_ID, name: TOP_NAME, x: 0, y: 0, width: LENS_W, height: 68, padding: PAD, borderWidth: 0, capture: false, textColor: 2 },
  { id: CENTER_ID, name: CENTER_NAME, x: 0, y: 70, width: LENS_W, height: 150, padding: PAD, borderWidth: 0, capture: true },
  { id: BOTTOM_ID, name: BOTTOM_NAME, x: 0, y: 222, width: LENS_W, height: 64, padding: PAD, borderWidth: 0, capture: false, textColor: 2 },
]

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
  /** 세 칸을 모두 새로 그린다(처음 한 번, 또는 배치가 바뀔 때). */
  showHud(texts: HudTexts): Promise<boolean>
  /** 칸 안의 글자만 바꾼다(자동 갱신마다 — 깜빡임 없이). */
  updateHud(texts: HudTexts): Promise<void>
  onInput(cb: (input: GlassesInput) => void): void
  exit(): Promise<void>
}

/** 폰 화면의 "안경 화면 미리보기"(#lens-preview) 세 칸에 같은 글자를 넣는다.
 *  브라우저 미리보기와 Even 앱 안의 WebView 가 둘 다 이 함수로 그린다 — 앱 안에서도
 *  미리보기가 비어 있지 않게(예전에는 PreviewGlasses 만 그렸다). */
export function drawLensPreview(texts: HudTexts): void {
  if (typeof document === 'undefined') return
  for (const [cls, key] of [
    ['lens-top', 'top'],
    ['lens-center', 'center'],
    ['lens-bottom', 'bottom'],
  ] as const) {
    const node = document.querySelector(`#lens-preview .${cls}`)
    if (node) node.textContent = texts[key]
  }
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
    content: clampLensText(content),
    isEventCapture: box.capture ? 1 : 0,
    ...(box.textColor !== undefined ? { textColor: box.textColor } : {}),
  })
}

/** 세 칸짜리 페이지 모델. */
export function hudPage(texts: HudTexts) {
  return {
    containerTotalNum: HUD_BOXES.length,
    textObject: HUD_BOXES.map((box) =>
      boxModel(box, box.id === TOP_ID ? texts.top : box.id === CENTER_ID ? texts.center : texts.bottom),
    ),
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
 * 호스트 이벤트를 어느 봉투에 담아 보내든 읽는다. 안경 다리·R1 링은 sysEvent 로,
 * 글자 상자 톡은 textEvent 로 오고, 한 봉투에 IMU 이벤트가 같이 와도 클릭을 잃지
 * 않는다. 두 번 톡은 다른 봉투의 한 번 톡에 먹히지 않는다.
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

export class RealGlasses implements Glasses {
  readonly isReal = true
  private serial = makeQueue()
  private inputCbs: ((input: GlassesInput) => void)[] = []
  private created = false
  private allowScroll = createScrollGate()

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

  async showHud(texts: HudTexts): Promise<boolean> {
    // 안경에 보내는 것과 같은 글자를 폰 미리보기에도 그린다(Even 앱 안에서도 보이게).
    drawLensPreview(texts)
    const model = hudPage(texts)
    if (this.created) {
      try {
        const ok = await this.serial('rebuild', () =>
          this.bridge.rebuildPageContainer(new RebuildPageContainer(model as never)),
        )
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
      return this.created
    } catch (err) {
      console.warn('[glasses] create failed', err)
      return false
    }
  }

  async updateHud(texts: HudTexts): Promise<void> {
    drawLensPreview(texts)
    const entries: [HudBox, string][] = [
      [HUD_BOXES[0], texts.top],
      [HUD_BOXES[1], texts.center],
      [HUD_BOXES[2], texts.bottom],
    ]
    for (const [box, content] of entries) {
      try {
        await this.serial(`text-${box.name}`, () =>
          this.bridge.textContainerUpgrade(
            new TextContainerUpgrade({
              containerID: box.id,
              containerName: box.name,
              content: clampLensText(content),
            }),
          ),
        )
      } catch (err) {
        console.warn('[glasses] text update failed', box.name, err)
        return
      }
    }
  }

  onInput(cb: (input: GlassesInput) => void) {
    this.inputCbs.push(cb)
  }

  async exit() {
    await this.serial('exit', () => this.bridge.shutDownPageContainer(1))
  }
}

/** 브라우저 미리보기: #lens-preview 에 같은 세 칸을 그리고 클릭·휠을 입력으로. */
class PreviewGlasses implements Glasses {
  readonly isReal = false
  private inputCbs: ((input: GlassesInput) => void)[] = []
  private texts: HudTexts = { top: '', center: '', bottom: '' }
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

  async showHud(texts: HudTexts): Promise<boolean> {
    this.texts = { ...texts }
    this.bind()
    this.draw()
    return true
  }

  async updateHud(texts: HudTexts): Promise<void> {
    this.texts = { ...texts }
    this.draw()
  }

  private bind() {
    const lens = document.getElementById('lens-preview')
    if (!lens || lens.dataset.bound === '1') return
    lens.dataset.bound = '1'
    lens.addEventListener('click', () => this.emit('tap'))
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
    drawLensPreview(this.texts)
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
