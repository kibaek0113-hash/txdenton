import { beforeEach, describe, expect, it } from 'vitest'
import {
  expandQuery,
  isCategoryQuery,
  mergePlaces,
  nominatimUrl,
  parseNominatim,
  parsePhoton,
  parseRelayPlaces,
  placeUrl,
  photonUrl,
  relevance,
  resetNominatimClock,
  searchPlaces,
  type Place,
} from '../src/geocode'

const CENTER = { lat: 16.0544, lon: 108.2472 }
/** 광주 치평동 — "티파라치" 카페가 있는 동네. */
const CENTER_KR = { lat: 35.1498, lon: 126.8427 }
const RELAY = 'https://relay.example/api/relay'

const PHOTON = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: {
        osm_type: 'W',
        osm_id: 39514795,
        name: 'Chợ Hàn',
        street: 'Đường Trần Phú',
        district: 'Hải Châu',
        city: 'Đà Nẵng',
        country: 'Việt Nam',
        osm_value: 'marketplace',
        type: 'house',
      },
      geometry: { type: 'Point', coordinates: [108.2243, 16.0684] },
    },
    {
      type: 'Feature',
      properties: { name: '', street: 'Bạch Đằng', city: 'Đà Nẵng', country: 'Việt Nam' },
      geometry: { type: 'Point', coordinates: [108.227, 16.0701] },
    },
    {
      type: 'Feature',
      properties: { name: 'No coords' },
      geometry: { type: 'Point', coordinates: [] },
    },
  ],
}

const NOMINATIM = [
  {
    lat: '16.0684',
    lon: '108.2243',
    name: '한시장',
    display_name: '한시장, Trần Phú, Hải Châu, Đà Nẵng, 베트남',
    category: 'amenity',
    type: 'marketplace',
    address: { amenity: '한시장' },
  },
  {
    lat: '10.7725',
    lon: '106.698',
    name: '벤타인 시장',
    display_name: '벤타인 시장, 호치민시, 베트남',
    category: 'amenity',
    type: 'marketplace',
    address: { amenity: '벤타인 시장' },
  },
]

const KAKAO_REPLY = {
  ok: true,
  query: '티파라치',
  count: 2,
  places: [
    {
      name: '티파라치',
      address: '전남광주통합특별시 서구 마륵로 116',
      roadAddress: '전남광주통합특별시 서구 마륵로 116',
      jibunAddress: '전남광주통합특별시 서구 치평동 1306-10 1층',
      lat: 35.1461521,
      lon: 126.8441097,
      kind: '커피전문점',
      distance: 425,
      source: 'kakao',
    },
    {
      name: '티파라치 운암점',
      address: '전남광주통합특별시 북구 동운로213번길 32',
      lat: 35.1757981,
      lon: 126.8737943,
      kind: '카페',
      source: 'kakao',
    },
  ],
}

describe('expandQuery — 한국어를 현지 말로', () => {
  it('낱말을 바꿔 본다', () => {
    expect(expandQuery('카페')).toEqual(['카페', 'cafe'])
    expect(expandQuery('시장')).toEqual(['시장', 'cho'])
    expect(expandQuery('호텔')).toEqual(['호텔', 'khach san'])
  })

  it('별칭이 있으면 현지 이름으로도', () => {
    const q = expandQuery('다낭 한시장')
    expect(q[0]).toBe('다낭 한시장')
    expect(q).toContain('Cho Han')
  })

  it('영어·베트남어 질의는 그대로 한 개', () => {
    expect(expandQuery('Ben Thanh Market')).toEqual(['Ben Thanh Market'])
    expect(expandQuery('Chợ Hàn')).toEqual(['Chợ Hàn'])
  })

  it('빈 질의는 빈 배열, 중복은 만들지 않는다', () => {
    expect(expandQuery('   ')).toEqual([])
    expect(expandQuery('cafe')).toEqual(['cafe'])
  })

  it('네 개를 넘지 않는다', () => {
    expect(expandQuery('다낭 한시장 근처 시장 카페').length).toBeLessThanOrEqual(4)
  })
})

describe('photonUrl / nominatimUrl', () => {
  it('Photon 은 q·limit, 위치가 있으면 lat·lon', () => {
    const url = photonUrl('Chợ Hàn', CENTER)
    expect(url.startsWith('https://photon.komoot.io/api/?')).toBe(true)
    expect(url).toContain('q=Ch%E1%BB%A3+H%C3%A0n')
    expect(url).toContain('lat=16.05440')
    expect(url).toContain('lon=108.24720')
  })

  it('위치가 없으면 편향 없이', () => {
    expect(photonUrl('cafe')).not.toContain('lat=')
  })

  it('Nominatim 은 한국어 우선 + viewbox', () => {
    const url = nominatimUrl('카페', CENTER)
    expect(url).toContain('format=jsonv2')
    expect(url).toContain('accept-language=ko%2Cvi%2Cen')
    expect(url).toContain('viewbox=')
  })
})

describe('parsePhoton', () => {
  it('이름·주소·좌표·종류를 읽는다', () => {
    const places = parsePhoton(PHOTON)
    expect(places).toHaveLength(2)
    expect(places[0]).toMatchObject({
      name: 'Chợ Hàn',
      lat: 16.0684,
      lon: 108.2243,
      kind: 'marketplace',
      source: 'photon',
    })
    expect(places[0].address).toContain('Đường Trần Phú')
    // 이름이 없으면 도로명이 이름이 된다.
    expect(places[1].name).toBe('Bạch Đằng')
  })

  it('좌표가 없으면 버린다', () => {
    expect(parsePhoton({ features: [{ properties: { name: 'x' }, geometry: {} }] })).toEqual([])
    expect(parsePhoton(null)).toEqual([])
    expect(parsePhoton({ features: 'nope' })).toEqual([])
  })
})

describe('parseNominatim', () => {
  it('한국어 이름과 주소를 읽는다', () => {
    const places = parseNominatim(NOMINATIM)
    expect(places).toHaveLength(2)
    expect(places[0].name).toBe('한시장')
    expect(places[0].address).toBe('Trần Phú, Hải Châu')
    expect(places[0].source).toBe('nominatim')
  })

  it('좌표 문자열을 숫자로, 이상하면 버린다', () => {
    const places = parseNominatim([{ lat: 'x', lon: '1', name: 'bad' }, ...NOMINATIM.slice(0, 1)])
    expect(places).toHaveLength(1)
    expect(parseNominatim({})).toEqual([])
  })
})

describe('placeUrl / parseRelayPlaces — 국내 상호(중계·카카오맵)', () => {
  const KAKAO = KAKAO_REPLY

  it('중계 주소에 action=place·q·좌표를 붙인다', () => {
    const url = placeUrl(RELAY, '티파라치', CENTER_KR)
    expect(url.startsWith(`${RELAY}?`)).toBe(true)
    expect(url).toContain('action=place')
    expect(url).toContain(`q=${encodeURIComponent('티파라치')}`.replace(/%20/g, '+').slice(0, 8))
    expect(url).toContain('lat=35.14980')
    expect(url).toContain('lon=126.84270')
    expect(url).toContain('limit=10')
  })

  it('중계 주소가 없거나 질의가 비면 부르지 않는다', () => {
    expect(placeUrl('', '티파라치')).toBe('')
    expect(placeUrl(RELAY, '  ')).toBe('')
    expect(placeUrl('not a url', '티파라치')).toBe('')
  })

  it('위치가 없으면 좌표 없이 부른다', () => {
    const url = placeUrl(RELAY, '티파라치')
    expect(url).not.toContain('lat=')
    expect(url).not.toContain('lon=')
  })

  it('카카오맵 답에서 이름·도로명 주소·좌표·업종을 읽는다', () => {
    const places = parseRelayPlaces(KAKAO)
    expect(places).toHaveLength(2)
    expect(places[0]).toMatchObject({
      name: '티파라치',
      address: '전남광주통합특별시 서구 마륵로 116',
      lat: 35.1461521,
      lon: 126.8441097,
      kind: '커피전문점',
      source: 'kakao',
    })
  })

  it('좌표가 없는 줄과 빈 답은 버린다', () => {
    expect(parseRelayPlaces({ places: [{ name: 'x' }, ...KAKAO.places] })).toHaveLength(2)
    expect(parseRelayPlaces(null)).toEqual([])
    expect(parseRelayPlaces({ places: 'nope' })).toEqual([])
    expect(parseRelayPlaces({ ok: false })).toEqual([])
  })
})

describe('relevance / isCategoryQuery — 줄 세우기', () => {
  const HAN: Place = { name: 'Chợ Hàn', address: '', lat: 16.0684, lon: 108.2243, kind: 'marketplace', source: 'photon' }
  const OTHER: Place = { name: 'Chợ Bắc Mỹ An', address: '', lat: 16.05, lon: 108.24, kind: 'marketplace', source: 'photon' }

  it('같은 이름이 가장 높다', () => {
    expect(relevance(HAN, ['Chợ Hàn'])).toBe(100)
    expect(relevance(HAN, ['chợ hàn'])).toBe(100)
    expect(relevance(HAN, ['Cho Han'])).toBe(100)
  })

  it('이름을 품으면 그다음, 낟말만 걸리면 낮다', () => {
    expect(relevance({ name: 'Đối diện Chợ Hàn' }, ['Chợ Hàn'])).toBe(60)
    expect(relevance(OTHER, ['Chợ Hàn'])).toBeGreaterThan(0)
    expect(relevance(OTHER, ['Chợ Hàn'])).toBeLessThan(60)
    expect(relevance(HAN, ['카페'])).toBe(0)
  })

  it('한글 이름도 똑같이 맞춘다', () => {
    expect(relevance({ name: '티파라치' }, ['티파라치'])).toBe(100)
    expect(relevance({ name: '티파라치 운암점' }, ['티파라치'])).toBe(80)
    expect(relevance({ name: '동네카페' }, ['티파라치'])).toBe(0)
  })

  it('분류 한 낟말은 거리 순서로 고른다', () => {
    expect(isCategoryQuery('카페')).toBe(true)
    expect(isCategoryQuery('약국')).toBe(true)
    expect(isCategoryQuery('Chợ Hàn')).toBe(false)
    expect(isCategoryQuery('다낭 카페')).toBe(false)
  })

  it('분류 검색은 먼 곳의 같은 이름보다 가까운 곳을 앞에 둔다', () => {
    const near: Place = { name: 'Cafe34', address: '', lat: 16.055, lon: 108.247, kind: 'cafe', source: 'photon' }
    const far: Place = { name: 'Cafe', address: '', lat: 16.09, lon: 108.28, kind: 'cafe', source: 'photon' }
    const byDistance = mergePlaces([[far], [near]], CENTER, 12, { byDistance: true })
    expect(byDistance[0].name).toBe('Cafe34')
    const byName = mergePlaces([[far], [near]], CENTER, 12, { queries: ['Cafe'] })
    expect(byName[0].name).toBe('Cafe')
  })
})

describe('mergePlaces', () => {
  const near: Place = { name: 'Chợ Hàn', address: '', lat: 16.0684, lon: 108.2243, kind: 'marketplace', source: 'photon' }
  const far: Place = { name: '벤타인 시장', address: '', lat: 10.7725, lon: 106.698, kind: 'marketplace', source: 'nominatim' }
  const dup: Place = { name: 'chợ hàn', address: 'Trần Phú', lat: 16.06845, lon: 108.22435, kind: 'marketplace', source: 'nominatim' }

  it('같은 곳은 하나로 합치고 빈 주소를 채운다', () => {
    const merged = mergePlaces([[near], [dup]], null)
    expect(merged).toHaveLength(1)
    expect(merged[0].address).toBe('Trần Phú')
  })

  it('지금 위치에서 가까운 순으로 정렬하고 먼 곳은 버린다', () => {
    const merged = mergePlaces([[far], [near]], CENTER)
    expect(merged[0].name).toBe('Chợ Hàn')
    expect(merged[0].distance).toBeLessThan(3000)
    // 벤타인 시장은 600km 밖이라 빠진다.
    expect(merged.map((p) => p.name)).not.toContain('벤타인 시장')
  })

  it('가까운 결과가 하나도 없으면 먼 결과라도 보여 준다', () => {
    const merged = mergePlaces([[far]], CENTER)
    expect(merged).toHaveLength(1)
    expect(merged[0].name).toBe('벤타인 시장')
  })

  it('이름이 거의 같은 곳은 120km 밖이어도 남긴다', () => {
    const near: Place = { name: '동네카페', address: '', lat: 35.15, lon: 126.843, kind: 'cafe', source: 'kakao' }
    const farName: Place = { name: '티파라치', address: '', lat: 37.5, lon: 127.0, kind: '카페', source: 'kakao' }
    const kept = mergePlaces([[near], [farName]], CENTER_KR, 12, { queries: ['티파라치'] })
    expect(kept.map((p) => p.name)).toContain('티파라치')
    expect(kept[0].name).toBe('티파라치')
    // 이름이 안 맞는 먼 곳은 그대로 버린다.
    const dropped = mergePlaces([[near], [{ ...farName, name: '아무개' }]], CENTER_KR, 12, { queries: ['티파라치'] })
    expect(dropped.map((p) => p.name)).toEqual(['동네카페'])
  })

  it('최대 개수를 지킨다', () => {
    const many: Place[] = Array.from({ length: 30 }, (_, i) => ({
      name: `가게 ${i}`,
      address: '',
      lat: 16.06 + i * 0.0001,
      lon: 108.22,
      kind: 'cafe',
      source: 'photon',
    }))
    expect(mergePlaces([many], CENTER)).toHaveLength(12)
  })
})

describe('searchPlaces', () => {
  beforeEach(() => resetNominatimClock())

  function fakeFetch(routes: Record<string, unknown>, calls: string[] = []) {
    return async (input: string) => {
      calls.push(input)
      for (const [needle, body] of Object.entries(routes)) {
        if (input.includes(needle)) {
          return { ok: true, json: async () => body } as Response
        }
      }
      return { ok: false, json: async () => ({}) } as Response
    }
  }

  it('이름이 맞는 곳을 거리보다 앞에 둔다', async () => {
    const calls: string[] = []
    const f = fakeFetch({ 'photon.komoot.io': PHOTON, 'nominatim.openstreetmap.org': NOMINATIM }, calls)
    const res = await searchPlaces('Chợ Hàn', { center: CENTER, fetchImpl: f, sleep: async () => {} })
    expect(res.places.length).toBeGreaterThan(0)
    // "Chợ Hàn"(2.9km)이 더 가까운 "Bạch Đằng"(2.8km)보다 앞이다.
    expect(res.places[0].name).toBe('Chợ Hàn')
    expect(res.nominatim).toBe(true)
    expect(calls.some((c) => c.includes('photon'))).toBe(true)
    expect(calls.some((c) => c.includes('nominatim'))).toBe(true)
    expect(res.message).toBeUndefined()
  })

  it('한국어 질의는 현지 말로 Nominatim 에 한 번 더 묻는다', async () => {
    const calls: string[] = []
    const f = fakeFetch({ 'photon.komoot.io': PHOTON, 'nominatim.openstreetmap.org': NOMINATIM }, calls)
    const res = await searchPlaces('한시장', { center: CENTER, fetchImpl: f, sleep: async () => {} })
    expect(res.queries).toContain('Cho Han')
    const nominatimCalls = calls.filter((c) => c.includes('nominatim'))
    expect(nominatimCalls.length).toBe(2)
    expect(nominatimCalls[1]).toContain('Cho+Han')
  })

  it('Nominatim 이 죽어도 Photon 결과로 답한다', async () => {
    const f = fakeFetch({ 'photon.komoot.io': PHOTON })
    const res = await searchPlaces('Chợ Hàn', { center: CENTER, fetchImpl: f, sleep: async () => {} })
    expect(res.places.length).toBeGreaterThan(0)
    expect(res.nominatim).toBe(false)
  })

  it('둘 다 죽으면 이유를 말한다', async () => {
    const res = await searchPlaces('카페', { fetchImpl: async () => ({ ok: false }) as Response, sleep: async () => {} })
    expect(res.places).toEqual([])
    expect(res.message).toContain('닿지 못했습니다')
  })

  it('결과가 없으면 한국어면 도로명 주소·건물명·영문 이름으로 넣어 보라고 한다', async () => {
    const f = fakeFetch({ 'photon.komoot.io': { features: [] }, 'nominatim.openstreetmap.org': [] })
    const res = await searchPlaces('없는가게', { fetchImpl: f, sleep: async () => {} })
    expect(res.message).toContain('도로명 주소나 건물명, 영문 이름')
    expect(res.message).not.toContain('베트남')
  })

  it('국내 상호는 중계(카카오) 결과를 먼저 보여 준다', async () => {
    const calls: string[] = []
    const f = fakeFetch(
      {
        'relay.example': KAKAO_REPLY,
        'photon.komoot.io': { features: [] },
        'nominatim.openstreetmap.org': [],
      },
      calls,
    )
    const res = await searchPlaces('티파라치', {
      center: CENTER_KR,
      relayUrl: RELAY,
      fetchImpl: f,
      sleep: async () => {},
    })
    expect(res.relay).toBe(true)
    expect(res.places[0].name).toBe('티파라치')
    expect(res.places[0].source).toBe('kakao')
    expect(res.places[0].address).toContain('마륵로 116')
    const relayCall = calls.find((c) => c.includes('relay.example'))
    expect(relayCall).toBeTruthy()
    expect(relayCall).toContain('action=place')
    expect(relayCall).toContain('lat=35.14980')
    // 해외 검색(카카오가 비어 있는 경우)은 그대로 Photon·Nominatim 이 답한다.
    expect(res.message).toBeUndefined()
  })

  it('중계가 죽어도 Photon·Nominatim 결과로 답한다', async () => {
    const f = fakeFetch({ 'photon.komoot.io': PHOTON, 'nominatim.openstreetmap.org': NOMINATIM })
    const res = await searchPlaces('Chợ Hàn', {
      center: CENTER,
      relayUrl: RELAY,
      fetchImpl: f,
      sleep: async () => {},
    })
    expect(res.relay).toBe(false)
    expect(res.places[0].name).toBe('Chợ Hàn')
  })

  it('옛 중계(place 액션 없음)면 relay:false 로 두고 계속 간다', async () => {
    const f = fakeFetch({
      'relay.example': { ok: false, error: 'unknown_action' },
      'photon.komoot.io': PHOTON,
      'nominatim.openstreetmap.org': NOMINATIM,
    })
    const res = await searchPlaces('Chợ Hàn', {
      center: CENTER,
      relayUrl: RELAY,
      fetchImpl: f,
      sleep: async () => {},
    })
    expect(res.relay).toBe(false)
    expect(res.places[0].name).toBe('Chợ Hàn')
  })

  it('중계 주소를 비우면 국내 상호를 부르지 않는다', async () => {
    const calls: string[] = []
    const f = fakeFetch({ 'photon.komoot.io': { features: [] }, 'nominatim.openstreetmap.org': [] }, calls)
    const res = await searchPlaces('티파라치', { relayUrl: '', fetchImpl: f, sleep: async () => {} })
    expect(res.relay).toBe(false)
    expect(calls.some((c) => c.includes('action=place'))).toBe(false)
  })

  it('빈 질의는 서버를 부르지 않는다', async () => {
    let called = false
    const res = await searchPlaces('  ', {
      fetchImpl: async () => {
        called = true
        return { ok: true, json: async () => ({}) } as Response
      },
    })
    expect(called).toBe(false)
    expect(res.message).toContain('입력')
  })
})
