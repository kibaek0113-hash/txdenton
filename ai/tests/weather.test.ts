import { beforeEach, describe, expect, it } from 'vitest'
import {
  DEFAULT_CITY,
  GEOCODE_URL,
  WeatherError,
  clearWeatherCache,
  fetchWeather,
  findPlace,
  guessCity,
  isWetCode,
  knownCity,
  lookupWeather,
  parseWeatherQuery,
  rainingNow,
  shortPlaceName,
  weatherAnswer,
  weatherCodeLabel,
} from '../src/weather'

type Handler = (url: string, init?: RequestInit) => Response | Promise<Response>

function makeFetch(handler: Handler) {
  const calls: { url: string; init?: RequestInit }[] = []
  const fn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    calls.push({ url, init })
    return handler(url, init)
  }) as typeof fetch
  return { fn, calls }
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

/** The geocoder's answer for Da Nang, trimmed to the fields the app reads. */
const GEO_DA_NANG = {
  results: [
    {
      id: 1583992,
      name: '다낭',
      latitude: 16.06778,
      longitude: 108.22083,
      timezone: 'Asia/Ho_Chi_Minh',
      country: '베트남',
      admin1: 'Da Nang City',
    },
  ],
}

/** The forecast for Da Nang on 2026-12-13 09:15, as the live API returned it. */
const FORECAST = {
  latitude: 16.063269,
  longitude: 108.23864,
  timezone: 'Asia/Ho_Chi_Minh',
  current: {
    time: '2026-12-13T09:15',
    temperature_2m: 27.5,
    relative_humidity_2m: 80,
    apparent_temperature: 32.8,
    is_day: 1,
    precipitation: 0,
    weather_code: 1,
    wind_speed_10m: 3.8,
  },
  daily: {
    time: ['2026-12-13', '2026-12-14', '2026-12-15'],
    weather_code: [51, 80, 53],
    temperature_2m_max: [29.6, 27.9, 28.0],
    temperature_2m_min: [24.1, 23.8, 24.6],
    precipitation_probability_max: [29, 71, 75],
    precipitation_sum: [0.4, 5.2, 4.5],
  },
}

function openMeteo(geo: unknown = GEO_DA_NANG, forecast: unknown = FORECAST): Handler {
  return (url) => {
    if (url.startsWith(GEOCODE_URL)) return json(geo)
    if (url.includes('api.open-meteo.com/v1/forecast')) return json(forecast)
    return json({ error: 'unexpected url' }, 404)
  }
}

beforeEach(() => clearWeatherCache())

describe('reading the question', () => {
  it('finds the weather question and the place', () => {
    expect(parseWeatherQuery('다낭 날씨 어때?')).toMatchObject({ label: '다낭', query: 'Da Nang', day: 'today' })
    expect(parseWeatherQuery('내일 다낭 날씨 알려줘')).toMatchObject({ label: '다낭', day: 'tomorrow' })
    expect(parseWeatherQuery('모레 서울 비 와?')).toMatchObject({ label: '서울', day: 'dayAfter' })
    expect(parseWeatherQuery('부산 날씨 어때')).toMatchObject({ label: '부산' })
  })

  it('hears the spellings speech recognition actually produces', () => {
    // Whisper wrote "단항" for "다낭" on a short Bluetooth recording; the
    // geocoder has never heard of "단항".
    expect(parseWeatherQuery('단항 날씨 어때?')).toMatchObject({ label: '다낭', query: 'Da Nang' })
    expect(parseWeatherQuery('다농 날씨')).toMatchObject({ label: '다낭' })
    expect(parseWeatherQuery('호찌민 날씨')).toMatchObject({ label: '호치민', query: 'Ho Chi Minh City' })
    expect(parseWeatherQuery('하노이 기온')).toMatchObject({ label: '하노이' })
    expect(parseWeatherQuery('제주도 날씨')).toMatchObject({ label: '제주' })
    expect(parseWeatherQuery('Da Nang weather')).toMatchObject({ label: '다낭' })
  })

  it('falls back to where the wearer is staying when no place is said', () => {
    expect(parseWeatherQuery('오늘 날씨 어때?')).toMatchObject({ ...DEFAULT_CITY, day: 'today' })
    expect(parseWeatherQuery('내일 비 와?')).toMatchObject({ ...DEFAULT_CITY, day: 'tomorrow' })
    expect(parseWeatherQuery('우산 필요해?')).toMatchObject({ ...DEFAULT_CITY })
  })

  it('hears the rest of the spellings Whisper writes for 다낭 (1.0.5)', () => {
    // "오늘 단학 날씨 어때" arrived from Whisper on 2026-12-13 and went to Groq
    // because nothing knew "단학"; every one of these is the wearer's 다낭.
    expect(parseWeatherQuery('오늘 단학 날씨 어때')).toMatchObject({ label: '다낭', query: 'Da Nang', day: 'today' })
    for (const heard of ['단학', '단안', '단낭', '다낙', '다난', '단앙']) {
      expect(parseWeatherQuery(`${heard} 날씨 어때`)).toMatchObject({ label: '다낭', query: 'Da Nang' })
    }
  })

  it('takes a city the dictionary does not hold from the sentence', () => {
    expect(parseWeatherQuery('달랏 날씨 어때')).toMatchObject({ label: '달랏' })
    expect(guessCity('다낭 날씨')).toBe('다낭')
    expect(guessCity('날씨 어때')).toBe('')
  })

  it('is not a weather question just because of a word that looks like one', () => {
    for (const q of [
      '모나리자 누가 그렸어?',
      '비행기 표 얼마야?',
      '다낭 비자 필요해?',
      '이 식당 문 여는 시간 알려 줘',
      '호텔 비교해 줘',
      '눈썹 문신 잘하는 데',
    ]) {
      expect(parseWeatherQuery(q)).toBeNull()
    }
  })

  it('leaves air quality and typhoons to the model', () => {
    for (const q of ['오늘 미세먼지 어때?', '다낭 태풍 와?', '황사 심해?']) {
      expect(parseWeatherQuery(q)).toBeNull()
    }
  })
})

describe('looking it up', () => {
  it('geocodes the place and reads current conditions and three days', async () => {
    const { fn, calls } = makeFetch(openMeteo())
    const w = await lookupWeather(parseWeatherQuery('다낭 날씨')!, fn)

    expect(calls[0].url).toContain('name=Da%20Nang')
    expect(calls[0].url).toContain('language=ko')
    expect(calls[1].url).toContain('latitude=16.06778')
    expect(calls[1].url).toContain('longitude=108.22083')
    expect(calls[1].url).toContain('timezone=auto')

    expect(w.place.name).toBe('다낭')
    expect(w.tempC).toBe(28)
    expect(w.feelsC).toBe(33)
    expect(w.humidity).toBe(80)
    expect(w.windKmh).toBe(4)
    expect(w.observedAt).toBe('2026-12-13T09:15')
    expect(w.days.map((d) => [d.minC, d.maxC, d.rain])).toEqual([
      [24, 30, 29],
      [24, 28, 71],
      [25, 28, 75],
    ])
  })

  it('says so when the geocoder knows no such place', async () => {
    const { fn } = makeFetch(() => json({ generationtime_ms: 0.1 }))
    await expect(findPlace('단항', '단항', fn)).rejects.toBeInstanceOf(WeatherError)
    // The error says the geocoder answered and knows no such place, which is
    // what lets a guessed word fall back to where the wearer is staying.
    await expect(findPlace('단항', '단항', fn)).rejects.toMatchObject({ missing: true })
  })

  it('answers about the home city when the geocoder knows no such word (1.0.5)', async () => {
    const { fn, calls } = makeFetch((url) => {
      if (!url.startsWith(GEOCODE_URL)) return json(FORECAST)
      return url.includes('name=Gwangju') ? json(GEO_DA_NANG) : json({ generationtime_ms: 0.1 })
    })
    const query = parseWeatherQuery('오늘 단하 날씨 어때')!
    expect(query).toMatchObject({ label: '단하', query: '단하', guessed: true })

    const w = await lookupWeather(query, fn)

    // "단하" was asked of the geocoder once, came back empty, and the look-up then
    // went to the last-resort city (광주 since 1.4.3) instead of failing into a
    // model with no forecast.
    expect(calls[0].url).toContain(`name=${encodeURIComponent('단하')}`)
    expect(calls[1].url).toContain('name=Gwangju')
    expect(calls[2].url).toContain('api.open-meteo.com/v1/forecast')
    expect(w.place.name).toBe('광주')
    expect(w.tempC).toBe(28)
  })

  it('never quietly swaps a city the wearer actually named', async () => {
    const { fn, calls } = makeFetch(() => json({ generationtime_ms: 0.1 }))
    await expect(lookupWeather(parseWeatherQuery('달랏 날씨')!, fn)).rejects.toBeInstanceOf(WeatherError)
    expect(calls).toHaveLength(1)
  })

  it('keeps a failed geocoder request a failure, not a place', async () => {
    const { fn, calls } = makeFetch(() => json({ error: true }, 500))
    await expect(lookupWeather(parseWeatherQuery('오늘 단하 날씨')!, fn)).rejects.toBeInstanceOf(WeatherError)
    expect(calls).toHaveLength(1)
  })

  it('says so when the forecast is empty', async () => {
    const place = { name: '다낭', lat: 16, lon: 108, timezone: 'Asia/Ho_Chi_Minh' }
    const { fn } = makeFetch(() => json({ current: {} }))
    await expect(fetchWeather(place, fn)).rejects.toBeInstanceOf(WeatherError)
  })

  it('turns an HTTP failure into a weather error a caller can catch', async () => {
    const place = { name: '다낭', lat: 16, lon: 108, timezone: 'Asia/Ho_Chi_Minh' }
    const { fn } = makeFetch(() => json({ error: true }, 503))
    await expect(fetchWeather(place, fn)).rejects.toBeInstanceOf(WeatherError)
  })

  it('reuses a fresh lookup instead of asking twice', async () => {
    const { fn, calls } = makeFetch(openMeteo())
    const query = parseWeatherQuery('다낭 날씨')!
    await lookupWeather(query, fn, 1_000)
    await lookupWeather(query, fn, 2_000)
    expect(calls).toHaveLength(2)
    // Ten minutes later it is worth asking again.
    await lookupWeather(query, fn, 1_000 + 11 * 60 * 1000)
    expect(calls).toHaveLength(4)
  })
})

describe('the answer', () => {
  async function answerFor(question: string) {
    const { fn } = makeFetch(openMeteo())
    const query = parseWeatherQuery(question)!
    return weatherAnswer(await lookupWeather(query, fn), query)
  }

  it('leads with the temperature now, and keeps the lens lines short', async () => {
    const a = await answerFor('다낭 날씨 어때?')
    expect(a.headline).toBe('다낭 지금 28도, 대체로 맑음')
    expect(a.lines).toEqual([
      '지금 28도 · 체감 33도',
      '오늘 24~30도 · 비 29%',
      '습도 80% · 바람 4km/h',
      '내일 24~28도 · 비 71%',
    ])
    expect(a.lines.length).toBeLessThanOrEqual(5)
    for (const line of a.lines) expect([...line].length).toBeLessThanOrEqual(34)
  })

  it('speaks a plain answer that always has the numbers', async () => {
    const a = await answerFor('다낭 날씨 어때?')
    expect(a.detail).toContain('체감은 33도라 조금 더 덥게 느껴져요')
    expect(a.detail).toContain('오늘은 24도에서 30도까지 오르는데')
    expect(a.detail).toContain('비 올 확률은 29%예요')
    expect(a.detail).toContain('내일은 24~28도이고')
    expect(a.detail).toContain('우산 하나 꼭 챙기세요')
    // Three or four spoken sentences, and never the old refusal.
    expect(a.detail.split(/(?<=[.!?])\s+/).length).toBeGreaterThanOrEqual(2)
    expect(a.detail).not.toMatch(/확인할 수 없/)
  })

  it('leads with tomorrow when tomorrow was the question', async () => {
    const a = await answerFor('내일 다낭 비 와?')
    expect(a.headline).toBe('다낭 내일 24~28도, 약한 소나기')
    expect(a.lines[0]).toBe('내일 24~28도 · 약한 소나기')
    expect(a.lines[1]).toBe('비 올 확률 71% · 5.2mm')
    expect(a.detail).toContain('내일은 24도에서 28도까지이고')
    expect(a.detail).toContain('오늘은 24도에서 30도까지 오르고')
  })

  it('leads with the day after tomorrow when that was asked', async () => {
    const a = await answerFor('모레 다낭 날씨')
    expect(a.headline).toContain('모레')
    expect(a.headline).toContain('다낭')
    expect(a.detail).toContain('모레는')
  })

  it('never sounds like a manual or a phone menu', async () => {
    for (const q of ['다낭 날씨', '내일 다낭 비 와?', '모레 다낭 날씨', '부산 날씨']) {
      const a = await answerFor(q)
      const all = [a.headline, ...a.lines, a.detail].join(' ')
      expect(all).not.toMatch(/습니다|합니다|입니다|하시기 바랍니다|확인하세요|안내드립니다|제공됩니다|문의해 주세요/)
      // The spoken part ends with the tip, not with an offer of more help.
      expect(a.detail).not.toMatch(/더 궁금|도움이 필요|말씀해 주세요/)
      expect(a.detail).toMatch(/(좋아요|챙기세요|드세요|예요)[.!?]?$/)
    }
  })

  it('answers in Korean words, with no data or API talk on the lens', async () => {
    const a = await answerFor('다낭 날씨')
    const all = [a.headline, ...a.lines, a.detail].join(' ')
    expect(all).not.toMatch(/open-meteo|api|http|WMO|undefined|NaN/i)
  })

  it('says whether the sky is wet right now', async () => {
    const { fn } = makeFetch(openMeteo(GEO_DA_NANG, { ...FORECAST, current: { ...FORECAST.current, weather_code: 65, precipitation: 2.4 } }))
    const w = await lookupWeather(parseWeatherQuery('다낭 비 와?')!, fn)
    expect(rainingNow(w)).toBe(true)
    expect(isWetCode(0)).toBe(false)
    expect(isWetCode(95)).toBe(true)
  })

  it('has Korean words for the codes Open-Meteo sends', () => {
    expect(weatherCodeLabel(0).short).toBe('맑음')
    expect(weatherCodeLabel(3).short).toBe('흐림')
    expect(weatherCodeLabel(63).spoken).toBe('비가 내려요')
    expect(weatherCodeLabel(95).short).toBe('천둥번개')
    expect(weatherCodeLabel(1234).short).toBe('날씨')
  })
})

describe('a place the wearer named', () => {
  it('matches the dictionary case- and space-insensitively', () => {
    expect(knownCity('DaNang')).toMatchObject({ label: '다낭' })
    expect(knownCity('ho chi minh')).toMatchObject({ label: '호치민' })
    expect(knownCity('오늘 뭐 먹지')).toBeNull()
  })

  it('reads a map’s accented spelling as the city the wearer says (1.4.3)', () => {
    // The reverse geocoder writes "Đà Nẵng Mỹ Khê"; the wearer says 다낭.
    expect(knownCity('Đà Nẵng Mỹ Khê')).toMatchObject({ label: '다낭' })
    expect(knownCity('Đà Lạt')).toMatchObject({ label: '달랏' })
  })
})

describe('the place name a lens line holds (1.4.3)', () => {
  it('keeps the city, drops the neighbourhood and the administrative word', () => {
    expect(shortPlaceName('광주광역시 서구 치평동')).toBe('광주')
    expect(shortPlaceName('서울특별시 강남구 역삼동')).toBe('서울')
    expect(shortPlaceName('전주시 완산구')).toBe('전주')
    expect(shortPlaceName('Đà Nẵng Mỹ Khê')).toBe('다낭')
    expect(shortPlaceName('Lisbon Santa Maria Maior')).toBe('Lisbon')
  })

  it('has nothing to say about no label', () => {
    expect(shortPlaceName('')).toBe('')
    expect(shortPlaceName(null)).toBe('')
  })

  it('moved the last-resort city from the trip to home', () => {
    expect(DEFAULT_CITY).toEqual({ label: '광주', query: 'Gwangju' })
  })
})

describe('the weather where the wearer is standing (1.1.2)', () => {
  const HERE = { lat: 16.0544, lon: 108.2472, label: '다낭 미케비치' }

  it('answers "여기 날씨" at the phone’s coordinates, not the city centre', () => {
    const query = parseWeatherQuery('여기 날씨 어때?', HERE)
    expect(query).toMatchObject({ label: '다낭 미케비치', day: 'today' })
    expect(query?.coords).toEqual({ lat: 16.0544, lon: 108.2472 })
  })

  it('keeps a city the wearer named, whatever the phone says', () => {
    const query = parseWeatherQuery('하노이 날씨', HERE)
    expect(query).toMatchObject({ label: '하노이', query: 'Hanoi' })
    expect(query?.coords).toBeUndefined()
  })

  it('falls back to where they are staying when the phone says nothing', () => {
    expect(parseWeatherQuery('오늘 날씨')).toMatchObject({ label: DEFAULT_CITY.label })
  })

  it('skips the geocoder and asks the forecast at the coordinates', async () => {
    clearWeatherCache()
    const { fn, calls } = makeFetch((url) =>
      url.startsWith(GEOCODE_URL) ? json(GEO_DA_NANG) : json(FORECAST),
    )
    const w = await lookupWeather(parseWeatherQuery('여기 날씨', HERE)!, fn)
    expect(calls.some((c) => c.url.startsWith(GEOCODE_URL))).toBe(false)
    const forecast = calls.find((c) => c.url.includes('/v1/forecast'))
    expect(forecast?.url).toContain('latitude=16.0544')
    expect(forecast?.url).toContain('longitude=108.2472')
    expect(weatherAnswer(w, parseWeatherQuery('여기 날씨', HERE)!).headline).toContain('다낭 미케비치')
  })
})
