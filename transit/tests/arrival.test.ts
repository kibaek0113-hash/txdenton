import { describe, expect, it } from 'vitest'
import {
  etaLabel,
  parseArrival,
  parseArrivalPayload,
  parseArrivals,
  parseCandidates,
  sortArrivals,
  sortCandidates,
  toHudArrival,
} from '../src/arrival'

const busPayload = {
  ok: true,
  op: 'arrive',
  kind: 'bus',
  stop: { id: 'BS_1100_121000262', kind: 'bus', name: '강남역8번출구', arsId: '22339', stId: '121000262' },
  arrivals: [
    { kind: 'bus', route: 'N61', dir: '남부터미널', etaSec: 540, etaText: '9분 후', stops: 6, last: false },
    { kind: 'bus', route: 'N64', dir: '내방역1번출구', etaSec: 120, etaText: '2분 후', stops: 1, last: true },
  ],
  count: 2,
  source: '서울시 버스정보(m.bus.go.kr)',
  updatedAt: '2026-12-16T01:07:40.000Z',
}

describe('etaLabel', () => {
  it('30초 이하는 곧 도착', () => {
    expect(etaLabel(0)).toBe('곧 도착')
    expect(etaLabel(30)).toBe('곧 도착')
  })

  it('분·시간으로 읽는다', () => {
    expect(etaLabel(180)).toBe('3분 후')
    expect(etaLabel(3700)).toBe('1시간 2분 후')
    expect(etaLabel(7200)).toBe('2시간 후')
  })

  it('모르면 빈 글자', () => {
    expect(etaLabel(null)).toBe('')
  })
})

describe('parseArrival', () => {
  it('알아볼 수 있는 값만 남긴다', () => {
    const row = parseArrival({ route: ' 360 ', dir: ' 강남역 ', etaSec: '180', stops: '2', last: true })
    expect(row).toEqual({ kind: 'bus', route: '360', dir: '강남역', etaSec: 180, etaText: '3분 후', stops: 2, last: true, where: '' })
  })

  it('노선이 없으면 버린다', () => {
    expect(parseArrival({ etaText: '3분 후' })).toBeNull()
  })

  it('시간 문구가 없으면 초로 만든다', () => {
    expect(parseArrival({ route: '2호선', etaSec: 600 })?.etaText).toBe('10분 후')
  })

  it('kind 가 없으면 알려 준 종류를 쓴다', () => {
    expect(parseArrival({ route: '2호선', etaText: '곧 도착' }, 'subway')?.kind).toBe('subway')
  })
})

describe('parseArrivals', () => {
  it('가까운 순으로 정렬한다', () => {
    const list = parseArrivals(busPayload)
    expect(list.map((item) => item.route)).toEqual(['N64', 'N61'])
  })

  it('시간을 모르는 줄은 뒤로 보낸다', () => {
    const list = sortArrivals([
      { kind: 'bus', route: 'A', dir: '', etaSec: null, etaText: '운행 종료', stops: null, last: false, where: '' },
      { kind: 'bus', route: 'B', dir: '', etaSec: 60, etaText: '1분 후', stops: 1, last: false, where: '' },
    ])
    expect(list.map((item) => item.route)).toEqual(['B', 'A'])
  })
})

describe('parseArrivalPayload', () => {
  it('중계 응답을 그대로 읽는다', () => {
    const payload = parseArrivalPayload(busPayload)
    expect(payload).not.toBeNull()
    expect(payload?.stop.name).toBe('강남역8번출구')
    expect(payload?.stop.arsId).toBe('22339')
    expect(payload?.arrivals).toHaveLength(2)
    expect(payload?.source).toContain('서울시 버스정보')
    expect(payload?.updatedAt).toBe(Date.parse('2026-12-16T01:07:40.000Z'))
  })

  it('ok 가 아니거나 모양이 틀리면 null', () => {
    expect(parseArrivalPayload({ ok: false, message: '없음' })).toBeNull()
    expect(parseArrivalPayload(null)).toBeNull()
    expect(parseArrivalPayload('nope')).toBeNull()
  })

  it('지하철 응답도 같은 모양으로 읽는다', () => {
    const payload = parseArrivalPayload({
      ok: true,
      kind: 'subway',
      stop: { id: '', name: '강남', kind: 'subway' },
      arrivals: [
        { kind: 'subway', route: '2호선', dir: '삼성행', etaSec: 330, etaText: '5분 후', stops: null, last: true, where: '종합운동장' },
      ],
      note: '이 역의 실시간 도착이 없습니다(수도권 지하철만 지원).',
    })
    expect(payload?.kind).toBe('subway')
    expect(payload?.arrivals[0].where).toBe('종합운동장')
    expect(payload?.note).toContain('수도권')
  })

  it('updatedAt 이 없으면 지금으로 둔다', () => {
    const before = Date.now()
    const payload = parseArrivalPayload({ ok: true, kind: 'bus', stop: { name: 'x' }, arrivals: [] })
    expect(payload?.updatedAt).toBeGreaterThanOrEqual(before)
  })
})

describe('toHudArrival', () => {
  it('안경이 쓰는 모양으로 줄인다', () => {
    const hud = toHudArrival({
      kind: 'bus',
      route: 'N61',
      dir: '남부터미널',
      etaSec: 540,
      etaText: '9분 후',
      stops: 6,
      last: false,
      where: '',
    })
    expect(hud).toEqual({ kind: 'bus', route: 'N61', dir: '남부터미널', etaText: '9분 후', stops: 6, last: false })
  })
})

describe('parseCandidates', () => {
  const json = {
    ok: true,
    op: 'search',
    items: [
      { kind: 'bus', id: 'BS_1100_121900088', name: '강남역9번출구', region: '서울', stId: '121900088', lat: 37.4977, lon: 127.0265 },
      { kind: 'bus', id: 'BS_1100_277102911', name: '강남역10번출구(미정차)', region: '서울', stId: '277102911', noArs: true },
      { kind: 'subway', id: 'RS_ACC1_S-1-0222', name: '강남', region: '', walkSec: 3 },
      { kind: 'bus', id: 'BS_TAGO_BSB509950000', name: '부산역', region: '부산', nodeId: 'BSB509950000', cityCode: 21 },
      { name: 'ID 없음' },
    ],
  }

  it('쓸 수 있는 후보만 남긴다', () => {
    const list = parseCandidates(json)
    expect(list).toHaveLength(4)
    expect(list[2].kind).toBe('subway')
    expect(list[3].cityCode).toBe(21)
  })

  it('거리 → 도보 → 나머지 순으로 정렬한다', () => {
    const sorted = sortCandidates([
      { kind: 'subway', id: 'RS_1', name: '역', region: '', walkSec: 60 },
      { kind: 'bus', id: 'BS_1', name: '먼', region: '', distance: 500 },
      { kind: 'bus', id: 'BS_2', name: '가까운', region: '', distance: 80 },
    ])
    expect(sorted.map((item) => item.name)).toEqual(['역', '가까운', '먼'])
  })

  it('모양이 틀리면 빈 목록', () => {
    expect(parseCandidates(null)).toEqual([])
    expect(parseCandidates({ ok: true })).toEqual([])
  })
})
