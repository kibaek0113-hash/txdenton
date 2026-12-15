import { describe, expect, it, vi } from 'vitest'
import {
  PositionTracker,
  fixFromPosition,
  fresher,
  isFresh,
  parseRelayFix,
  type GeolocationLike,
} from '../src/location'

const T0 = Date.parse('2026-12-16T01:00:00.000Z')

describe('parseRelayFix', () => {
  it('저장된 위치를 읽는다', () => {
    const fix = parseRelayFix(
      { ok: true, hasLocation: true, lat: 37.4979, lon: 127.0276, updatedAt: '2026-12-16T00:59:30.000Z', accuracy: 12.4 },
      T0,
    )
    expect(fix?.source).toBe('relay')
    expect(fix?.accuracy).toBe(12)
    expect(fix?.updatedAt).toBe(Date.parse('2026-12-16T00:59:30.000Z'))
  })

  it('위치가 없다고 하면 null', () => {
    expect(parseRelayFix({ ok: true, hasLocation: false }, T0)).toBeNull()
    expect(parseRelayFix({ ok: false }, T0)).toBeNull()
    expect(parseRelayFix(null, T0)).toBeNull()
  })

  it('하루가 지난 값은 없는 것으로 본다', () => {
    const old = new Date(T0 - 25 * 3600 * 1000).toISOString()
    expect(parseRelayFix({ ok: true, hasLocation: true, lat: 37, lon: 127, updatedAt: old }, T0)).toBeNull()
  })

  it('ageMs 로도 계산한다', () => {
    const fix = parseRelayFix({ ok: true, hasLocation: true, lat: 37, lon: 127, ageMs: 5000 }, T0)
    expect(fix?.updatedAt).toBe(T0 - 5000)
  })

  it('좌표가 0,0 이면 버린다', () => {
    expect(parseRelayFix({ ok: true, hasLocation: true, lat: 0, lon: 0 }, T0)).toBeNull()
  })
})

describe('fixFromPosition', () => {
  it('GPS 좌표를 읽는다', () => {
    const fix = fixFromPosition({ coords: { latitude: 37.5, longitude: 127.0, accuracy: 8.2 } }, T0)
    expect(fix).toEqual({ lat: 37.5, lon: 127, accuracy: 8, source: 'gps', updatedAt: T0 })
  })

  it('값이 없으면 null', () => {
    expect(fixFromPosition(null, T0)).toBeNull()
    expect(fixFromPosition({ coords: {} }, T0)).toBeNull()
  })
})

describe('fresher / isFresh', () => {
  const gps = { lat: 37.5, lon: 127, source: 'gps' as const, updatedAt: T0 }
  const relay = { lat: 37.6, lon: 127.1, source: 'relay' as const, updatedAt: T0 - 1000 }

  it('더 새로운 쪽', () => {
    expect(fresher(gps, relay)).toBe(gps)
    expect(fresher(relay, gps)).toBe(gps)
    expect(fresher(null, relay)).toBe(relay)
  })

  it('같은 시각이면 GPS', () => {
    const same = { ...relay, updatedAt: T0 }
    expect(fresher(same, gps)).toBe(gps)
  })

  it('2분이 지나면 지금 위치가 아니다', () => {
    expect(isFresh(gps, T0 + 60_000)).toBe(true)
    expect(isFresh(gps, T0 + 180_000)).toBe(false)
    expect(isFresh(null)).toBe(false)
  })
})

describe('PositionTracker', () => {
  function makeGeo(lat: number, lon: number): GeolocationLike {
    return {
      getCurrentPosition: (ok) => ok({ coords: { latitude: lat, longitude: lon, accuracy: 10 } }),
      watchPosition: () => 1,
      clearWatch: () => undefined,
    }
  }

  it('GPS 가 오면 그 좌표를 알린다', async () => {
    const seen: number[] = []
    const tracker = new PositionTracker({
      relayUrl: 'https://relay.example/api/relay',
      token: '',
      geolocation: makeGeo(37.5, 127.0),
      now: () => T0,
      setIntervalFn: () => 1,
      clearIntervalFn: () => undefined,
      onFix: (fix) => seen.push(fix.lat),
      onRelay: (state) => {
        if (state !== 'off') throw new Error('토큰이 없으면 off 여야 한다')
      },
    })
    tracker.start()
    tracker.stop()
    expect(seen).toEqual([37.5])
  })

  it('GPS 가 막혀도 중계 위치로 채운다', async () => {
    const fetchImpl = vi.fn(async () =>
      new Response(
        JSON.stringify({ ok: true, hasLocation: true, lat: 35.1, lon: 129.0, updatedAt: new Date(T0).toISOString() }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    ) as unknown as typeof fetch
    const states: string[] = []
    const fixes: number[] = []
    const tracker = new PositionTracker({
      relayUrl: 'https://relay.example/api/relay',
      token: 'abcdef12',
      geolocation: null,
      fetchImpl,
      now: () => T0,
      setIntervalFn: () => 1,
      clearIntervalFn: () => undefined,
      onFix: (fix) => fixes.push(fix.lat),
      onRelay: (state) => states.push(state),
    })
    tracker.start()
    tracker.stop()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(states).toContain('ok')
    expect(fixes).toEqual([35.1])
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })
})
