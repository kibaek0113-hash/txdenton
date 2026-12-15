// 그림 칸에 실제로 선을 긋는 곳 — 캔버스 2D 명령만 쓴다.
//
// 안경에는 이 그림을 PNG 로 만들어 `updateImageRawData` 로 보내고(호스트가 4bit
// 회색으로 바꾼다), 폰 미리보기에는 같은 그림을 같은 함수로 두 배 크게 그린다.
// 그래서 그리기는 "칸 크기(w,h)" 만 받고 좌표는 0..1 정규화된 것을 쓴다.

import type { SketchModel, SketchPoint } from './minimap'

/** 이 그리기에 필요한 캔버스 명령만. 테스트는 기록하는 가짜를 넣는다. */
export interface SketchCtx {
  save(): void
  restore(): void
  beginPath(): void
  closePath(): void
  moveTo(x: number, y: number): void
  lineTo(x: number, y: number): void
  arc(x: number, y: number, radius: number, start: number, end: number): void
  rect(x: number, y: number, width: number, height: number): void
  clip(): void
  stroke(): void
  fill(): void
  fillRect(x: number, y: number, width: number, height: number): void
  fillText(text: string, x: number, y: number): void
  translate(x: number, y: number): void
  rotate(angle: number): void
  lineWidth: number
  strokeStyle: unknown
  fillStyle: unknown
  lineCap: string
  lineJoin: string
  font: string
  textAlign: string
  textBaseline: string
}

const WHITE = '#ffffff'
const BLACK = '#000000'

function toPx(point: SketchPoint, w: number, h: number): [number, number] {
  return [point.x * w, point.y * h]
}

/** 경로 — 굵은 흰 선. */
function drawPath(ctx: SketchCtx, model: SketchModel, w: number, h: number, unit: number): void {
  if (model.path.length < 2) return
  ctx.strokeStyle = WHITE
  ctx.lineWidth = Math.max(3, Math.round(unit * 0.075))
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.beginPath()
  model.path.forEach((point, i) => {
    const [x, y] = toPx(point, w, h)
    if (i === 0) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
  })
  ctx.stroke()
}

/** 화살표 하나(꼬리 → 머리)를 채운 다각형으로. `grow` 는 검은 테두리용. */
function drawArrow(
  ctx: SketchCtx,
  x: number,
  y: number,
  angleDeg: number,
  length: number,
  grow = 1,
): void {
  const len = length * grow
  const shaft = len * 0.17 * (grow > 1 ? 1.1 : 1)
  const headWidth = len * 0.62
  const headLength = len * 0.42
  const half = len * 0.5
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate((angleDeg * Math.PI) / 180)
  ctx.beginPath()
  ctx.moveTo(-shaft / 2, half)
  ctx.lineTo(-shaft / 2, -half + headLength)
  ctx.lineTo(-headWidth / 2, -half + headLength)
  ctx.lineTo(0, -half)
  ctx.lineTo(headWidth / 2, -half + headLength)
  ctx.lineTo(shaft / 2, -half + headLength)
  ctx.lineTo(shaft / 2, half)
  ctx.closePath()
  ctx.fillStyle = grow > 1 ? BLACK : WHITE
  ctx.fill()
  ctx.restore()
}

/** 다음 회전 지점의 큰 화살표 — 지나간 뒤 어느 쪽으로 가는지. */
function drawTurn(ctx: SketchCtx, model: SketchModel, w: number, h: number, unit: number): void {
  if (!model.turn) return
  const [x, y] = toPx(model.turn.at, w, h)
  const len = unit * 0.30
  // 검은 테두리를 먼저 깔아 경로 위에서도 화살표가 도드라지게.
  drawArrow(ctx, x, y, model.turn.angle, len, 1.45)
  drawArrow(ctx, x, y, model.turn.angle, len)
}

/** 내 자리 — 아래 가운데의 삼각형(언제나 위를 봄). */
function drawMe(ctx: SketchCtx, point: SketchPoint, w: number, h: number, unit: number): void {
  const [x, y] = toPx(point, w, h)
  const s = unit * 0.17
  for (const [size, color] of [
    [s * 1.5, BLACK],
    [s, WHITE],
  ] as const) {
    ctx.beginPath()
    ctx.moveTo(x, y - size * 0.6)
    ctx.lineTo(x - size * 0.44, y + size * 0.42)
    ctx.lineTo(x + size * 0.44, y + size * 0.42)
    ctx.closePath()
    ctx.fillStyle = color
    ctx.fill()
  }
}

/** 도착 지점 — 작은 네모(깃발 대신). */
function drawDestination(ctx: SketchCtx, point: SketchPoint, w: number, h: number, unit: number): void {
  const [x, y] = toPx(point, w, h)
  const s = unit * 0.13
  ctx.fillStyle = BLACK
  ctx.fillRect(x - s * 0.9, y - s * 0.9, s * 1.8, s * 1.8)
  ctx.fillStyle = WHITE
  ctx.fillRect(x - s / 2, y - s / 2, s, s)
}

/** 나침반 — 북쪽이 어느 쪽인지. 방위를 알 때만 그린다. */
function drawCompass(ctx: SketchCtx, model: SketchModel, w: number, h: number, unit: number): void {
  if (model.northAngle === null) return
  const big = model.kind === 'compass'
  const cx = w * (big ? 0.5 : 0.84)
  const cy = h * (big ? 0.46 : 0.26)
  const len = big ? unit * 0.32 : unit * 0.17
  const rad = (model.northAngle * Math.PI) / 180

  if (big) {
    ctx.strokeStyle = WHITE
    ctx.lineWidth = Math.max(1, Math.round(unit * 0.02))
    ctx.beginPath()
    ctx.arc(cx, cy, len * 1.3, 0, Math.PI * 2)
    ctx.stroke()
  }

  ctx.save()
  ctx.translate(cx, cy)
  ctx.rotate(rad)
  ctx.strokeStyle = BLACK
  ctx.lineWidth = Math.max(4, Math.round(unit * 0.09))
  ctx.lineCap = 'round'
  ctx.beginPath()
  ctx.moveTo(0, len * 0.45)
  ctx.lineTo(0, -len * 0.85)
  ctx.stroke()
  ctx.strokeStyle = WHITE
  ctx.lineWidth = Math.max(2, Math.round(unit * 0.045))
  ctx.beginPath()
  ctx.moveTo(0, len * 0.45)
  ctx.lineTo(0, -len * 0.85)
  ctx.stroke()
  ctx.restore()

  drawArrow(ctx, cx + len * Math.sin(rad), cy - len * Math.cos(rad), model.northAngle, len * 0.5, 1.4)

  const label = Math.round(unit * (big ? 0.15 : 0.13))
  ctx.font = `bold ${label}px sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = WHITE
  const out = len * 0.85 + label * 0.6
  const lx = Math.min(w - label, Math.max(label, cx + Math.sin(rad) * out))
  const ly = Math.min(h - label * 0.6, Math.max(label * 0.6, cy - Math.cos(rad) * out))
  ctx.fillText('N', lx, ly)
}

/** 그림 한 장. 배경은 검정(안경의 꺼진 픽셀). */
export function drawSketch(ctx: SketchCtx, model: SketchModel, w: number, h: number): void {
  const unit = Math.min(w, h)
  ctx.fillStyle = BLACK
  ctx.fillRect(0, 0, w, h)
  ctx.save()
  try {
    ctx.beginPath()
    ctx.rect(0, 0, w, h)
    ctx.clip()
    drawPath(ctx, model, w, h, unit)
    if (model.destination) drawDestination(ctx, model.destination, w, h, unit)
    drawTurn(ctx, model, w, h, unit)
    drawMe(ctx, model.me, w, h, unit)
    drawCompass(ctx, model, w, h, unit)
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
