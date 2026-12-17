// 📈 The network side of the dashboard: the request the relay answers, the
// snapshot the app keeps, and the weather header's lookup — all with a stubbed
// fetch, so no test depends on Yahoo being up.

import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  QUOTE_TTL_MS,
  QuoteBoard,
  fetchQuotes,
  loadDashboardWeather,
  parseQuoteResponse,
  quoteUrl,
} from '../src/dashboard'
import { parseStocks } from '../src/stocks'
import { clearWeatherCache } from '../src/weather'

const RELAY = 'https://txdenton.vercel.app/api/relay'
const ENTRIES = parseStocks('삼성전자(005930.KS)@56000\nHLB(028300.KQ)\n엔비디아(NVDA)@135.5\n코스피(^KS11)')

const PAYLOAD = {
  ok: true,
  quotes: [
    {
      symbol: '005930.KS',
      label: '삼성전자',
      name: 'Samsung Electronics Co., Ltd.',
      currency: 'KRW',
      price: 55200,
      change: -700,
      changePercent: -1.25,
      marketTime: '2026-12-13T02:30:00.000Z',
      ok: true,
    },
    { symbol: '028300.KQ', label: 'HLB', currency: 'KRW', price: 26950, changePercent: -4.26, ok: true },
    { symbol: 'NVDA', label: '엔비디아', currency: 'USD', price: 135.2, changePercent: -1.82, ok: true },
    { symbol: '^KS11', label: '코스피', currency: 'KRW', price: 2480.54, changePercent: -0.7, ok: true },
  ],
  fx: { usdKrw: 1324.53, vnd100Krw: 5.09, vndKrw: 0.0509, jpy100Krw: 920.81 },
  updatedAt: '2026-12-13T04:20:00.000Z',
}

function jsonResponse(body: unknown, ok = true): Response {
  return { ok, status: ok ? 200 : 502, json: async () => body } as unknown as Response
}

describe('the quote request', () => {
  it('asks for the symbols only — a purchase price never leaves the phone', () => {
    const url = new URL(quoteUrl(RELAY, ['005930.KS', '028300.KQ', 'NVDA', '^KS11']))
    expect(url.origin + url.pathname).toBe(RELAY)
    expect(url.searchParams.get('action')).toBe('quote')
    expect(url.searchParams.get('symbols')).toBe('005930.KS,028300.KQ,NVDA,^KS11')
    // The wearer's own numbers are not in the request, in any form.
    expect(url.toString()).not.toContain('56000')
    expect(url.toString()).not.toContain('135.5')
    expect(url.toString()).not.toContain('avg')
  })

  it('builds no URL when the relay or the list is missing', () => {
    expect(quoteUrl('', ['NVDA'])).toBe('')
    expect(quoteUrl(RELAY, [])).toBe('')
    expect(quoteUrl('not a url', ['NVDA'])).toBe('')
  })
})

describe('parseQuoteResponse', () => {
  it('keeps the numbers, the Korean label and the currency', () => {
    const snapshot = parseQuoteResponse(PAYLOAD)
    expect(snapshot).not.toBeNull()
    expect(snapshot!.quotes).toHaveLength(4)
    expect(snapshot!.quotes[0]).toMatchObject({
      symbol: '005930.KS',
      label: '삼성전자',
      currency: 'KRW',
      price: 55200,
      changePercent: -1.25,
      ok: true,
    })
    expect(snapshot!.fx).toEqual({ usdKrw: 1324.53, vnd100Krw: 5.09, jpy100Krw: 920.81, vndKrw: 0.0509 })
    expect(snapshot!.updatedAt).toBe('2026-12-13T04:20:00.000Z')
  })

  it('makes a broken quote visible instead of putting undefined on the lens', () => {
    const snapshot = parseQuoteResponse({
      ok: true,
      quotes: [{ symbol: 'NVDA', ok: false, error: 'quote_unavailable', price: 999 }],
      fx: null,
      partial: true,
    })
    expect(snapshot!.quotes[0]).toMatchObject({ symbol: 'NVDA', ok: false, price: null })
    expect(snapshot!.fx).toBeNull()
    expect(snapshot!.partial).toBe(true)
  })

  it('refuses an error body, an empty list or an older relay', () => {
    expect(parseQuoteResponse({ ok: false, error: 'upstream_failed' })).toBeNull()
    expect(parseQuoteResponse({ ok: true, quotes: [] })).toBeNull()
    expect(parseQuoteResponse(null)).toBeNull()
    expect(parseQuoteResponse('<html>')).toBeNull()
  })
})

describe('fetchQuotes', () => {
  it('sends the symbols and understands the answer', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(PAYLOAD)) as unknown as typeof fetch
    const snapshot = await fetchQuotes(RELAY, ['NVDA'], fetchImpl)
    expect(snapshot.quotes).toHaveLength(4)
    const url = String((fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0])
    expect(url).toContain('action=quote')
    expect(url).toContain('symbols=NVDA')
  })

  it('throws on an HTTP error or an unreadable body', async () => {
    const down = vi.fn(async () => jsonResponse({}, false)) as unknown as typeof fetch
    await expect(fetchQuotes(RELAY, ['NVDA'], down)).rejects.toThrow('시세 서버 502')
    const junk = vi.fn(async () => jsonResponse({ nothing: true })) as unknown as typeof fetch
    await expect(fetchQuotes(RELAY, ['NVDA'], junk)).rejects.toThrow('시세 응답')
  })
})

describe('QuoteBoard', () => {
  let now: number
  const clock = () => now

  beforeEach(() => {
    now = 1_000_000
  })

  function board(fetchImpl: typeof fetch, onSnapshot?: (s: unknown) => void) {
    return new QuoteBoard({
      relayUrl: RELAY,
      entries: () => ENTRIES,
      fetchImpl,
      now: clock,
      onSnapshot: onSnapshot as never,
    })
  }

  it('asks once, then answers from the snapshot for a minute', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(PAYLOAD)) as unknown as typeof fetch
    const quoteBoard = board(fetchImpl)
    expect(quoteBoard.isStale()).toBe(true)
    await quoteBoard.refresh()
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(quoteBoard.isStale()).toBe(false)

    now += QUOTE_TTL_MS - 1000
    await quoteBoard.refresh()
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(quoteBoard.isStale()).toBe(false)

    now += 2000
    expect(quoteBoard.isStale()).toBe(true)
    await quoteBoard.refresh()
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })

  it('shares one request between two callers asking at once', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(PAYLOAD)) as unknown as typeof fetch
    const quoteBoard = board(fetchImpl)
    await Promise.all([quoteBoard.refresh(), quoteBoard.refresh(), quoteBoard.refresh()])
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('tells the phone card about every fresh answer', async () => {
    const seen: unknown[] = []
    const fetchImpl = vi.fn(async () => jsonResponse(PAYLOAD)) as unknown as typeof fetch
    const quoteBoard = board(fetchImpl, (s) => seen.push(s))
    await quoteBoard.refresh()
    expect(seen).toHaveLength(1)
    expect((seen[0] as { quotes: unknown[] }).quotes).toHaveLength(4)
  })

  it('keeps the last good numbers when the relay fails, and says why', async () => {
    let fail = false
    const fetchImpl = vi.fn(async () => {
      if (fail) throw new Error('network down')
      return jsonResponse(PAYLOAD)
    }) as unknown as typeof fetch
    const quoteBoard = board(fetchImpl)
    await quoteBoard.refresh()
    const first = quoteBoard.current
    fail = true
    now += QUOTE_TTL_MS + 1000
    expect(await quoteBoard.refresh()).toBeNull()
    expect(quoteBoard.current).toBe(first)
    expect(quoteBoard.error).toContain('network down')
  })

  it('forgets the snapshot when the list or the relay changes', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(PAYLOAD)) as unknown as typeof fetch
    const quoteBoard = board(fetchImpl)
    await quoteBoard.refresh()
    expect(quoteBoard.current).not.toBeNull()
    quoteBoard.reset()
    expect(quoteBoard.current).toBeNull()
    expect(quoteBoard.isStale()).toBe(true)
    expect(quoteBoard.error).toBe('')
  })
})

describe('loadDashboardWeather', () => {
  const geocode = {
    results: [{ name: 'Da Nang', latitude: 16.05, longitude: 108.2, timezone: 'Asia/Bangkok' }],
  }
  const forecast = {
    current: {
      time: '2026-12-13T11:00',
      temperature_2m: 28.4,
      apparent_temperature: 30,
      relative_humidity_2m: 70,
      precipitation: 0,
      weather_code: 0,
      wind_speed_10m: 8,
      is_day: 1,
    },
    daily: {
      time: ['2026-12-13', '2026-12-14', '2026-12-15'],
      weather_code: [0, 1, 2],
      temperature_2m_max: [30, 31, 30],
      temperature_2m_min: [22, 23, 22],
      precipitation_probability_max: [0, 10, 20],
      precipitation_sum: [0, 0, 0],
    },
  }

  beforeEach(() => clearWeatherCache())

  it('uses the free Open-Meteo lookup the answers already use', async () => {
    const fetchImpl = vi.fn(async (url: unknown) =>
      jsonResponse(String(url).includes('geocoding') ? geocode : forecast),
    ) as unknown as typeof fetch
    const weather = await loadDashboardWeather('다낭', fetchImpl)
    expect(weather?.place.name).toBe('다낭')
    expect(weather?.tempC).toBe(28)
    expect(weather?.code).toBe(0)
    const called = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls.map((c) => String(c[0]))
    expect(called.some((u) => u.includes('geocoding-api.open-meteo.com'))).toBe(true)
    expect(called.some((u) => u.includes('api.open-meteo.com'))).toBe(true)
  })

  it('returns nothing rather than throwing when the sky cannot be read', async () => {
    const offline = vi.fn(async () => {
      throw new Error('offline')
    }) as unknown as typeof fetch
    expect(await loadDashboardWeather('다낭', offline)).toBeNull()
  })

  it('with no city pinned, asks the forecast at the phone’s own coordinates (1.4.3)', async () => {
    const fetchImpl = vi.fn(async (url: unknown) =>
      jsonResponse(String(url).includes('geocoding') ? geocode : forecast),
    ) as unknown as typeof fetch
    const weather = await loadDashboardWeather('', fetchImpl, {
      lat: 35.1595,
      lon: 126.8526,
      label: '광주광역시 서구 치평동',
    })
    // The city the wearer calls where they are, not the neighbourhood line.
    expect(weather?.place.name).toBe('광주')
    expect(weather?.tempC).toBe(28)
    const called = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls.map((c) => String(c[0]))
    // A coordinate needs no geocoder: one forecast call, at that point.
    expect(called.some((u) => u.includes('geocoding-api.open-meteo.com'))).toBe(false)
    const forecastUrl = called.find((u) => u.includes('/v1/forecast')) ?? ''
    expect(forecastUrl).toContain('latitude=35.1595')
    expect(forecastUrl).toContain('longitude=126.8526')
  })

  it('with no city and no fix at all, falls back to the home city (1.4.3)', async () => {
    const fetchImpl = vi.fn(async (url: unknown) =>
      jsonResponse(String(url).includes('geocoding') ? geocode : forecast),
    ) as unknown as typeof fetch
    const weather = await loadDashboardWeather('', fetchImpl)
    expect(weather?.place.name).toBe('광주')
    const called = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls.map((c) => String(c[0]))
    expect(called.some((u) => u.includes('name=Gwangju'))).toBe(true)
  })

  it('keeps a city the wearer pinned, whatever the phone says', async () => {
    const fetchImpl = vi.fn(async (url: unknown) =>
      jsonResponse(String(url).includes('geocoding') ? geocode : forecast),
    ) as unknown as typeof fetch
    const weather = await loadDashboardWeather('부산', fetchImpl, { lat: 35.1595, lon: 126.8526 })
    expect(weather?.place.name).toBe('부산')
    const called = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls.map((c) => String(c[0]))
    // The dictionary's own spelling goes to the geocoder, not the phone's fix.
    expect(called.some((u) => u.includes('name=Busan'))).toBe(true)
    expect(called.some((u) => u.includes('latitude=35.1595'))).toBe(false)
  })
})
