import { describe, expect, it } from 'vitest'
import { ARROW_KINDS, arrowKindFor, buildSketch, sketchKey, type ArrowKind } from '../src/minimap'
import type { ManeuverKind } from '../src/route'

describe('arrowKindFor — 회전 종류를 그림 칸의 큰 화살표로', () => {
  it('좌우 회전 네 가지는 그대로', () => {
    const kinds: [ManeuverKind, ArrowKind][] = [
      ['slightLeft', 'slightLeft'],
      ['left', 'left'],
      ['sharpLeft', 'sharpLeft'],
      ['slightRight', 'slightRight'],
      ['right', 'right'],
      ['sharpRight', 'sharpRight'],
    ]
    for (const [maneuver, arrow] of kinds) expect(arrowKindFor(maneuver)).toBe(arrow)
  })

  it('직진 계열과 출발·합류·진입로는 위쪽 화살표', () => {
    for (const kind of ['straight', 'depart', 'merge', 'rampOn', 'rampOff', 'other'] as ManeuverKind[]) {
      expect(arrowKindFor(kind)).toBe('straight')
    }
  })

  it('유턴·로터리·도착은 각자의 모양', () => {
    expect(arrowKindFor('uturn')).toBe('uturn')
    expect(arrowKindFor('roundabout')).toBe('roundabout')
    expect(arrowKindFor('arrive')).toBe('arrive')
  })

  it('경로·구간이 없으면 대기(idle), 도착했으면 언제나 arrive', () => {
    expect(arrowKindFor(null)).toBe('idle')
    expect(arrowKindFor(undefined)).toBe('idle')
    expect(arrowKindFor('left', true)).toBe('arrive')
    expect(arrowKindFor(null, true)).toBe('arrive')
  })
})

describe('buildSketch', () => {
  it('구간 종류만으로 화살표 모델을 만든다', () => {
    expect(buildSketch({ step: 'right' })).toEqual({ arrow: 'right' })
    expect(buildSketch({ step: 'left', arrived: false })).toEqual({ arrow: 'left' })
    expect(buildSketch({})).toEqual({ arrow: 'idle' })
    expect(buildSketch({ step: 'left', arrived: true })).toEqual({ arrow: 'arrive' })
  })

  it('모든 화살표 종류가 목록에 있다', () => {
    const kinds: ArrowKind[] = [
      'straight',
      'slightLeft',
      'left',
      'sharpLeft',
      'slightRight',
      'right',
      'sharpRight',
      'uturn',
      'roundabout',
      'arrive',
      'idle',
    ]
    expect([...ARROW_KINDS].sort()).toEqual([...kinds].sort())
  })
})

describe('sketchKey — 그림을 다시 보낼 때를 가르는 열쇠', () => {
  const base = { arrow: 'right' as ArrowKind, mode: 'foot', hasRoute: true, stepIndex: 0, preview: null, arrived: false, stepCount: 4 }

  it('같은 화살표·같은 구간이면 열쇠가 같다(그림을 다시 보내지 않는다)', () => {
    expect(sketchKey({ ...base })).toBe(sketchKey({ ...base }))
  })

  it('화살표가 바뀌면 달라진다', () => {
    expect(sketchKey({ ...base, arrow: 'uturn' })).not.toBe(sketchKey(base))
  })

  it('미리보기·구간·도착·경로·모드가 바뀌면 달라진다', () => {
    const k = sketchKey(base)
    expect(sketchKey({ ...base, preview: 1 })).not.toBe(k)
    expect(sketchKey({ ...base, preview: 0 })).not.toBe(k)
    expect(sketchKey({ ...base, preview: null, stepIndex: 1 })).not.toBe(k)
    expect(sketchKey({ ...base, arrived: true })).not.toBe(k)
    expect(sketchKey({ ...base, hasRoute: false })).not.toBe(k)
    expect(sketchKey({ ...base, mode: 'driving' })).not.toBe(k)
    expect(sketchKey({ ...base, stepCount: 5 })).not.toBe(k)
  })

  it('경로가 없을 때(대기)도 열쇠가 있다', () => {
    expect(sketchKey({ arrow: 'idle', hasRoute: false })).toBe(
      sketchKey({ arrow: 'idle', hasRoute: false, preview: null }),
    )
  })
})
