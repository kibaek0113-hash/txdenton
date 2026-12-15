import { describe, expect, it } from 'vitest'
import { estimateWidth } from '../src/lens'
import {
  arrivalLine,
  bottomLines,
  centerLines,
  hudTexts,
  routeLabel,
  summaryLine,
  type HudArrival,
  type HudInput,
} from '../src/hud'

const geo = { maxWidth: 568, maxLines: 5, measure: estimateWidth }

function baseInput(patch: Partial<HudInput> = {}): HudInput {
  return {
    target: { name: '강남역8번출구', kind: 'bus' },
    index: 0,
    count: 4,
    arrivals: [],
    updatedText: '갱신 21:04',
    auto: true,
    autoSeconds: 25,
    busy: false,
    note: '',
    ...patch,
  }
}

const bus360: HudArrival = { kind: 'bus', route: '360', dir: '강남역', etaText: '3분 후', stops: 2, last: false }

describe('routeLabel', () => {
  it('숫자 노선에는 번을 붙이고 마을버스 이름은 그대로 둔다', () => {
    expect(routeLabel('360', 'bus')).toBe('360번')
    expect(routeLabel('N61', 'bus')).toBe('N61번')
    expect(routeLabel('9401-1', 'bus')).toBe('9401-1번')
    expect(routeLabel('1남양주', 'bus')).toBe('1남양주')
    expect(routeLabel('2호선', 'subway')).toBe('2호선')
  })
})

describe('arrivalLine', () => {
  it('버스는 노선 · 시간 · 남은 정거장', () => {
    expect(arrivalLine(bus360)).toBe('360번 3분 후 (2정거장)')
  })

  it('정거장을 모르면 괄호를 붙이지 않는다', () => {
    expect(arrivalLine({ ...bus360, stops: null })).toBe('360번 3분 후')
    expect(arrivalLine({ ...bus360, stops: 0 })).toBe('360번 3분 후')
  })

  it('지하철은 호선 · 행선지 · 시간', () => {
    expect(
      arrivalLine({ kind: 'subway', route: '2호선', dir: '삼성행', etaText: '곧 도착', stops: null, last: false }),
    ).toBe('2호선 삼성행 곧 도착')
  })

  it('행선지를 모르면 호선과 시간만', () => {
    expect(
      arrivalLine({ kind: 'subway', route: '2호선', dir: '', etaText: '5분 후', stops: null, last: false }),
    ).toBe('2호선 5분 후')
  })

  it('막차는 끝에 표시한다', () => {
    expect(arrivalLine({ ...bus360, last: true })).toBe('360번 3분 후 (2정거장) (막차)')
  })
})

describe('hudTexts', () => {
  it('위 칸은 정류장 이름과 순번·갱신 시각·자동 주기', () => {
    const texts = hudTexts(baseInput(), geo)
    const [first, second] = texts.top.split('\n')
    expect(first).toBe('강남역8번출구')
    expect(second).toContain('1/4')
    expect(second).toContain('갱신 21:04')
    expect(second).toContain('자동 25초')
  })

  it('자동이 꺼져 있으면 그렇게 적는다', () => {
    expect(hudTexts(baseInput({ auto: false }), geo).top).toContain('자동 꺼짐')
  })

  it('가운데 칸은 도착 4줄까지만', () => {
    const many: HudArrival[] = Array.from({ length: 7 }, (_, i) => ({
      kind: 'bus' as const,
      route: String(100 + i),
      dir: '',
      etaText: `${i + 1}분 후`,
      stops: i,
      last: false,
    }))
    const lines = centerLines(baseInput({ arrivals: many }), geo)
    expect(lines).toHaveLength(4)
    expect(lines[0]).toBe('100번 1분 후')
  })

  it('도착이 없으면 왜 없는지 말한다', () => {
    expect(centerLines(baseInput(), geo)[0]).toBe('지금 도착 예정인 버스가 없습니다')
    expect(centerLines(baseInput({ busy: true }), geo)[0]).toBe('불러오는 중…')
    expect(centerLines(baseInput({ note: '중계에 닿지 못했습니다.' }), geo)[0]).toBe('중계에 닿지 못했습니다.')
    expect(centerLines(baseInput({ target: null }), geo)[0]).toContain('폰에서 정류장')
    expect(centerLines(baseInput({ target: { name: '강남', kind: 'subway' } }), geo)[0]).toContain('도착 예정인 열차가 없습니다')
  })

  it('아래 칸은 지금 할 수 있는 일', () => {
    const on = bottomLines(baseInput(), geo)
    expect(on[0]).toBe('톡 새로고침 · 더블톡 자동 끄기')
    expect(on[1]).toBe('쓸기 다음 정류장')
    const off = bottomLines(baseInput({ auto: false, count: 1 }), geo)
    expect(off[0]).toBe('톡 새로고침 · 더블톡 자동 켜기')
    expect(off[1]).toBe('쓸기 정류장 넘기기')
  })

  it('긴 이름은 폭에 맞춰 자르고 이모지·화살표는 지운다', () => {
    const texts = hudTexts(baseInput({ target: { name: '🚌 강남역.삼성전자 앞 정류장 (강남대로변) ←', kind: 'bus' } }), geo)
    const first = texts.top.split('\n')[0]
    expect(first).not.toMatch(/[\u{1F300}-\u{1FAFF}\u2190-\u21FF]/u)
    expect(estimateWidth(first)).toBeLessThanOrEqual(geo.maxWidth)
  })

  it('세 칸 모두 문자열이다', () => {
    const texts = hudTexts(baseInput({ arrivals: [bus360] }), geo)
    expect(typeof texts.top).toBe('string')
    expect(typeof texts.center).toBe('string')
    expect(typeof texts.bottom).toBe('string')
    expect(texts.center).toContain('360번')
  })
})

describe('summaryLine', () => {
  it('폰 화면용 한 줄 요약', () => {
    expect(summaryLine(baseInput({ arrivals: [bus360] }))).toBe('360번 3분 후 (2정거장)')
    expect(summaryLine(baseInput({ busy: true }))).toBe('불러오는 중…')
  })
})
