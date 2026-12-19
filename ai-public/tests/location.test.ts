// 1.1.2: where the wearer is. Every function here is pure or takes its `fetch`
// and `now`, so the tests can pin a coordinate, a clock and a relay answer
// without a browser, a phone or a network.

import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  GPS_TIMEOUT_MS,
  LABEL_CACHE_MS,
  LOCATION_FRESH_MS,
  LOCATION_MAX_MS,
  NO_LOCATION_RULE,
  ageText,
  browserFix,
  clearLabelCache,
  currentLocation,
  fixFromPosition,
  formatCoordinate,
  fresher,
  isCoordinate,
  isFresh,
  labelFromAddress,
  labelKey,
  locationLine,
  locationPrompt,
  macroLocationUrl,
  makeFix,
  parseRelayFix,
  relayFix,
  relayLocationUrl,
  reverseLabel,
  tidyLabel,
  type GeoFix,
} from '../src/location'

const NOW = 1_766_000_000_000
const RELAY = 'https://txdenton.vercel.app/api/relay'
const TOKEN = 'abcdefghijklmnopqrstuvwx'

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

function fix(overrides: Partial<GeoFix> = {}): GeoFix {
  return { lat: 16.0544, lon: 108.2472, source: 'gps', updatedAt: NOW, ...overrides }
}

afterEach(() => {
  clearLabelCache()
  vi.unstubAllGlobals()
})

describe('a coordinate is only a coordinate when it is on Earth', () => {
  it('accepts real numbers inside the bounds', () => {
    expect(isCoordinate(16.0544, 108.2472)).toBe(true)
    expect(isCoordinate(-90, 180)).toBe(true)
    expect(isCoordinate(0, 0)).toBe(true)
  })

  it('rejects NaN, text, a missing half and anything off the planet', () => {
    expect(isCoordinate(NaN, 0)).toBe(false)
    expect(isCoordinate(Number('x'), 0)).toBe(false)
    expect(isCoordinate('16.05', '108.24')).toBe(false)
    expect(isCoordinate(undefined, 108)).toBe(false)
    expect(isCoordinate(90.1, 0)).toBe(false)
    expect(isCoordinate(0, -180.5)).toBe(false)
  })
})

describe('makeFix', () => {
  it('keeps the accuracy and a trimmed label', () => {
    const f = makeFix({ lat: 16.0544, lon: 108.2472, accuracy: 12.6, label: '  다낭   미케비치 ' }, 'relay', NOW)
    expect(f).toMatchObject({ lat: 16.0544, lon: 108.2472, accuracy: 13, label: '다낭 미케비치', source: 'relay' })
  })

  it('drops a bad accuracy and an empty label instead of inventing them', () => {
    const f = makeFix({ lat: 16, lon: 108, accuracy: -3, label: '   ' }, 'gps', NOW)
    expect(f).toEqual({ lat: 16, lon: 108, source: 'gps', updatedAt: NOW })
  })

  it('returns null for a position that is not usable', () => {
    expect(makeFix({ lat: 200, lon: 0 }, 'gps', NOW)).toBeNull()
  })

  it('cuts a long label to something a phone card can hold', () => {
    expect(tidyLabel('가'.repeat(60)).length).toBe(40)
  })
})

describe('the phone’s GPS', () => {
  it('turns a browser position into a fix, dated now', () => {
    const f = fixFromPosition({ coords: { latitude: 16.0611, longitude: 108.2444, accuracy: 8 } }, NOW)
    expect(f).toEqual({ lat: 16.0611, lon: 108.2444, accuracy: 8, source: 'gps', updatedAt: NOW })
  })

  it('says nothing when this screen has no geolocation (the Even app)', async () => {
    vi.stubGlobal('navigator', {})
    expect(await browserFix(50)).toBeNull()
  })

  it('reads one position with a coarse, cached request', async () => {
    const getCurrentPosition = vi.fn((ok: PositionCallback, _err?: PositionErrorCallback, opts?: PositionOptions) => {
      expect(opts).toMatchObject({ enableHighAccuracy: false, maximumAge: 180_000, timeout: GPS_TIMEOUT_MS })
      ok({ coords: { latitude: 16.05, longitude: 108.24, accuracy: 30 } } as GeolocationPosition)
    })
    vi.stubGlobal('navigator', { geolocation: { getCurrentPosition } })
    const f = await browserFix(4000, () => NOW)
    expect(f).toMatchObject({ lat: 16.05, lon: 108.24, source: 'gps', updatedAt: NOW })
    expect(getCurrentPosition).toHaveBeenCalledTimes(1)
  })

  it('treats a refusal as no location, not as an error', async () => {
    vi.stubGlobal('navigator', {
      geolocation: {
        getCurrentPosition: (_ok: PositionCallback, fail: PositionErrorCallback) =>
          fail({ code: 1, message: 'denied' } as GeolocationPositionError),
      },
    })
    expect(await browserFix(50)).toBeNull()
  })

  it('gives up quietly when the phone never answers', async () => {
    vi.stubGlobal('navigator', { geolocation: { getCurrentPosition: () => {} } })
    const started = Date.now()
    expect(await browserFix(60)).toBeNull()
    expect(Date.now() - started).toBeLessThan(2000)
  })
})

describe('the relay’s stored fix', () => {
  it('builds the URL with the action and the token', () => {
    const url = new URL(relayLocationUrl(RELAY, TOKEN))
    expect(url.pathname).toBe('/api/relay')
    expect(url.searchParams.get('action')).toBe('location')
    expect(url.searchParams.get('token')).toBe(TOKEN)
  })

  it('builds the MacroDroid line with its own location variables', () => {
    const url = macroLocationUrl(RELAY, TOKEN)
    expect(url).toContain('action=location')
    expect(url).toContain('lat=[last_loc_lat]')
    expect(url).toContain('lon=[last_loc_long]')
    expect(macroLocationUrl('', TOKEN)).toBe('')
    expect(macroLocationUrl(RELAY, '')).toBe('')
  })

  it('reads hasLocation, the coordinates, the label and the time', () => {
    const f = parseRelayFix(
      {
        ok: true,
        hasLocation: true,
        lat: 16.0611,
        lon: 108.2444,
        accuracy: 20,
        label: '미케비치',
        updatedAt: new Date(NOW - 60_000).toISOString(),
      },
      NOW,
    )
    expect(f).toMatchObject({ lat: 16.0611, lon: 108.2444, accuracy: 20, label: '미케비치', source: 'relay' })
    expect(NOW - (f?.updatedAt ?? 0)).toBe(60_000)
  })

  it('dates a fix from ageMs when no timestamp came', () => {
    const f = parseRelayFix({ ok: true, hasLocation: true, lat: 16, lon: 108, ageMs: 120_000 }, NOW)
    expect(f?.updatedAt).toBe(NOW - 120_000)
  })

  it('ignores an empty answer, a bad coordinate and a day-old fix', () => {
    expect(parseRelayFix({ ok: true, hasLocation: false }, NOW)).toBeNull()
    expect(parseRelayFix({ ok: false, error: 'missing_token' }, NOW)).toBeNull()
    expect(parseRelayFix({ ok: true, hasLocation: true, lat: 200, lon: 0 }, NOW)).toBeNull()
    expect(
      parseRelayFix(
        { ok: true, hasLocation: true, lat: 16, lon: 108, updatedAt: new Date(NOW - LOCATION_MAX_MS - 1000).toISOString() },
        NOW,
      ),
    ).toBeNull()
  })

  it('asks the relay and returns what it says', async () => {
    const calls: string[] = []
    const fetchImpl = (async (input: RequestInfo | URL) => {
      calls.push(String(input))
      return json({ ok: true, hasLocation: true, lat: 16.05, lon: 108.24, updatedAt: new Date(NOW).toISOString() })
    }) as typeof fetch
    const f = await relayFix(RELAY, TOKEN, fetchImpl, NOW)
    expect(f).toMatchObject({ lat: 16.05, lon: 108.24, source: 'relay' })
    expect(calls[0]).toContain('action=location')
  })

  it('is simply null when the relay is down, empty or misconfigured', async () => {
    const down = (async () => {
      throw new Error('network')
    }) as unknown as typeof fetch
    expect(await relayFix(RELAY, TOKEN, down, NOW)).toBeNull()
    const notOk = (async () => json({ ok: false, error: 'missing_token' }, 400)) as unknown as typeof fetch
    expect(await relayFix(RELAY, TOKEN, notOk, NOW)).toBeNull()
    const nothing = (async () => json({ ok: true, hasLocation: false })) as unknown as typeof fetch
    expect(await relayFix(RELAY, TOKEN, nothing, NOW)).toBeNull()
    expect(await relayFix('', TOKEN, down, NOW)).toBeNull()
    expect(await relayFix(RELAY, '', down, NOW)).toBeNull()
  })
})

describe('two sources, one place', () => {
  it('keeps the newer fix and the label the older one had', () => {
    const gps = fix({ updatedAt: NOW - 10_000 })
    const relay = fix({ updatedAt: NOW - 60_000, label: '미케비치', source: 'relay' })
    expect(fresher(gps, relay)).toMatchObject({ updatedAt: NOW - 10_000, label: '미케비치', source: 'gps' })
    expect(fresher(null, relay)).toBe(relay)
    expect(fresher(gps, null)).toBe(gps)
    expect(fresher(null, null)).toBeNull()
  })

  it('calls a fix fresh for six hours, not forever', () => {
    expect(isFresh(fix({ updatedAt: NOW }), NOW)).toBe(true)
    expect(isFresh(fix({ updatedAt: NOW - LOCATION_FRESH_MS }), NOW)).toBe(true)
    expect(isFresh(fix({ updatedAt: NOW - LOCATION_FRESH_MS - 1000 }), NOW)).toBe(false)
    expect(isFresh(null, NOW)).toBe(false)
  })

  it('says how old a fix is in words a person uses', () => {
    expect(ageText(5_000)).toBe('방금')
    expect(ageText(3 * 60_000)).toBe('3분 전')
    expect(ageText(2 * 3600_000)).toBe('2시간 전')
    expect(ageText(50 * 3600_000)).toBe('2일 전')
  })
})

describe('a neighbourhood name for a coordinate', () => {
  it('takes the narrowest place and its city', () => {
    expect(labelFromAddress({ suburb: 'Phước Mỹ', city: 'Đà Nẵng' })).toBe('Đà Nẵng Phước Mỹ')
    expect(labelFromAddress({ neighbourhood: '미케비치', city: 'Đà Nẵng' })).toBe('Đà Nẵng 미케비치')
    expect(labelFromAddress({ city: 'Đà Nẵng' })).toBe('Đà Nẵng')
    expect(labelFromAddress({ neighbourhood: 'Đà Nẵng', city: 'Đà Nẵng' })).toBe('Đà Nẵng')
    // What Nomination really sends for the My Khe beach road, in Korean.
    expect(labelFromAddress({ road: 'Đường Võ Nguyên Giáp', city_district: 'Phường Ngũ Hành Sơn', city: '다낭' })).toBe(
      '다낭 Ngũ Hành Sơn',
    )
    expect(labelFromAddress(null)).toBe('')
    expect(labelFromAddress({})).toBe('')
  })

  it('groups coordinates about a kilometre apart under one label', () => {
    expect(labelKey(16.0544, 108.2472)).toBe(labelKey(16.0511, 108.2479))
    expect(labelKey(16.0544, 108.2472)).not.toBe(labelKey(16.0744, 108.2472))
  })

  it('asks Nominatim once per square, in Korean', async () => {
    const calls: string[] = []
    const fetchImpl = (async (input: RequestInfo | URL) => {
      calls.push(String(input))
      return json({ address: { suburb: 'Phước Mỹ', city: 'Đà Nẵng' } })
    }) as typeof fetch
    expect(await reverseLabel(16.0544, 108.2472, fetchImpl, NOW)).toBe('Đà Nẵng Phước Mỹ')
    expect(await reverseLabel(16.0511, 108.2479, fetchImpl, NOW + 1000)).toBe('Đà Nẵng Phước Mỹ')
    expect(calls).toHaveLength(1)
    expect(calls[0]).toContain('nominatim.openstreetmap.org/reverse')
    expect(calls[0]).toContain('accept-language=ko')
    // A different square is a different lookup.
    await reverseLabel(16.2, 108.3, fetchImpl, NOW + 2000)
    expect(calls).toHaveLength(2)
    // Past the cache's life it asks again.
    await reverseLabel(16.0544, 108.2472, fetchImpl, NOW + LABEL_CACHE_MS + 1)
    expect(calls).toHaveLength(3)
  })

  it('says nothing when the lookup fails or is unreadable', async () => {
    const boom = (async () => {
      throw new Error('offline')
    }) as unknown as typeof fetch
    expect(await reverseLabel(16, 108, boom, NOW)).toBe('')
    const notOk = (async () => json({}, 403)) as unknown as typeof fetch
    expect(await reverseLabel(16, 108, notOk, NOW)).toBe('')
    const empty = (async () => json({})) as unknown as typeof fetch
    expect(await reverseLabel(16, 108, empty, NOW)).toBe('')
  })
})

describe('currentLocation', () => {
  it('uses the phone when there is no relay fix, and names the neighbourhood', async () => {
    vi.stubGlobal('navigator', {
      geolocation: {
        getCurrentPosition: (ok: PositionCallback) =>
          ok({ coords: { latitude: 16.0544, longitude: 108.2472, accuracy: 15 } } as GeolocationPosition),
      },
    })
    const fetchImpl = (async () => json({ address: { suburb: 'Phước Mỹ', city: 'Đà Nẵng' } })) as unknown as typeof fetch
    const f = await currentLocation({ relayUrl: RELAY, token: TOKEN, fetchImpl, now: NOW })
    expect(f).toMatchObject({ lat: 16.0544, lon: 108.2472, source: 'gps', label: 'Đà Nẵng Phước Mỹ' })
  })

  it('prefers a more recent relay fix over an older phone position', async () => {
    vi.stubGlobal('navigator', {
      geolocation: {
        getCurrentPosition: (ok: PositionCallback) =>
          ok({ coords: { latitude: 16.0, longitude: 108.0 } } as GeolocationPosition),
      },
    })
    const fetchImpl = (async () =>
      json({ ok: true, hasLocation: true, lat: 16.07, lon: 108.25, label: '미케비치', updatedAt: new Date(NOW + 5).toISOString() })) as unknown as typeof fetch
    const f = await currentLocation({ relayUrl: RELAY, token: TOKEN, fetchImpl, now: NOW })
    expect(f).toMatchObject({ lat: 16.07, lon: 108.25, source: 'relay', label: '미케비치' })
  })

  it('does not call Nominatim when the relay already sent a label', async () => {
    const calls: string[] = []
    const fetchImpl = (async (input: RequestInfo | URL) => {
      calls.push(String(input))
      return json({ ok: true, hasLocation: true, lat: 16.07, lon: 108.25, label: '미케비치', updatedAt: new Date(NOW).toISOString() })
    }) as unknown as typeof fetch
    vi.stubGlobal('navigator', {})
    const f = await currentLocation({ relayUrl: RELAY, token: TOKEN, fetchImpl, now: NOW })
    expect(f?.label).toBe('미케비치')
    expect(calls).toHaveLength(1)
  })

  it('returns null when neither source answers — never a guessed place', async () => {
    vi.stubGlobal('navigator', {})
    const down = (async () => {
      throw new Error('offline')
    }) as unknown as typeof fetch
    expect(await currentLocation({ relayUrl: RELAY, token: TOKEN, fetchImpl: down, now: NOW })).toBeNull()
    expect(await currentLocation({ now: NOW })).toBeNull()
  })
})

describe('what the assistant is told', () => {
  it('states the coordinates, the neighbourhood and the source as fact', () => {
    const line = locationPrompt(fix({ label: 'Đà Nẵng Phước Mỹ', updatedAt: NOW - 180_000 }), NOW)
    expect(line).toContain('16.0544, 108.2472')
    expect(line).toContain('Đà Nẵng Phước Mỹ')
    expect(line).toContain("the phone's GPS")
    expect(line).toContain('3분 전')
    expect(line).toContain('Never say you cannot see their location')
  })

  it('says where a relay fix came from', () => {
    const line = locationPrompt(fix({ source: 'relay', label: '' }), NOW)
    expect(line).toContain('MacroDroid')
    expect(line).toContain('16.0544, 108.2472')
  })

  it('has nothing to say without a fix', () => {
    expect(locationPrompt(null, NOW)).toBe('')
  })

  it('tells the model to ask for the neighbourhood when there is no fix', () => {
    expect(NO_LOCATION_RULE).toContain('Do not guess')
    // 1.4.3: no fixed trip in the rule — the example neighbourhood is plain.
    expect(NO_LOCATION_RULE).toContain('시청 근처')
    expect(NO_LOCATION_RULE).not.toContain('Da Nang')
  })

  it('formats a coordinate to four decimals', () => {
    expect(formatCoordinate(fix({ lat: 16.0544123, lon: 108.2471999 }))).toBe('16.0544, 108.2472')
  })
})

describe('the phone card’s line', () => {
  it('shows the place and how old it is', () => {
    expect(locationLine(fix({ label: '다낭 미케비치' }), NOW)).toBe('📍 다낭 미케비치 · 방금')
    expect(locationLine(fix({ label: '다낭 미케비치', updatedAt: NOW - 120_000 }), NOW)).toBe('📍 다낭 미케비치 · 2분 전')
  })

  it('falls back to the coordinates, and says when the fix is old', () => {
    expect(locationLine(fix(), NOW)).toBe('📍 16.0544, 108.2472 · 방금')
    const old = locationLine(fix({ updatedAt: NOW - 8 * 3600_000 }), NOW)
    expect(old).toContain('오래된 위치예요')
  })

  it('says what to do when there is no location at all', () => {
    expect(locationLine(null, NOW)).toContain('위치 미연결')
  })
})
