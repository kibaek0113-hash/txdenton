import { describe, expect, it } from 'vitest'
import { arriveUrl, nearUrl, relayUrl, requestTransit, searchUrl } from '../src/transit'

const BASE = 'https://txdenton.vercel.app/api/relay'

function params(url: string): URLSearchParams {
  return new URL(url).searchParams
}

describe('relayUrl', () => {
  it('action=transit 을 한 번만 붙인다', () => {
    const url = relayUrl(BASE, { op: 'search', q: '강남역' })
    expect(params(url).get('action')).toBe('transit')
    expect(params(url).get('op')).toBe('search')
    expect(params(url).get('q')).toBe('강남역')
    expect(url.indexOf('action=transit')).toBe(url.lastIndexOf('action=transit'))
  })

  it('이미 action 이 있으면 그대로 둔다', () => {
    const url = relayUrl('https://example.com/api/relay?action=location', { token: 'abcdef' })
    expect(params(url).get('action')).toBe('location')
    expect(params(url).get('token')).toBe('abcdef')
  })

  it('빈 값은 붙이지 않는다', () => {
    const url = relayUrl(BASE, { op: 'arrive', arsId: '', stId: undefined, name: null })
    expect(params(url).get('arsId')).toBeNull()
    expect(params(url).get('stId')).toBeNull()
  })

  it('주소가 이상하면 빈 글자', () => {
    expect(relayUrl('   ', { op: 'search' })).toContain('txdenton.vercel.app')
    expect(relayUrl('not a url', { op: 'search' })).toBe('')
  })
})

describe('searchUrl / nearUrl', () => {
  it('검색은 위치가 있으면 함께 보낸다', () => {
    const url = searchUrl(BASE, ' 서울역 ', { lat: 37.5547, lon: 126.9707 })
    expect(params(url).get('q')).toBe('서울역')
    expect(params(url).get('lat')).toBe('37.55470')
    expect(params(url).get('lon')).toBe('126.97070')
  })

  it('주변은 반경을 정수로', () => {
    const url = nearUrl(BASE, { lat: 37.4979, lon: 127.0276 }, 500.4)
    expect(params(url).get('op')).toBe('near')
    expect(params(url).get('radius')).toBe('500')
  })
})

describe('arriveUrl', () => {
  it('지하철은 역 이름으로 묻는다', () => {
    const url = arriveUrl(BASE, { id: 'RS_ACC1_S-1-0222', kind: 'subway', name: '강남' })
    expect(params(url).get('kind')).toBe('subway')
    expect(params(url).get('station')).toBe('강남')
  })

  it('서울 버스는 저장된 ARS 번호와 정류소 ID 를 함께 보낸다', () => {
    const url = arriveUrl(BASE, {
      id: 'BS_1100_121000262',
      kind: 'bus',
      name: '강남역8번출구',
      arsId: '22339',
      stId: '121000262',
    })
    expect(params(url).get('arsId')).toBe('22339')
    expect(params(url).get('stId')).toBe('121000262')
  })

  it('ARS 번호가 없으면 지금 위치를 보내 중계가 찾게 한다', () => {
    const url = arriveUrl(
      BASE,
      { id: 'BS_1100_121900088', kind: 'bus', name: '강남역9번출구' },
      { lat: 37.4979, lon: 127.0276 },
    )
    expect(params(url).get('arsId')).toBeNull()
    expect(params(url).get('lat')).toBe('37.49790')
    expect(params(url).get('stId')).toBeNull()
  })

  it('지방 버스는 도시 코드·정류소 ID', () => {
    const url = arriveUrl(BASE, {
      id: 'BS_TAGO_BSB509950000',
      kind: 'bus',
      name: '부산역',
      cityCode: 21,
      nodeId: 'BSB509950000',
    })
    expect(params(url).get('cityCode')).toBe('21')
    expect(params(url).get('nodeId')).toBe('BSB509950000')
  })

  it('즐겨찾기의 좌표가 지금 위치보다 우선', () => {
    const url = arriveUrl(
      BASE,
      { id: 'BS_1100_1', kind: 'bus', name: 'x', lat: 35.1, lon: 129.0 },
      { lat: 37.5, lon: 127.0 },
    )
    expect(params(url).get('lat')).toBe('35.10000')
  })

  it('사용자 TAGO 키는 key 로만 붙는다', () => {
    const url = arriveUrl(BASE, { id: 'BS_TAGO_BSB1', kind: 'bus', name: 'x', cityCode: 21, nodeId: 'BSB1' }, null, 'MYKEY')
    expect(params(url).get('key')).toBe('MYKEY')
  })
})

describe('requestTransit', () => {
  it('200 이면 json 을 준다', async () => {
    const fake = (async () =>
      new Response(JSON.stringify({ ok: true, arrivals: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })) as unknown as typeof fetch
    const res = await requestTransit('https://example.com', fake)
    expect(res.ok).toBe(true)
    expect((res.json as { ok: boolean }).ok).toBe(true)
  })

  it('502 는 사람이 읽을 수 있는 말로', async () => {
    const fake = (async () => new Response('{}', { status: 502 })) as unknown as typeof fetch
    const res = await requestTransit('https://example.com', fake)
    expect(res.ok).toBe(false)
    expect(res.failure).toContain('실시간 도착 정보를 받지 못했어요')
  })

  it('중계가 준 message 를 그대로 쓴다', async () => {
    const fake = (async () =>
      new Response(JSON.stringify({ ok: false, message: '이 정류소의 ARS 번호를 찾지 못했습니다.' }), {
        status: 404,
      })) as unknown as typeof fetch
    const res = await requestTransit('https://example.com', fake)
    expect(res.failure).toContain('ARS 번호')
  })

  it('네트워크가 끊기면 그 사실을', async () => {
    const fake = (async () => {
      throw new Error('offline')
    }) as unknown as typeof fetch
    const res = await requestTransit('https://example.com', fake)
    expect(res.ok).toBe(false)
    expect(res.failure).toContain('중계에 닿지 못했습니다')
  })

  it('주소가 비면 부르지 않는다', async () => {
    const res = await requestTransit('')
    expect(res.ok).toBe(false)
    expect(res.failure).toContain('중계 주소')
  })
})
