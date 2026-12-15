import { describe, expect, it } from 'vitest'
import {
  displayName,
  mergeFavorite,
  parseFavorites,
  renameFavorite,
  sameStop,
  toggleFavorite,
  toStopRef,
  MAX_FAVORITES,
  type StopRef,
} from '../src/favorites'

const gangnam: StopRef = { id: 'BS_1100_121000262', kind: 'bus', name: '강남역8번출구', arsId: '22339' }
const gangnamStation: StopRef = { id: 'RS_ACC1_S-1-0222', kind: 'subway', name: '강남' }

describe('toStopRef', () => {
  it('필요한 값만 남긴다', () => {
    const stop = toStopRef({ id: ' BS_1 ', kind: 'bus', name: ' 집 앞 ', lat: '37.5', lon: '127.0', noise: 1 })
    expect(stop).toEqual({ id: 'BS_1', kind: 'bus', name: '집 앞', lat: 37.5, lon: 127 })
  })

  it('ID 나 이름이 없으면 버린다', () => {
    expect(toStopRef({ kind: 'bus', name: 'x' })).toBeNull()
    expect(toStopRef({ id: 'x', kind: 'bus' })).toBeNull()
    expect(toStopRef(null)).toBeNull()
  })

  it('좌표가 범위를 벗어나면 좌표만 버린다', () => {
    const stop = toStopRef({ id: 'x', kind: 'bus', name: 'y', lat: 137, lon: 200 })
    expect(stop?.lat).toBeUndefined()
    expect(stop?.lon).toBeUndefined()
  })
})

describe('parseFavorites', () => {
  it('중복을 빼고 10개까지만', () => {
    const raw = JSON.stringify([
      gangnam,
      gangnam,
      ...Array.from({ length: 20 }, (_, i) => ({ id: `BS_${i}`, kind: 'bus', name: `정류장${i}` })),
    ])
    const list = parseFavorites(raw)
    expect(list).toHaveLength(MAX_FAVORITES)
    expect(list[0].id).toBe(gangnam.id)
  })

  it('깨진 저장값은 빈 목록', () => {
    expect(parseFavorites('{')).toEqual([])
    expect(parseFavorites('')).toEqual([])
    expect(parseFavorites(null)).toEqual([])
  })

  it('이름표를 기억한다', () => {
    const list = parseFavorites(JSON.stringify([{ ...gangnam, label: '집 앞' }]))
    expect(list[0].label).toBe('집 앞')
  })
})

describe('toggleFavorite', () => {
  it('없으면 맨 앞에 넣는다', () => {
    const list = toggleFavorite([gangnamStation], gangnam)
    expect(list.map((item) => item.id)).toEqual([gangnam.id, gangnamStation.id])
  })

  it('있으면 뺀다', () => {
    const list = toggleFavorite([gangnam, gangnamStation], gangnam)
    expect(list.map((item) => item.id)).toEqual([gangnamStation.id])
  })

  it('10개를 넘으면 마지막을 버린다', () => {
    let list: StopRef[] = []
    for (let i = 0; i < MAX_FAVORITES + 2; i += 1) {
      list = toggleFavorite(list, { id: `BS_${i}`, kind: 'bus', name: `정류장${i}` })
    }
    expect(list).toHaveLength(MAX_FAVORITES)
    expect(list[0].id).toBe(`BS_${MAX_FAVORITES + 1}`)
    expect(list.some((item) => item.id === 'BS_0')).toBe(false)
  })

  it('같은 이름이라도 ID 가 다르면 다른 정류장', () => {
    const other = { ...gangnam, id: 'BS_1100_999' }
    expect(sameStop(gangnam, other)).toBe(false)
    const list = toggleFavorite([gangnam], other)
    expect(list).toHaveLength(2)
  })
})

describe('mergeFavorite', () => {
  it('ARS 번호를 채우고 이름표는 지킨다', () => {
    const list = mergeFavorite([{ ...gangnam, arsId: undefined, label: '집 앞' }], gangnam)
    expect(list[0].arsId).toBe('22339')
    expect(list[0].label).toBe('집 앞')
  })

  it('목록에 없는 정류장은 그대로 둔다', () => {
    const list = mergeFavorite([gangnamStation], gangnam)
    expect(list).toEqual([gangnamStation])
  })
})

describe('renameFavorite / displayName', () => {
  it('이름표를 붙이고 지운다', () => {
    const named = renameFavorite([gangnam], gangnam.id, '집 앞 정류장')
    expect(displayName(named[0])).toBe('집 앞 정류장')
    const cleared = renameFavorite(named, gangnam.id, '')
    expect(displayName(cleared[0])).toBe('강남역8번출구')
  })

  it('없는 정류장은 건드리지 않는다', () => {
    const list = renameFavorite([gangnam], 'nope', 'x')
    expect(list[0].label).toBeUndefined()
  })

  it('이름표가 없으면 정류장 이름', () => {
    expect(displayName(gangnam)).toBe('강남역8번출구')
    expect(displayName(null)).toBe('')
  })
})
