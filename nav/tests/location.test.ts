import { describe, expect, it } from 'vitest'
import {
  GPS_FRESH_SKIP_MS,
  LocationMonitor,
  RELAY_POLL_MS,
  fixFromPosition,
  fresher,
  isFresh,
  macroPushUrl,
  parseLocationLink,
  parseRelayFix,
  relayLocationUrl,
  type GeoFix,
  type GeolocationLike,
} from '../src/location'

const TOKEN = 'abc123def456ghi789jkl012'
const RELAY = 'https://txdenton.vercel.app/api/relay'

function relayBody(over: Record<string, unknown> = {}) {
  return {
    ok: true,
    hasLocation: true,
    lat: 16.0684,
    lon: 108.2243,
    accuracy: 12,
    updatedAt: new Date('2026-12-15T22:00:00Z').toISOString(),
    ageMs: 5000,
    ...over,
  }
}

function fakeResponse(body: unknown, ok = true) {
  return { ok, json: async () => body } as Response
}

const flush = () => new Promise((r) => setTimeout(r, 0))

describe('parseLocationLink', () => {
  it('붙여넣은 전체 주소에서 주소와 토큰을 나눈다', () => {
    const parsed = parseLocationLink(`${RELAY}?action=location&token=${TOKEN}`)
    expect(parsed).toEqual({ relayUrl: RELAY, token: TOKEN })
  })

  it('action 이 없어도 token 이 있으면 받는다', () => {
    expect(parseLocationLink(`${RELAY}?token=${TOKEN}`)?.token).toBe(TOKEN)
  })

  it('http:// 없는 주소도 받는다', () => {
    expect(parseLocationLink(`txdenton.vercel.app/api/relay?token=${TOKEN}`)?.relayUrl).toBe(RELAY)
  })

  it('토큰이 없거나 주소가 아니면 null', () => {
    expect(parseLocationLink('')).toBeNull()
    expect(parseLocationLink(`${RELAY}?action=location`)).toBeNull()
    expect(parseLocationLink('그냥 문장')).toBeNull()
  })
})

describe('relayLocationUrl / macroPushUrl', () => {
  it('읽기 URL 은 action=location&token', () => {
    const url = new URL(relayLocationUrl(RELAY, TOKEN))
    expect(url.searchParams.get('action')).toBe('location')
    expect(url.searchParams.get('token')).toBe(TOKEN)
    expect(url.searchParams.get('lat')).toBeNull()
  })

  it('MacroDroid 에 넣을 줄은 좌표 변수를 붙인다', () => {
    expect(macroPushUrl(RELAY, TOKEN)).toContain('lat=[last_loc_lat]&lon=[last_loc_long]')
  })

  it('토큰이나 주소가 없으면 빈 문자열', () => {
    expect(relayLocationUrl('', TOKEN)).toBe('')
    expect(relayLocationUrl(RELAY, '')).toBe('')
    expect(macroPushUrl('', '')).toBe('')
  })
})

describe('parseRelayFix', () => {
  const now = Date.parse('2026-12-15T22:00:10Z')

  it('저장된 위치를 좌표로 읽는다', () => {
    const fix = parseRelayFix(relayBody(), now)
    expect(fix).toMatchObject({ lat: 16.0684, lon: 108.2243, accuracy: 12, source: 'relay' })
    expect(fix!.updatedAt).toBe(Date.parse('2026-12-15T22:00:00Z'))
  })

  it('updatedAt 이 없으면 ageMs 로 나이를 계산한다', () => {
    const fix = parseRelayFix(relayBody({ updatedAt: undefined, ageMs: 30_000 }), now)
    expect(fix!.updatedAt).toBe(now - 30_000)
  })

  it('위치가 아직 없으면 null', () => {
    expect(parseRelayFix({ ok: true, hasLocation: false }, now)).toBeNull()
    expect(parseRelayFix({ ok: false }, now)).toBeNull()
    expect(parseRelayFix(null, now)).toBeNull()
  })

  it('하루가 지난 값은 없는 것으로 본다', () => {
    const old = relayBody({ updatedAt: new Date(now - 25 * 3600_000).toISOString() })
    expect(parseRelayFix(old, now)).toBeNull()
  })

  it('좌표가 이상하면 null', () => {
    expect(parseRelayFix(relayBody({ lat: 999 }), now)).toBeNull()
  })
})

describe('fixFromPosition / fresher / isFresh', () => {
  it('브라우저 위치를 GPS 좌표로', () => {
    const fix = fixFromPosition({ coords: { latitude: 16.05, longitude: 108.24, accuracy: 8.4 } }, 1000)
    expect(fix).toMatchObject({ lat: 16.05, lon: 108.24, accuracy: 8, source: 'gps', updatedAt: 1000 })
    expect(fixFromPosition({ coords: {} })).toBeNull()
  })

  it('더 새로운 쪽을 쓴다', () => {
    const gps: GeoFix = { lat: 16, lon: 108, source: 'gps', updatedAt: 100 }
    const relay: GeoFix = { lat: 16.1, lon: 108.1, source: 'relay', updatedAt: 200 }
    expect(fresher(gps, relay)?.source).toBe('relay')
    expect(fresher(relay, gps)?.source).toBe('relay')
    expect(fresher(null, gps)?.source).toBe('gps')
  })

  it('2분이 지난 좌표는 신선하지 않다', () => {
    const fix: GeoFix = { lat: 16, lon: 108, source: 'relay', updatedAt: 0 }
    expect(isFresh(fix, 60_000)).toBe(true)
    expect(isFresh(fix, 200_000)).toBe(false)
    expect(isFresh(null)).toBe(false)
  })
})

function makeTelemetry() {
  const polls: (() => void)[] = []
  const calls: string[] = []
  const delays: number[] = []
  return {
    polls,
    calls,
    delays,
    setIntervalFn: (fn: () => void, ms: number) => {
      polls.push(fn)
      delays.push(ms)
      return polls.length
    },
    clearIntervalFn: () => undefined,
  }
}

describe('LocationMonitor — MacroDroid 위치 폴백', () => {
  it('GPS 가 없으면 중계만으로 위치를 잡는다', async () => {
    const t = makeTelemetry()
    const fixes: GeoFix[] = []
    const states: string[] = []
    const monitor = new LocationMonitor({
      relayUrl: RELAY,
      token: TOKEN,
      geolocation: null,
      fetchImpl: async (url) => {
        t.calls.push(url)
        return fakeResponse(relayBody())
      },
      now: () => Date.parse('2026-12-15T22:00:10Z'),
      setIntervalFn: t.setIntervalFn,
      clearIntervalFn: t.clearIntervalFn,
      onFix: (f) => fixes.push(f),
      onRelay: (s) => states.push(s),
    })
    monitor.start()
    await flush()
    expect(t.calls[0]).toContain('action=location')
    expect(t.calls[0]).toContain(`token=${TOKEN}`)
    expect(fixes).toHaveLength(1)
    expect(fixes[0].source).toBe('relay')
    expect(states).toContain('ok')
    expect(monitor.best()?.lat).toBe(16.0684)
  })

  it('4초마다 중계를 다시 읽는다(1.1.4)', async () => {
    const t = makeTelemetry()
    let n = 0
    const monitor = new LocationMonitor({
      relayUrl: RELAY,
      token: TOKEN,
      geolocation: null,
      fetchImpl: async () => fakeResponse(relayBody({ updatedAt: new Date(Date.parse('2026-12-15T22:00:00Z') + n * 1000).toISOString() })),
      now: () => Date.parse('2026-12-15T22:00:10Z') + n * 1000,
      setIntervalFn: t.setIntervalFn,
      clearIntervalFn: t.clearIntervalFn,
      onFix: () => undefined,
    })
    monitor.start()
    await flush()
    expect(t.polls).toHaveLength(1)
    expect(t.delays).toEqual([4_000])
    expect(RELAY_POLL_MS).toBe(4_000)
    expect(GPS_FRESH_SKIP_MS).toBe(4_000)
    n = 1
    t.polls[0]()
    await flush()
  })

  it('토큰이 없으면 중계를 부르지 않고 off 로 알린다', async () => {
    const t = makeTelemetry()
    const states: string[] = []
    const monitor = new LocationMonitor({
      relayUrl: RELAY,
      token: '',
      geolocation: null,
      fetchImpl: async () => {
        throw new Error('should not be called')
      },
      setIntervalFn: t.setIntervalFn,
      clearIntervalFn: t.clearIntervalFn,
      onFix: () => undefined,
      onRelay: (s) => states.push(s),
    })
    monitor.start()
    await flush()
    expect(states).toContain('off')
  })

  it('중계가 비어 있으면 empty, 실패하면 error', async () => {
    const t = makeTelemetry()
    const states: string[] = []
    let mode: 'empty' | 'error' = 'empty'
    const monitor = new LocationMonitor({
      relayUrl: RELAY,
      token: TOKEN,
      geolocation: null,
      fetchImpl: async () =>
        mode === 'empty' ? fakeResponse({ ok: true, hasLocation: false }) : fakeResponse({}, false),
      setIntervalFn: t.setIntervalFn,
      clearIntervalFn: t.clearIntervalFn,
      onFix: () => undefined,
      onRelay: (s) => states.push(s),
    })
    monitor.start()
    await flush()
    expect(states).toContain('empty')
    mode = 'error'
    monitor.refresh()
    await flush()
    expect(states).toContain('error')
  })

  it('GPS 가 더 새로우면 GPS 를 쓴다', async () => {
    const t = makeTelemetry()
    const fixes: GeoFix[] = []
    let now = Date.parse('2026-12-15T22:00:00Z')
    const geo: GeolocationLike = {
      getCurrentPosition: (ok) => ok({ coords: { latitude: 16.05, longitude: 108.24, accuracy: 5 } }),
      watchPosition: (ok) => {
        ok({ coords: { latitude: 16.0501, longitude: 108.2401, accuracy: 5 } })
        return 7
      },
      clearWatch: () => undefined,
    }
    const monitor = new LocationMonitor({
      relayUrl: RELAY,
      token: TOKEN,
      geolocation: geo,
      fetchImpl: async () => fakeResponse(relayBody({ updatedAt: new Date(now - 60_000).toISOString() })),
      now: () => now,
      setIntervalFn: t.setIntervalFn,
      clearIntervalFn: t.clearIntervalFn,
      onFix: (f) => fixes.push(f),
    })
    monitor.start()
    await flush()
    expect(monitor.best()?.source).toBe('gps')
    expect(fixes.at(-1)?.source).toBe('gps')
    now += 1000
    // 1분 전 중계 값은 GPS 보다 오래됐다.
    expect(monitor.relayFix?.source).toBe('relay')
    expect(monitor.best()?.source).toBe('gps')
  })

  it('손으로 갱신하면 GPS 가 방금 왔어도 중계를 한 번 더 읽는다', async () => {
    const t = makeTelemetry()
    let fetches = 0
    const geo: GeolocationLike = {
      getCurrentPosition: (ok) => ok({ coords: { latitude: 16.05, longitude: 108.24 } }),
    }
    const monitor = new LocationMonitor({
      relayUrl: RELAY,
      token: TOKEN,
      geolocation: geo,
      fetchImpl: async () => {
        fetches += 1
        return fakeResponse(relayBody())
      },
      setIntervalFn: t.setIntervalFn,
      clearIntervalFn: t.clearIntervalFn,
      onFix: () => undefined,
    })
    monitor.start()
    await flush()
    const before = fetches
    monitor.refresh()
    await flush()
    expect(fetches).toBe(before + 1)
  })

  it('refresh 는 중계 응답이 끝난 뒤에야 좌표로 resolve 한다', async () => {
    const t = makeTelemetry()
    let answer: (r: Response) => void = () => undefined
    const monitor = new LocationMonitor({
      relayUrl: RELAY,
      token: TOKEN,
      geolocation: null,
      // relayBody 의 updatedAt 바로 뒤 — 실제 시계로 두면 그 날짜가 하루를 넘겨
      // "오래된 좌표"로 버려져 이 테스트가 하루 만에 깨진다.
      now: () => Date.parse('2026-12-15T22:00:05Z'),
      fetchImpl: () =>
        new Promise<Response>((resolve) => {
          answer = resolve
        }),
      setIntervalFn: t.setIntervalFn,
      clearIntervalFn: t.clearIntervalFn,
      onFix: () => undefined,
    })
    const pending = monitor.refresh()
    let settled = false
    void pending.then(() => {
      settled = true
    })
    await flush()
    // 중계가 답하기 전에는 끝나지 않는다 — 부르는 쪽이 옛 좌표로 그리면 안 된다.
    expect(settled).toBe(false)
    answer(fakeResponse(relayBody()))
    const fix = await pending
    expect(fix?.source).toBe('relay')
    expect(fix?.lat).toBe(16.0684)
  })

  it('pollRelayNow 는 GPS 가 방금 왔어도 중계를 바로 한 번 읽는다(화면 복귀)', async () => {
    const t = makeTelemetry()
    let fetches = 0
    const geo: GeolocationLike = {
      getCurrentPosition: (ok) => ok({ coords: { latitude: 16.05, longitude: 108.24 } }),
      watchPosition: (ok) => {
        ok({ coords: { latitude: 16.05, longitude: 108.24 } })
        return 1
      },
    }
    const monitor = new LocationMonitor({
      relayUrl: RELAY,
      token: TOKEN,
      geolocation: geo,
      fetchImpl: async () => {
        fetches += 1
        return fakeResponse(relayBody())
      },
      now: () => Date.parse('2026-12-15T22:00:10Z'),
      setIntervalFn: t.setIntervalFn,
      clearIntervalFn: t.clearIntervalFn,
      onFix: () => undefined,
    })
    monitor.start()
    await flush()
    const before = fetches
    await monitor.pollRelayNow()
    expect(fetches).toBe(before + 1)
  })

  it('requestGpsNow 는 GPS 한 번을 직접 묻는다', async () => {
    const t = makeTelemetry()
    let gpsCalls = 0
    const geo: GeolocationLike = {
      getCurrentPosition: (ok) => {
        gpsCalls += 1
        ok({ coords: { latitude: 16.05, longitude: 108.24 } })
      },
    }
    const monitor = new LocationMonitor({
      relayUrl: '',
      token: '',
      geolocation: geo,
      now: () => 1_000_000,
      setIntervalFn: t.setIntervalFn,
      clearIntervalFn: t.clearIntervalFn,
      onFix: () => undefined,
    })
    monitor.start()
    await flush()
    const before = gpsCalls
    monitor.requestGpsNow()
    expect(gpsCalls).toBe(before + 1)
  })

  it('같은 자리 같은 시각은 두 번 알리지 않는다', async () => {
    const t = makeTelemetry()
    const fixes: GeoFix[] = []
    const geo: GeolocationLike = {
      getCurrentPosition: (ok) => ok({ coords: { latitude: 16.05, longitude: 108.24 } }),
      watchPosition: (ok) => {
        ok({ coords: { latitude: 16.05, longitude: 108.24 } })
        ok({ coords: { latitude: 16.05, longitude: 108.24 } })
        return 1
      },
    }
    const monitor = new LocationMonitor({
      relayUrl: '',
      token: '',
      geolocation: geo,
      now: () => 1_000_000,
      setIntervalFn: t.setIntervalFn,
      clearIntervalFn: t.clearIntervalFn,
      onFix: (f) => fixes.push(f),
    })
    monitor.start()
    await flush()
    expect(fixes).toHaveLength(1)
  })
})
