import { describe, expect, it } from 'vitest'
import { drawSketch, encodeSketch, type SketchCtx } from '../src/minimap-draw'
import { ME_Y, type SketchModel } from '../src/minimap'

/** 그리기 명령을 그대로 적어 두는 가짜 캔버스(픽셀 대신 명령을 본다). */
class Recorder implements SketchCtx {
  calls: { op: string; args: unknown[]; fill?: unknown; stroke?: unknown; lineWidth?: number }[] = []
  lineWidth = 1
  strokeStyle: unknown = '#000'
  fillStyle: unknown = '#000'
  lineCap = 'butt'
  lineJoin = 'miter'
  font = '10px sans-serif'
  textAlign = 'start'
  textBaseline = 'alphabetic'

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
  arc(x: number, y: number, r: number) {
    this.log('arc', [x, y, r])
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
  fillText(text: string, x: number, y: number) {
    this.log('fillText', [text, x, y])
  }
  translate(x: number, y: number) {
    this.log('translate', [x, y])
  }
  rotate(a: number) {
    this.log('rotate', [a])
  }
  op(name: string) {
    return this.calls.filter((c) => c.op === name)
  }
}

const W = 200
const H = 144

function routeModel(over: Partial<SketchModel> = {}): SketchModel {
  return {
    kind: 'route',
    me: { x: 0.5, y: ME_Y },
    path: [
      { x: 0.5, y: 0.95 },
      { x: 0.5, y: 0.5 },
      { x: 0.5, y: 0.2 },
      { x: 0.8, y: 0.2 },
    ],
    turn: { at: { x: 0.5, y: 0.2 }, angle: 90, kind: 'right' },
    destination: null,
    northAngle: -20,
    radius: 150,
    heading: 20,
    northKnown: true,
    ...over,
  }
}

describe('drawSketch', () => {
  it('검은 배경을 깔고 그림 밖은 자른다', () => {
    const ctx = new Recorder()
    drawSketch(ctx, routeModel(), W, H)
    const bg = ctx.op('fillRect')[0]
    expect(bg.args).toEqual([0, 0, W, H])
    expect(bg.fill).toBe('#000000')
    expect(ctx.op('rect')[0].args).toEqual([0, 0, W, H])
    expect(ctx.op('clip')).toHaveLength(1)
    expect(ctx.op('save').length).toBeGreaterThanOrEqual(1)
    expect(ctx.op('save').length).toBe(ctx.op('restore').length)
  })

  it('길은 굵은 흰 선으로 잇는다', () => {
    const ctx = new Recorder()
    drawSketch(ctx, routeModel(), W, H)
    const strokes = ctx.op('stroke')
    expect(strokes.length).toBeGreaterThan(0)
    expect(strokes[0].stroke).toBe('#ffffff')
    expect(strokes[0].lineWidth).toBeGreaterThanOrEqual(3)
    expect(ctx.op('moveTo').length).toBeGreaterThanOrEqual(1)
    expect(ctx.op('lineTo').length).toBeGreaterThanOrEqual(3)
  })

  it('길이 없으면 길 선을 긋지 않는다', () => {
    const withPath = new Recorder()
    drawSketch(withPath, routeModel(), W, H)
    const withoutPath = new Recorder()
    drawSketch(withoutPath, routeModel({ path: [] }), W, H)
    // 길 하나가 선(stroke) 하나와 여러 점(lineTo)을 더한다.
    expect(withPath.op('stroke').length).toBe(withoutPath.op('stroke').length + 1)
    expect(withPath.op('lineTo').length).toBeGreaterThan(withoutPath.op('lineTo').length + 2)
  })

  it('다음 회전에 큰 화살표를 돌려 그린다', () => {
    const ctx = new Recorder()
    drawSketch(ctx, routeModel(), W, H)
    const rotates = ctx.op('rotate')
    const turnRotate = rotates.find((r) => Math.abs(Number(r.args[0]) - Math.PI / 2) < 1e-6)
    expect(turnRotate).toBeTruthy()
    // 검은 테두리 + 흰 화살표 = 채우기 두 번.
    const fills = ctx.op('fill')
    expect(fills.some((f) => f.fill === '#000000')).toBe(true)
    expect(fills.filter((f) => f.fill === '#ffffff').length).toBeGreaterThanOrEqual(2)
  })

  it('방위를 알면 N 을 적고, 모르면 적지 않는다', () => {
    const known = new Recorder()
    drawSketch(known, routeModel(), W, H)
    expect(known.op('fillText').some((c) => c.args[0] === 'N')).toBe(true)

    const unknown = new Recorder()
    drawSketch(unknown, routeModel({ northAngle: null, northKnown: false }), W, H)
    expect(unknown.op('fillText').some((c) => c.args[0] === 'N')).toBe(false)
  })

  it('나침반만 있을 때는 큰 북쪽 바늘과 테두리 원', () => {
    const compass = routeModel({ kind: 'compass', path: [], turn: null })
    const ctx = new Recorder()
    drawSketch(ctx, compass, W, H)
    expect(ctx.op('arc').length).toBeGreaterThanOrEqual(1)
    expect(ctx.op('fillText').some((c) => c.args[0] === 'N')).toBe(true)
    // 방위를 모르면 나침반(원·바늘)을 아예 그리지 않는다.
    const blind = new Recorder()
    drawSketch(blind, { ...compass, northAngle: null, northKnown: false }, W, H)
    expect(blind.op('arc')).toHaveLength(0)
    expect(blind.op('stroke').length).toBeLessThan(ctx.op('stroke').length)
  })

  it('도착 지점은 네모로 표시한다', () => {
    const ctx = new Recorder()
    drawSketch(ctx, routeModel({ destination: { x: 0.5, y: 0.1 } }), W, H)
    // 배경 + 도착 표시 두 번.
    expect(ctx.op('fillRect').length).toBeGreaterThanOrEqual(3)
  })
})

describe('encodeSketch', () => {
  it('캔버스가 없는 곳(노드)에서는 null', async () => {
    expect(await encodeSketch(routeModel(), W, H)).toBeNull()
  })
})
