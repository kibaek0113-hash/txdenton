import { describe, expect, it } from 'vitest'
import {
  FAVORITES_KEY,
  LAST_FIX_KEY,
  MAX_RECENT,
  PlaceStore,
  RECENT_KEY,
  findSlot,
  isFavorite,
  parseFavorites,
  parseLastFix,
  parseRecent,
  pushRecent,
  saveLastFix,
  toPlace,
  toggleFavorite,
  type SavedPlace,
  type StorageLike,
} from '../src/storage'

const HAN: SavedPlace = { name: 'Chợ Hàn', address: 'Trần Phú', lat: 16.0684, lon: 108.2243 }
const HOME: SavedPlace = { name: '집', address: 'An Thượng', lat: 16.0544, lon: 108.2472 }
const CAFE: SavedPlace = { name: 'Cafe 41', address: '', lat: 16.06, lon: 108.24 }

describe('toPlace', () => {
  it('좌표가 있는 값만 받는다', () => {
    expect(toPlace(HAN)).toEqual(HAN)
    expect(toPlace({ ...HAN, address: undefined })).toEqual({ ...HAN, address: '' })
    expect(toPlace({ name: 'x', lat: 'abc', lon: 1 })).toBeNull()
    expect(toPlace({ name: 'x', lat: 100, lon: 1 })).toBeNull()
    expect(toPlace({ lat: 16, lon: 108 })).toBeNull()
    expect(toPlace(null)).toBeNull()
  })

  it('이름의 공백을 정리한다', () => {
    expect(toPlace({ ...HAN, name: '  Chợ   Hàn  ' })?.name).toBe('Chợ Hàn')
  })
})

describe('parseFavorites / parseRecent', () => {
  it('저장된 목록을 읽고 중복을 지운다', () => {
    const raw = JSON.stringify([HAN, HOME, { ...HAN }, 'nope'])
    expect(parseFavorites(raw)).toHaveLength(2)
    expect(parseRecent(raw)).toHaveLength(2)
  })

  it('망가진 값은 빈 목록', () => {
    expect(parseFavorites('{')).toEqual([])
    expect(parseFavorites(null)).toEqual([])
    expect(parseFavorites(JSON.stringify({ a: 1 }))).toEqual([])
  })

  it('최근은 8개까지만', () => {
    const many = Array.from({ length: 20 }, (_, i) => ({ ...CAFE, name: `가게 ${i}`, lat: 16 + i * 0.001 }))
    expect(parseRecent(JSON.stringify(many))).toHaveLength(MAX_RECENT)
  })
})

describe('pushRecent', () => {
  it('새 목적지를 맨 앞에', () => {
    const list = pushRecent([HOME], CAFE)
    expect(list[0].name).toBe('Cafe 41')
    expect(list).toHaveLength(2)
  })

  it('같은 곳은 두 번 쌓지 않고 맨 앞으로', () => {
    const list = pushRecent([HOME, CAFE], HOME)
    expect(list.map((p) => p.name)).toEqual(['집', 'Cafe 41'])
  })

  it('8개를 넘으면 오래된 것을 버린다', () => {
    let list: SavedPlace[] = []
    for (let i = 0; i < 12; i++) list = pushRecent(list, { ...CAFE, name: `가게 ${i}`, lat: 16 + i * 0.001 })
    expect(list).toHaveLength(MAX_RECENT)
    expect(list[0].name).toBe('가게 11')
    expect(list.map((p) => p.name)).not.toContain('가게 0')
  })
})

describe('toggleFavorite / isFavorite / findSlot', () => {
  it('넣고 빼기', () => {
    const withHome = toggleFavorite([], HOME)
    expect(withHome).toHaveLength(1)
    expect(isFavorite(withHome, HOME)).toBe(true)
    expect(toggleFavorite(withHome, HOME)).toHaveLength(0)
  })

  it('집·회사 자리를 이름으로 찾는다', () => {
    expect(findSlot([HOME], '집')?.lat).toBe(HOME.lat)
    expect(findSlot([HOME], '회사')).toBeNull()
  })
})

describe('마지막 좌표 기억', () => {
  const NOW = Date.parse('2026-12-15T22:00:00Z')

  it('저장한 좌표를 읽는다', () => {
    const raw = JSON.stringify({ lat: 16.0544, lon: 108.2472, updatedAt: NOW - 60_000 })
    expect(parseLastFix(raw, NOW)).toEqual({ lat: 16.0544, lon: 108.2472, updatedAt: NOW - 60_000 })
  })

  it('일주일이 지난 기억은 버리고, 망가진 값도 버린다', () => {
    const old = JSON.stringify({ lat: 16, lon: 108, updatedAt: NOW - 8 * 24 * 3600_000 })
    expect(parseLastFix(old, NOW)).toBeNull()
    expect(parseLastFix('{', NOW)).toBeNull()
    expect(parseLastFix(JSON.stringify({ lat: 999, lon: 0, updatedAt: NOW }), NOW)).toBeNull()
    expect(parseLastFix(null, NOW)).toBeNull()
  })

  it('브리지가 없어도 저장은 브라우저에 남는다', async () => {
    const storage: StorageLike = {
      async getItem() {
        return ''
      },
      async setItem() {
        throw new Error('no bridge')
      },
    }
    await expect(saveLastFix(storage, { lat: 16, lon: 108, updatedAt: NOW })).resolves.toBeUndefined()
  })
})

describe('PlaceStore', () => {
  function fakeStorage(initial: Record<string, string> = {}): StorageLike & { data: Record<string, string> } {
    const data = { ...initial }
    return {
      data,
      async getItem(key: string) {
        return data[key] ?? ''
      },
      async setItem(key: string, value: string) {
        data[key] = value
      },
    }
  }

  it('저장된 즐겨찾기·최근을 읽는다', async () => {
    const storage = fakeStorage({
      [FAVORITES_KEY]: JSON.stringify([HOME]),
      [RECENT_KEY]: JSON.stringify([CAFE]),
    })
    const store = new PlaceStore(storage)
    await store.load()
    expect(store.favoriteList.map((p) => p.name)).toEqual(['집'])
    expect(store.recentList.map((p) => p.name)).toEqual(['Cafe 41'])
  })

  it('최근을 더하면 저장소에도 남는다', async () => {
    const storage = fakeStorage()
    const store = new PlaceStore(storage)
    await store.load()
    await store.addRecent(HAN)
    expect(store.recentList[0].name).toBe('Chợ Hàn')
    expect(JSON.parse(storage.data[RECENT_KEY])[0].name).toBe('Chợ Hàn')
  })

  it('즐겨찾기를 넣고 빼면 저장소가 따라온다', async () => {
    const storage = fakeStorage()
    const store = new PlaceStore(storage)
    await store.load()
    await store.toggleFavorite(HOME)
    expect(JSON.parse(storage.data[FAVORITES_KEY])).toHaveLength(1)
    await store.removeFavorite(HOME)
    expect(JSON.parse(storage.data[FAVORITES_KEY])).toHaveLength(0)
  })

  it('브리지가 실패해도 앱은 계속 돈다', async () => {
    const storage: StorageLike = {
      async getItem() {
        throw new Error('no bridge')
      },
      async setItem() {
        throw new Error('no bridge')
      },
    }
    const store = new PlaceStore(storage)
    await store.load()
    await expect(store.addRecent(CAFE)).resolves.toBeDefined()
  })

  it('마지막 좌표는 따로 저장된다', async () => {
    const storage = fakeStorage()
    await saveLastFix(storage, { lat: 16.05, lon: 108.24, updatedAt: Date.now() })
    expect(JSON.parse(storage.data[LAST_FIX_KEY]).lat).toBe(16.05)
  })
})
