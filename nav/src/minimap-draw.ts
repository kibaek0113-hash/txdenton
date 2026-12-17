// 그림 칸(200×144)에 큰 방향 화살표를 그리는 곳 — 캔버스 2D 명령만 쓴다.
//
// 안경에는 이 그림을 PNG 로 만들어 `updateImageRawData` 로 보내고(호스트가 4bit
// 회색으로 바꾼다), 폰 미리보기에는 같은 그림을 같은 함수로 두 배 크게 그린다.
// 그래서 그리기는 "칸 크기(w,h)" 만 받고, 좌표는 200×144 설계 좌표(가운데가
// 원점)를 칸 크기에 맞춰 균등하게 늘린다. 200×144 에서는 1px = 1px.

import type { ArrowKind, SketchModel } from './minimap'

/** 이 그리기에 필요한 캔버스 명령만. 테스트는 기록하는 가짜를 넣는다. */
export interface SketchCtx {
  save(): void
  restore(): void
  beginPath(): void
  closePath(): void
  moveTo(x: number, y: number): void
  lineTo(x: number, y: number): void
  /** 다섯째 인자까지 쓰는 브라우저 캔버스와 같다(여섯째: 반시계 방향). */
  arc(x: number, y: number, radius: number, start: number, end: number, ccw?: boolean): void
  rect(x: number, y: number, width: number, height: number): void
  clip(): void
  stroke(): void
  fill(): void
  fillRect(x: number, y: number, width: number, height: number): void
  lineWidth: number
  strokeStyle: unknown
  fillStyle: unknown
  lineCap: string
  lineJoin: string
}

const WHITE = '#ffffff'
const BLACK = '#000000'
/** 대기 표시용 흐린 회색(4bit 회색에서도 보인다). */
const MUTED = '#7f7f7f'

/** 설계 좌표계 — 안경 그림 칸 크기. 가운데가 (0, 0) 이다. */
export const DESIGN_W = 200
export const DESIGN_H = 144

/** 화살대 굵이, 화살촉 길이·반폭(설계 px). */
export const SHAFT_WIDTH = 24
export const HEAD_LENGTH = 44
export const HEAD_HALF = 30

export interface Vec {
  x: number
  y: number
}

export type ArrowPrimitive =
  | { type: 'stroke'; points: Vec[]; width: number }
  | { type: 'head'; tip: Vec; dir: Vec; length: number; half: number }
  | { type: 'arc'; center: Vec; radius: number; start: number; end: number; ccw: boolean; width: number }
  | { type: 'ring'; center: Vec; radius: number; width: number }
  | { type: 'dot'; center: Vec; radius: number }

export interface ArrowShape {
  color: string
  primitives: ArrowPrimitive[]
}

function stroke(points: Vec[], width = SHAFT_WIDTH): ArrowPrimitive {
  return { type: 'stroke', points, width }
}

function head(tip: Vec, dir: Vec, length = HEAD_LENGTH, half = HEAD_HALF): ArrowPrimitive {
  return { type: 'head', tip, dir, length, half }
}

/** 화살촉 삼각형의 세 꼭짓점 — [꼭대기, 밑변 양끝]. */
export function headTriangle(h: {
  tip: Vec
  dir: Vec
  length: number
  half: number
}): [Vec, Vec, Vec] {
  const len = Math.hypot(h.dir.x, h.dir.y) || 1
  const dx = h.dir.x / len
  const dy = h.dir.y / len
  const bx = h.tip.x - dx * h.length
  const by = h.tip.y - dy * h.length
  // 진행 방향의 수직(왼쪽).
  const px = -dy
  const py = dx
  return [
    { x: h.tip.x, y: h.tip.y },
    { x: bx + px * h.half, y: by + py * h.half },
    { x: bx - px * h.half, y: by - py * h.half },
  ]
}

const D = Math.SQRT1_2

/**
 * 화살표 종류별 모양 — 가운데 (0,0) 기준 설계 좌표(200×144, y 아래쪽 +).
 * 위쪽(-y)이 앞이고, 좌회전은 왼쪽(-x), 우회전은 오른쪽(+x)이다.
 */
export function arrowShape(kind: ArrowKind): ArrowShape {
  const white = (primitives: ArrowPrimitive[]): ArrowShape => ({ color: WHITE, primitives })
  switch (kind) {
    case 'straight': {
      // 아래 가운데에서 곧장 위로 — 굵은 세로 화살표.
      const tip = { x: 0, y: -58 }
      const baseY = tip.y + HEAD_LENGTH // -14
      return white([stroke([{ x: 0, y: 46 }, { x: 0, y: baseY + 4 }]), head(tip, { x: 0, y: -1 })])
    }
    case 'left':
    case 'right': {
      // 아래에서 올라와 90° 꺾는 화살표. stem 은 꺾는 반대쪽에 선다.
      const side = kind === 'left' ? -1 : 1
      const tipX = side * 54
      const baseX = tipX - side * HEAD_LENGTH
      const stemX = -side * 42
      const bendY = -16
      return white([
        stroke([
          { x: stemX, y: 40 },
          { x: stemX, y: bendY },
          { x: baseX + side * 4, y: bendY },
        ]),
        head({ x: tipX, y: bendY }, { x: side, y: 0 }),
      ])
    }
    case 'slightLeft':
    case 'slightRight': {
      // 올라가다 45° 비스듬히 꺾는 화살표.
      const side = kind === 'slightLeft' ? -1 : 1
      const dir = { x: side * D, y: -D }
      const stemX = -side * 22
      const bend = { x: stemX, y: 4 }
      const base = { x: bend.x + dir.x * 30, y: bend.y + dir.y * 30 }
      const tip = { x: base.x + dir.x * HEAD_LENGTH, y: base.y + dir.y * HEAD_LENGTH }
      return white([
        stroke([
          { x: stemX, y: 48 },
          bend,
          { x: base.x + dir.x * 4, y: base.y + dir.y * 4 },
        ]),
        head(tip, dir),
      ])
    }
    case 'sharpLeft':
    case 'sharpRight': {
      // 꼭대기까지 올라갔다가 135° 접어 내려가는 화살표.
      const side = kind === 'sharpLeft' ? -1 : 1
      const dir = { x: side * D, y: D }
      const stemX = -side * 22
      const bend = { x: stemX, y: -34 }
      const base = { x: bend.x + dir.x * 34, y: bend.y + dir.y * 34 }
      const tip = { x: base.x + dir.x * HEAD_LENGTH, y: base.y + dir.y * HEAD_LENGTH }
      return white([
        stroke([
          { x: stemX, y: 40 },
          bend,
          { x: base.x + dir.x * 4, y: base.y + dir.y * 4 },
        ]),
        head(tip, dir),
      ])
    }
    case 'uturn': {
      // 오른쪽 아래에서 올라가 위쪽 반원을 돌아 왼쪽 아래로 내려가는 U 자.
      return white([
        stroke([{ x: 35, y: 46 }, { x: 35, y: -20 }]),
        { type: 'arc', center: { x: 9, y: -20 }, radius: 26, start: 0, end: -Math.PI, ccw: true, width: SHAFT_WIDTH },
        stroke([{ x: -17, y: -20 }, { x: -17, y: 16 }]),
        head({ x: -17, y: 56 }, { x: 0, y: 1 }),
      ])
    }
    case 'roundabout': {
      // 빙 도는 원호와 오른쪽으로 나가는 화살촉.
      return white([
        { type: 'arc', center: { x: 0, y: 4 }, radius: 28, start: 0, end: Math.PI * 1.5, ccw: false, width: 20 },
        head({ x: 30, y: -24 }, { x: 1, y: 0 }, 30, 22),
      ])
    }
    case 'arrive': {
      // 도착 — 굵은 원 테두리와 가운데 점, 네 방향 짧은 선(과녁).
      return white([
        { type: 'ring', center: { x: 0, y: 0 }, radius: 40, width: 12 },
        { type: 'dot', center: { x: 0, y: 0 }, radius: 15 },
        stroke([{ x: 0, y: -56 }, { x: 0, y: -42 }], 8),
        stroke([{ x: 0, y: 42 }, { x: 0, y: 56 }], 8),
        stroke([{ x: -56, y: 0 }, { x: -42, y: 0 }], 8),
        stroke([{ x: 42, y: 0 }, { x: 56, y: 0 }], 8),
      ])
    }
    case 'idle':
    default: {
      // 아직 경로가 없을 때 — 조용한 회색 점과 고리.
      return {
        color: MUTED,
        primitives: [
          { type: 'ring', center: { x: 0, y: 0 }, radius: 22, width: 6 },
          { type: 'dot', center: { x: 0, y: 0 }, radius: 7 },
        ],
      }
    }
  }
}

/** 설계 좌표(200×144)를 실제 칸 크기로 옮기는 배율 — 가로세로 균등. */
export function scaleFor(w: number, h: number): number {
  return Math.min(w / DESIGN_W, h / DESIGN_H)
}

/** 모양 하나를 캔버스에 그린다(가운데 정렬, 비율 유지). */
export function drawArrowShape(ctx: SketchCtx, shape: ArrowShape, w: number, h: number): void {
  const s = scaleFor(w, h)
  const cx = w / 2
  const cy = h / 2
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'

  for (const prim of shape.primitives) {
    ctx.fillStyle = shape.color
    ctx.strokeStyle = shape.color
    switch (prim.type) {
      case 'stroke': {
        ctx.lineWidth = Math.max(1, prim.width * s)
        ctx.beginPath()
        prim.points.forEach((p, i) => {
          const x = cx + p.x * s
          const y = cy + p.y * s
          if (i === 0) ctx.moveTo(x, y)
          else ctx.lineTo(x, y)
        })
        ctx.stroke()
        break
      }
      case 'head': {
        const [a, b, c] = headTriangle(prim)
        ctx.beginPath()
        ctx.moveTo(cx + a.x * s, cy + a.y * s)
        ctx.lineTo(cx + b.x * s, cy + b.y * s)
        ctx.lineTo(cx + c.x * s, cy + c.y * s)
        ctx.closePath()
        ctx.fill()
        break
      }
      case 'arc': {
        ctx.lineWidth = Math.max(1, prim.width * s)
        ctx.beginPath()
        ctx.arc(cx + prim.center.x * s, cy + prim.center.y * s, prim.radius * s, prim.start, prim.end, prim.ccw)
        ctx.stroke()
        break
      }
      case 'ring': {
        ctx.lineWidth = Math.max(1, prim.width * s)
        ctx.beginPath()
        ctx.arc(cx + prim.center.x * s, cy + prim.center.y * s, prim.radius * s, 0, Math.PI * 2)
        ctx.stroke()
        break
      }
      case 'dot': {
        ctx.beginPath()
        ctx.arc(cx + prim.center.x * s, cy + prim.center.y * s, prim.radius * s, 0, Math.PI * 2)
        ctx.fill()
        break
      }
    }
  }
}

/** 그림 한 장. 배경은 검정(안경의 꺼진 픽셀). */
export function drawSketch(ctx: SketchCtx, model: SketchModel, w: number, h: number): void {
  ctx.fillStyle = BLACK
  ctx.fillRect(0, 0, w, h)
  ctx.save()
  try {
    ctx.beginPath()
    ctx.rect(0, 0, w, h)
    ctx.clip()
    drawArrowShape(ctx, arrowShape(model.arrow), w, h)
  } finally {
    ctx.restore()
  }
}

/**
 * 안경으로 보낼 PNG 바이트. 호스트(Even 앱)가 풀어 4bit 회색으로 바꾼다.
 * 캔버스가 없는 곳(테스트·구형 WebView)에서는 null.
 */
export async function encodeSketch(model: SketchModel, w: number, h: number): Promise<Uint8Array | null> {
  if (typeof document === 'undefined') return null
  let canvas: HTMLCanvasElement
  let ctx: CanvasRenderingContext2D | null
  try {
    canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    ctx = canvas.getContext('2d')
  } catch {
    return null
  }
  if (!ctx || typeof canvas.toBlob !== 'function') return null
  drawSketch(ctx as unknown as SketchCtx, model, w, h)
  const blob = await new Promise<Blob | null>((resolve) => {
    try {
      canvas.toBlob((b) => resolve(b), 'image/png')
    } catch {
      resolve(null)
    }
  })
  if (!blob) return null
  try {
    return new Uint8Array(await blob.arrayBuffer())
  } catch {
    return null
  }
}
