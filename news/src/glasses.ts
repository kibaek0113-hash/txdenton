// Even Hub SDK 위의 얇은 층.
//
// 실제 안경에서는 두 가지 화면을 쓴다.
//   · 목록 화면 — OS 의 목록 컴포넌트(ListContainerProperty). 쓸기로 항목을
//     옮기고, 어느 항목이 선택됐는지(currentSelectItemIndex)를 알려 준다.
//     선택 표시는 OS 가 그리는 테두리 + 상태줄의 "▶2/5" 이다.
//   · 기사 화면 — TextContainer 하나에 넘치는 본문. 펌웨어가 스스로 스크롤하고,
//     맨 위/아래에서 SCROLL_TOP/BOTTOM 이벤트를 보낸다(그때 이전/다음 기사).
//
// 브라우저(개발·폰 미리보기)에서는 #lens-preview 에 같은 내용을 그리고, 클릭·
// 더블클릭·휠을 같은 입력으로 바꾼다.

import {
  CreateStartUpPageContainer,
  ListContainerProperty,
  ListItemContainerProperty,
  OsEventTypeList,
  RebuildPageContainer,
  StartUpPageCreateResult,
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
export const MAIN_ID = 2
export const MAIN_NAME = 'main'

export type GlassesInput =
  | 'tap'
  | 'doubleTap'
  | 'scrollUp'
  | 'scrollDown'
  | 'foregroundExit'
  | 'foregroundEnter'

/** 하나의 입력. 목록 화면에서 오면 몇 번째 항목인지(index)도 함께 온다. */
export interface InputSignal {
  kind: GlassesInput
  /** 목록에서 온 입력이면 그때 선택된 항목(0부터). */
  index?: number
}

export interface Glasses {
  readonly isReal: boolean
  /** 목록의 고른 줄을 글자(▶)로 그리는가 — 실제 OS 목록에서는 false. */
  readonly marksSelectionInList: boolean
  getItem(key: string): Promise<string>
  setItem(key: string, value: string): Promise<void>
  /** 미리보기에서만: 고른 줄 표시를 옮긴다(실제 안경은 OS 가 그린다). */
  setSelected?(index: number): void
  /** 목록 화면: 상태줄 + 번호 붙은 5줄. */
  showList(status: string, items: string[]): Promise<boolean>
  /** 기사 화면: 상태줄 + 넘치는 본문 한 덩어리. */
  showArticle(status: string, body: string): Promise<boolean>
  /** 목록 화면의 상태줄만 바꾼다(선택 이동 때 목록을 다시 그리지 않는다). */
  setStatus(text: string): Promise<void>
  onInput(cb: (signal: InputSignal) => void): void
  exit(): Promise<void>
}

/** 본문 영역: 한 줄 상태줄 아래. */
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

// SDK 는 BLE 링크가 끊기지 않게 호출을 겹치지 않게 보내야 하고, 한 호출이
// 멈출 수 있다. 모든 호출을 한 줄로 세우고 시간 제한을 둔다.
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

function statusObject(text: string) {
  return new TextContainerProperty({
    xPosition: 0,
    yPosition: 0,
    width: LENS_W,
    height: STATUS_H,
    borderWidth: 0,
    paddingLength: PAD,
    containerID: STATUS_ID,
    containerName: STATUS_NAME,
    content: text,
    textColor: 2,
    isEventCapture: 0,
  })
}

function bodyObject(text: string) {
  const g = bodyGeometry()
  return new TextContainerProperty({
    xPosition: 0,
    yPosition: g.y,
    width: LENS_W,
    height: g.height,
    borderWidth: 0,
    paddingLength: PAD,
    containerID: MAIN_ID,
    containerName: MAIN_NAME,
    content: text,
    isEventCapture: 1,
  })
}

function listObject(items: string[]) {
  const g = bodyGeometry()
  return new ListContainerProperty({
    xPosition: 0,
    yPosition: g.y,
    width: LENS_W,
    height: g.height,
    borderWidth: 0,
    paddingLength: PAD,
    containerID: MAIN_ID,
    containerName: MAIN_NAME,
    itemContainer: new ListItemContainerProperty({
      itemCount: items.length,
      itemWidth: g.maxWidth,
      // 고른 항목에 OS 가 테두리를 그린다: 안경에서는 이것이 ▶ 자리다.
      isItemSelectBorderEn: 1,
      itemName: items,
    }),
    isEventCapture: 1,
  })
}

export interface PageLayout {
  containerTotalNum: number
  textObject: TextContainerProperty[]
  listObject?: ListContainerProperty[]
}

export function listPage(status: string, items: string[]): PageLayout {
  const safe = items.length ? items : ['불러오는 중…']
  return { containerTotalNum: 2, textObject: [statusObject(status)], listObject: [listObject(safe)] }
}

export function articlePage(status: string, body: string): PageLayout {
  return { containerTotalNum: 2, textObject: [statusObject(status), bodyObject(body)] }
}

/**
 * 목록을 OS 목록 컴포넌트로 그리지 못했을 때의 대비책: 같은 5줄을 TextContainer
 * 로 그린다(번호와 ▶ 를 글자로 넣는다). 목록이 뜨지 않는 안경/펌웨어라도
 * 헤드라인은 보이고, 고른 줄이 바뀔 때마다 다시 그려 ▶ 를 옮긴다.
 */
export function listTextPage(status: string, items: string[]): PageLayout {
  const safe = items.length ? items : ['불러오는 중…']
  return { containerTotalNum: 2, textObject: [statusObject(status), bodyObject(safe.join('\n'))] }
}

/** 안경 입력 → 우리가 아는 여섯 가지. 목록 이벤트는 선택 항목까지 읽는다. */
export function classifyInput(
  eventType: OsEventTypeList | undefined,
  present: boolean,
  index?: number,
): InputSignal | null {
  if (!present) return null
  const at = typeof index === 'number' && Number.isFinite(index) && index >= 0 ? Math.floor(index) : undefined
  if (eventType === OsEventTypeList.SCROLL_TOP_EVENT) return { kind: 'scrollUp', index: at }
  if (eventType === OsEventTypeList.SCROLL_BOTTOM_EVENT) return { kind: 'scrollDown', index: at }
  // 하드웨어에서는 평범한 톡이 eventType 없이(CLICK_EVENT=0) 올 수 있다.
  if (eventType === undefined || eventType === OsEventTypeList.CLICK_EVENT) return { kind: 'tap', index: at }
  if (eventType === OsEventTypeList.DOUBLE_CLICK_EVENT) return { kind: 'doubleTap', index: at }
  if (eventType === OsEventTypeList.FOREGROUND_EXIT_EVENT) return { kind: 'foregroundExit' }
  if (eventType === OsEventTypeList.FOREGROUND_ENTER_EVENT) return { kind: 'foregroundEnter' }
  return null
}

/** 한 번 쓸기에 한 칸. 펌웨어가 같은 이벤트를 몰아 보내므로 문을 하나 둔다. */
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
  private inputCbs: ((signal: InputSignal) => void)[] = []
  private created = false
  private allowScroll = createScrollGate()
  /** 목록 컴포넌트가 이 안경에서 거절되면 텍스트 목록으로 돌아간다. */
  private listBroken = false

  get marksSelectionInList(): boolean {
    return this.listBroken
  }

  constructor(private bridge: EvenAppBridge) {
    bridge.onEvenHubEvent((event) => {
      const list = event.listEvent
      const signal =
        classifyInput(list?.eventType, !!list, list?.currentSelectItemIndex) ??
        classifyInput(event.textEvent?.eventType, !!event.textEvent) ??
        classifyInput(event.sysEvent?.eventType, !!event.sysEvent)
      if (!signal) return
      const scrolls = signal.kind === 'scrollUp' || signal.kind === 'scrollDown'
      if (scrolls && !this.allowScroll()) return
      for (const cb of this.inputCbs) cb(signal)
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

  async showList(status: string, items: string[]): Promise<boolean> {
    if (this.listBroken) return this.paint('list-text', listTextPage(status, items))
    const ok = await this.paint('list', listPage(status, items))
    if (ok) return true
    // 목록 컴포넌트를 못 쓰는 펌웨어: 같은 줄을 텍스트로 그리고 계속 간다.
    console.warn('[glasses] list container refused — falling back to a text list')
    this.listBroken = true
    return this.paint('list-text', listTextPage(status, items))
  }

  showArticle(status: string, body: string) {
    return this.paint('article', articlePage(status, body))
  }

  private async paint(kind: string, layout: PageLayout): Promise<boolean> {
    if (this.created) {
      try {
        const ok = await this.serial('rebuild', () =>
          this.bridge.rebuildPageContainer(new RebuildPageContainer(layout as Partial<RebuildPageContainer>)),
        )
        return ok !== false
      } catch (err) {
        console.warn(`[glasses] rebuild(${kind}) failed`, err)
        return false
      }
    }
    try {
      const res = await this.serial('create', () =>
        this.bridge.createStartUpPageContainer(
          new CreateStartUpPageContainer(layout as unknown as Partial<CreateStartUpPageContainer>),
        ),
      )
      this.created = res === StartUpPageCreateResult.success
      return this.created
    } catch (err) {
      console.warn(`[glasses] create(${kind}) failed`, err)
      return false
    }
  }

  async setStatus(text: string) {
    try {
      await this.serial('status', () =>
        this.bridge.textContainerUpgrade(
          new TextContainerUpgrade({ containerID: STATUS_ID, containerName: STATUS_NAME, content: text }),
        ),
      )
    } catch (err) {
      console.warn('[glasses] status update failed', err)
    }
  }

  onInput(cb: (signal: InputSignal) => void) {
    this.inputCbs.push(cb)
  }

  async exit() {
    await this.serial('exit', () => this.bridge.shutDownPageContainer(1))
  }
}

/** 브라우저 미리보기: #lens-preview 에 그리고, 클릭·휠을 안경 입력으로 바꾼다. */
class PreviewGlasses implements Glasses {
  readonly isReal = false
  readonly marksSelectionInList = true
  private inputCbs: ((signal: InputSignal) => void)[] = []
  private status = ''
  private kind: 'list' | 'article' = 'article'
  private items: string[] = []
  private body = ''
  private selected = 0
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

  async showList(status: string, items: string[]) {
    this.kind = 'list'
    this.items = items.slice()
    this.status = status
    this.bind()
    this.draw()
    return true
  }

  async showArticle(status: string, body: string) {
    this.kind = 'article'
    this.body = body
    this.status = status
    this.draw()
    return true
  }

  async setStatus(text: string) {
    this.status = text
    const node = document.querySelector('#lens-preview .lens-status')
    if (node) node.textContent = text
  }

  /** 미리보기에서 고른 줄(하드웨어에서는 OS 가 그린다). */
  setSelected(index: number) {
    this.selected = Math.max(0, index)
    if (this.kind === 'list') this.draw()
  }

  private bind() {
    const lens = document.getElementById('lens-preview')
    if (!lens || lens.dataset.bound === '1') return
    lens.dataset.bound = '1'
    lens.addEventListener('click', (e) => {
      const row = (e.target as HTMLElement).closest('[data-index]') as HTMLElement | null
      const index = row ? Number(row.dataset.index) : this.selected
      if (this.kind === 'list') {
        this.selected = Number.isFinite(index) ? index : 0
        this.draw()
      }
      this.emit({ kind: 'tap', index: this.kind === 'list' ? this.selected : undefined })
    })
    lens.addEventListener('dblclick', () => this.emit({ kind: 'doubleTap' }))
    lens.addEventListener(
      'wheel',
      (e) => {
        if (!e.deltaY || !this.allowScroll()) return
        const kind = e.deltaY > 0 ? 'scrollDown' : 'scrollUp'
        if (this.kind === 'list') {
          const next = Math.max(0, Math.min(this.items.length - 1, this.selected + (kind === 'scrollDown' ? 1 : -1)))
          this.selected = next
          this.draw()
          this.emit({ kind, index: next })
          return
        }
        this.emit({ kind })
      },
      { passive: true },
    )
  }

  private emit(signal: InputSignal) {
    for (const cb of this.inputCbs) cb(signal)
  }

  private draw() {
    const s = document.querySelector('#lens-preview .lens-status')
    const b = document.querySelector('#lens-preview .lens-body')
    if (s) s.textContent = this.status
    if (!b) return
    if (this.kind === 'list') {
      b.textContent = ''
      this.items.forEach((label, i) => {
        const row = document.createElement('div')
        row.dataset.index = String(i)
        row.className = i === this.selected ? 'lens-row on' : 'lens-row'
        // 안경에서는 OS 가 선택 테두리를 그린다. 미리보기에서는 ▶ 와 테두리로.
        // (글자 목록 대비책에서는 이미 ▶ 가 붙어 오므로 두 번 붙이지 않는다.)
        const marked = label.startsWith('▶')
        const prefix = marked ? '' : i === this.selected ? '▶ ' : '  '
        row.textContent = `${prefix}${label}`
        b.appendChild(row)
      })
      return
    }
    b.textContent = this.body
  }

  onInput(cb: (signal: InputSignal) => void) {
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
