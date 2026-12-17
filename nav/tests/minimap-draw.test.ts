import { describe, expect, it } from 'vitest'
import {
  DESIGN_H,
  DESIGN_W,
  HEAD_HALF,
  HEAD_LENGTH,
  SHAFT_WIDTH,
  arrowShape,
  drawSketch,
  encodeSketch,
  headTriangle,
  scaleFor,
  type ArrowPrimitive,
  type SketchCtx,
} from '../src/minimap-draw'
import { ARROW_KINDS, type ArrowKind, type SketchModel } from '../src/minimap'

/** 그리기 명령을 그대로 적어 두는 가짜 캔버스(픽셀 대신 명령을 본다). */
class Recorder implements SketchCtx {
  calls: { op: string; args: unknown[]; fill?: unknown; stroke?: unknown; lineWidth?: number }[] = []
  lineWidth = 1
  strokeStyle: unknown = '#000'
  fillStyle: unknown = '#000'
  lineCap = 'butt'
  lineJoin = 'miter'

  private log(op: string, args: unknown[] = []) {
    this.calls.push({ op, args, fill: this.fillStyle, stroke: this.strokeStyle, lineWidth: this.lineWidth })
  }
  save() {
    this.log('save')
  }
  restore() {
    this.log('restore')
  }
  beginPath() {
    this.log('beginPath')
  }
  closePath() {
    this.log('closePath')
  }
  moveTo(x: number, y: number) {
    this.log('moveTo', [x, y])
  }
  lineTo(x: number, y: number) {
    this.log('lineTo', [x, y])
  }
  arc(x: number, y: number, r: number, start: number, end: number, ccw?: boolean) {
    this.log('arc', [x, y, r, start, end, ccw])
  }
  rect(x: number, y: number, w: number, h: number) {
    this.log('rect', [x, y, w, h])
  }
  clip() {
    this.log('clip')
  }
  stroke() {
    this.log('stroke')
  }
  fill() {
    this.log('fill')
  }
  fillRect(x: number, y: number, w: number, h: number) {
    this.log('fillRect', [x, y, w, h])
  }
  op(name: string) {
    return this.calls.filter((c) => c.op === name)
  }
}

const W = 200
const H = 144

function model(arrow: ArrowKind): SketchModel {
  return { arrow }
}

/** 설계 좌표(가운데 0,0)에서 이 모양이 차지하는 최대 범위 — 칸 밖으로 나가지 않는지 본다. */
function designBounds(prims: ArrowPrimitive[]): { xMin: number; xMax: number; yMin: number; yMax: number } {
  let xMin = Infinity
  let xMax = -Infinity
  let yMin = Infinity
  let yMax = -Infinity
  const add = (x: number, y: number, pad = 0) => {
    xMin = Math.min(xMin, x - pad)
    xMax = Math.max(xMax, x + pad)
    yMin = Math.min(yMin, y - pad)
    yMax = Math.max(yMax, y + pad)
  }
  for (const p of prims) {
    if (p.type === 'stroke') {
      // round cap/join 이라 굵이의 절반만큼 더 나간다.
      for (const pt of p.points) add(pt.x, pt.y, p.width / 2)
    } else if (p.type === 'head') {
      for (const pt of headTriangle(p)) add(pt.x, pt.y)
    } else if (p.type === 'arc' || p.type === 'ring') {
      // 호는 원보다 작지만 넉넉히 원 전체로 잡아도 칸 안이어야 한다.
      add(p.center.x, p.center.y, p.radius + p.width / 2)
    } else if (p.type === 'dot') {
      add(p.center.x, p.center.y, p.radius)
    }
  }
  return { xMin, xMax, yMin, yMax }
}

function headOf(kind: ArrowKind) {
  const h = arrowShape(kind).primitives.find((p) => p.type === 'head')
  if (!h || h.type !== 'head') throw new Error(`${kind} has no arrow head`)
  return h
}

describe('arrowShape — 화살표 종류별 모양', () => {
  it('모든 종류가 칸(200×144) 안에 들어온다', () => {
    for (const kind of ARROW_KINDS) {
      const shape = arrowShape(kind)
      expect(shape.primitives.length).toBeGreaterThan(0)
      const b = designBounds(shape.primitives)
      expect(b.xMin, kind).toBeGreaterThanOrEqual(-DESIGN_W / 2)
      expect(b.xMax, kind).toBeLessThanOrEqual(DESIGN_W / 2)
      expect(b.yMin, kind).toBeGreaterThanOrEqual(-DESIGN_H / 2)
      expect(b.yMax, kind).toBeLessThanOrEqual(DESIGN_H / 2)
    }
  })

  it('회전 화살표는 흰색·굵은 화살대·큰 화살촉을 쓴다', () => {
    for (const kind of ['straight', 'left', 'right', 'slightLeft', 'slightRight', 'sharpLeft', 'sharpRight', 'uturn'] as ArrowKind[]) {
      const shape = arrowShape(kind)
      expect(shape.color, kind).toBe('#ffffff')
      const stem = shape.primitives.find((p) => p.type === 'stroke')
      expect(stem?.type === 'stroke' && stem.width, kind).toBe(SHAFT_WIDTH)
      const head = headOf(kind)
      expect(head.length).toBe(HEAD_LENGTH)
      expect(head.half).toBe(HEAD_HALF)
    }
  })

  it('직진은 꼭대기가 위(가운데 위)를 향하고 좌우 대칭이다', () => {
    const h = headOf('straight')
    expect(h.tip.x).toBeCloseTo(0, 6)
    expect(h.tip.y).toBeLessThan(0)
    expect(h.dir.y).toBeLessThan(0)
    const [tip, a, b] = headTriangle(h)
    expect(tip).toEqual({ x: 0, y: -58 })
    expect(a.x).toBeCloseTo(-b.x, 6)
    expect(a.y).toBeCloseTo(b.y, 6)
  })

  it('좌회전은 왼쪽, 우회전은 오른쪽으로 꺾는다(거울상)', () => {
    const left = headOf('left')
    const right = headOf('right')
    expect(left.tip.x).toBeLessThan(0)
    expect(left.dir.x).toBeLessThan(0)
    expect(right.tip.x).toBeGreaterThan(0)
    expect(right.dir.x).toBeGreaterThan(0)
    expect(left.tip.x).toBeCloseTo(-right.tip.x, 6)
    expect(left.tip.y).toBeCloseTo(right.tip.y, 6)
  })

  it('살짝 꺾기는 위쪽으로 45°, 급회전은 135° 접어 내려간다', () => {
    const sl = headOf('slightLeft')
    expect(sl.tip.x).toBeLessThan(0)
    expect(sl.dir.x).toBeLessThan(0)
    expect(sl.dir.y).toBeLessThan(0)
    expect(Math.abs(sl.dir.x)).toBeCloseTo(Math.abs(sl.dir.y), 6)

    const sr = headOf('slightRight')
    expect(sr.tip.x).toBeGreaterThan(0)
    expect(sr.dir.y).toBeLessThan(0)

    const hl = headOf('sharpLeft')
    expect(hl.tip.x).toBeLessThan(0)
    expect(hl.dir.x).toBeLessThan(0)
    expect(hl.dir.y).toBeGreaterThan(0)

    const hr = headOf('sharpRight')
    expect(hr.tip.x).toBeGreaterThan(0)
    expect(hr.dir.y).toBeGreaterThan(0)
  })

  it('유턴은 위쪽 반원을 돌아 화살촉이 아래를 향한다', () => {
    const shape = arrowShape('uturn')
    const arc = shape.primitives.find((p) => p.type === 'arc')
    expect(arc?.type === 'arc' && arc.ccw).toBe(true)
    expect(arc?.type === 'arc' && Math.abs(arc.end - arc.start)).toBeCloseTo(Math.PI, 6)
    const h = headOf('uturn')
    expect(h.dir.y).toBeGreaterThan(0)
    expect(h.tip.y).toBeGreaterThan(0)
    expect(h.tip.x).toBeLessThan(0)
  })

  it('도착은 과녁(원 테두리 + 가운데 점), 대기는 흐린 회색 점', () => {
    const arrive = arrowShape('arrive')
    expect(arrive.color).toBe('#ffffff')
    expect(arrive.primitives.some((p) => p.type === 'ring')).toBe(true)
    expect(arrive.primitives.some((p) => p.type === 'dot')).toBe(true)

    const idle = arrowShape('idle')
    expect(idle.color).not.toBe('#ffffff')
    expect(idle.primitives.some((p) => p.type === 'dot')).toBe(true)
  })

  it('회전 종류마다 모양이 다르다', () => {
    const seen = new Set<string>()
    for (const kind of ARROW_KINDS) seen.add(JSON.stringify(arrowShape(kind)))
    expect(seen.size).toBe(ARROW_KINDS.length)
  })
})

describe('drawSketch', () => {
  it('검은 배경을 깔고 그림 밖은 자른다', () => {
    const ctx = new Recorder()
    drawSketch(ctx, model('right'), W, H)
    const bg = ctx.op('fillRect')[0]
    expect(bg.args).toEqual([0, 0, W, H])
    expect(bg.fill).toBe('#000000')
    expect(ctx.op('rect')[0].args).toEqual([0, 0, W, H])
    expect(ctx.op('clip')).toHaveLength(1)
    expect(ctx.op('save').length).toBe(ctx.op('restore').length)
  })

  it('큰 화살표를 가운데에 흰색으로 채운다', () => {
    const ctx = new Recorder()
    drawSketch(ctx, model('straight'), W, H)
    // 화살대(흰 굵은 선) + 화살촉(흰 채우기).
    const stems = ctx.op('stroke').filter((c) => c.stroke === '#ffffff')
    expect(stems.length).toBeGreaterThanOrEqual(1)
    expect(stems[0].lineWidth).toBe(SHAFT_WIDTH)
    const fills = ctx.op('fill').filter((c) => c.fill === '#ffffff')
    expect(fills).toHaveLength(1)
    // 화살촉 꼭대기는 가운데 위(y = 72 - 58), x 는 가운데(100).
    const headMove = ctx.op('moveTo').find((c) => c.args[1] === 72 - 58)
    expect(headMove?.args[0]).toBe(100)
  })

  it('좌회전·우회전은 화살촉 꼭대기가 가운데의 왼쪽·오른쪽에 있다', () => {
    const left = new Recorder()
    drawSketch(left, model('left'), W, H)
    const leftTip = left.op('moveTo').find((c) => c.args[1] === 72 - 16)
    expect(leftTip?.args[0]).toBe(100 - 54)

    const right = new Recorder()
    drawSketch(right, model('right'), W, H)
    const rightTip = right.op('moveTo').find((c) => c.args[1] === 72 - 16)
    expect(rightTip?.args[0]).toBe(100 + 54)
  })

  it('도착은 원(arc)을 긋고, 대기는 회색으로 그린다', () => {
    const arrive = new Recorder()
    drawSketch(arrive, model('arrive'), W, H)
    expect(arrive.op('arc').length).toBeGreaterThanOrEqual(2)
    expect(arrive.op('fill').some((c) => c.fill === '#ffffff')).toBe(true)

    const idle = new Recorder()
    drawSketch(idle, model('idle'), W, H)
    expect(idle.op('stroke').some((c) => c.stroke !== '#ffffff')).toBe(true)
    expect(idle.op('fill').some((c) => c.fill === '#ffffff')).toBe(false)
  })

  it('폰 미리보기(400×288)는 같은 그림을 두 배로 그린다', () => {
    const preview = new Recorder()
    drawSketch(preview, model('straight'), W * 2, H * 2)
    const stem = preview.op('stroke').find((c) => c.stroke === '#ffffff')
    expect(stem?.lineWidth).toBe(SHAFT_WIDTH * 2)
    // 가운데 (200,144), 화살촉 꼭대기 y = 144 - 58*2.
    const headMove = preview.op('moveTo').find((c) => c.args[1] === 144 - 58 * 2)
    expect(headMove?.args[0]).toBe(200)
    expect(scaleFor(400, 288)).toBe(2)
    expect(scaleFor(200, 144)).toBe(1)
  })
})

describe('encodeSketch', () => {
  it('캔버스가 없는 곳(노드)에서는 null', async () => {
    expect(await encodeSketch(model('right'), W, H)).toBeNull()
  })
})
