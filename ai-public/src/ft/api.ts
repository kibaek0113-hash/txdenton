// FastTrack Radar API — https://www.fasttrackradar.com
//
//   GET /api/arrivals?airport=DAD&date=YYYY-MM-DD     국제선 도착 항공편 (혼잡도 계산의 원천)
//   GET /api/travel-info?airport=DAD&date=YYYY-MM-DD  날씨(Open-Meteo 중계)·환율 — 선택 정보
//
// 날짜는 공항 현지 시간대의 '오늘'이어야 한다(서울에서 보는 날짜가 다를 수 있다).

import { parseArrivalsPayload, type FlightsPayload } from './congestion'

export const SITE_ORIGIN = 'https://www.fasttrackradar.com'

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

function defaultFetch(input: string, init?: RequestInit): Promise<Response> {
  const f = (globalThis as { fetch?: typeof fetch }).fetch
  if (!f) return Promise.reject(new Error('fetch is not available here'))
  return f(input, init)
}

export function airportPageUrl(code: string, lang = 'ko'): string {
  return `${SITE_ORIGIN}/airport/${encodeURIComponent(String(code).toUpperCase())}?lang=${encodeURIComponent(lang)}`
}

export function arrivalsUrl(code: string, date: string): string {
  return `${SITE_ORIGIN}/api/arrivals?airport=${encodeURIComponent(String(code).toUpperCase())}&date=${encodeURIComponent(date)}`
}

export function travelInfoUrl(code: string, date: string): string {
  return `${SITE_ORIGIN}/api/travel-info?airport=${encodeURIComponent(String(code).toUpperCase())}&date=${encodeURIComponent(date)}`
}

export function departuresUrl(code: string, date: string): string {
  return `${SITE_ORIGIN}/api/departures?airport=${encodeURIComponent(String(code).toUpperCase())}&date=${encodeURIComponent(date)}`
}

/** 공항 시간대의 오늘 날짜(YYYY-MM-DD). 시간대를 모르면 기기 현지 날짜. */
export function localDateInTz(tz: string, at: number = Date.now()): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date(at))
    const get = (t: string) => parts.find((p) => p.type === t)?.value ?? ''
    const y = get('year')
    const m = get('month')
    const d = get('day')
    if (y && m && d) return `${y}-${m}-${d}`
  } catch {
    /* 잘못된 시간대 이름 */
  }
  const d = new Date(at)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/** 공항 시간대의 지금 시각을 0~1439 분으로. */
export function localMinutesInTz(tz: string, at: number = Date.now()): number {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: tz,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(new Date(at))
    const get = (t: string) => parts.find((p) => p.type === t)?.value ?? ''
    const h = parseInt(get('hour'), 10)
    const m = parseInt(get('minute'), 10)
    if (Number.isFinite(h) && Number.isFinite(m)) return (h % 24) * 60 + m
  } catch {
    /* 잘못된 시간대 이름 */
  }
  const d = new Date(at)
  return d.getHours() * 60 + d.getMinutes()
}

async function fetchJson(url: string, f: FetchLike, timeoutMs: number): Promise<unknown> {
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null
  try {
    const resp = await f(url, {
      method: 'GET',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
      ...(ctrl ? { signal: ctrl.signal } : {}),
    })
    if (!resp || !resp.ok) throw new Error(`HTTP ${resp ? resp.status : '?'}`)
    return await resp.json()
  } finally {
    if (timer) clearTimeout(timer)
  }
}

export type ArrivalsResult = { ok: true; payload: FlightsPayload } | { ok: false; error: string }

export async function fetchArrivals(
  code: string,
  date: string,
  f: FetchLike = defaultFetch,
  timeoutMs = 9000,
): Promise<ArrivalsResult> {
  try {
    const json = await fetchJson(arrivalsUrl(code, date), f, timeoutMs)
    const payload = parseArrivalsPayload(json)
    if (!payload) return { ok: false, error: '응답 형식이 올바르지 않아요' }
    return { ok: true, payload }
  } catch (err) {
    const msg = String((err as Error)?.name === 'AbortError' ? '시간 초과' : (err as Error)?.message || err)
    return { ok: false, error: msg }
  }
}

export async function fetchDepartures(
  code: string,
  date: string,
  f: FetchLike = defaultFetch,
  timeoutMs = 9000,
): Promise<ArrivalsResult> {
  try {
    const json = await fetchJson(departuresUrl(code, date), f, timeoutMs)
    const payload = parseArrivalsPayload(json)
    if (!payload) return { ok: false, error: '응답 형식이 올바르지 않아요' }
    return { ok: true, payload }
  } catch (err) {
    const msg = String((err as Error)?.name === 'AbortError' ? '시간 초과' : (err as Error)?.message || err)
    return { ok: false, error: msg }
  }
}

export interface WeatherInfo {
  available: boolean
  date?: string
  code?: number
  tmin?: number
  tmax?: number
  unit?: string
}

export interface TravelInfo {
  weather: WeatherInfo | null
  /** USD 기준 환율표 (예: KRW 1343.9 · VND 26026) — 없으면 null */
  rates: Record<string, number> | null
  updated?: string
  fallback: boolean
  currency?: string
}

export const EMPTY_TRAVEL_INFO: TravelInfo = { weather: null, rates: null, fallback: true }

/** /api/travel-info — 날씨와 실시간 환율을 한 번에. 실패해도 null 필드로 돌려준다. */
export async function fetchTravelInfo(
  code: string,
  date: string,
  f: FetchLike = defaultFetch,
  timeoutMs = 6000,
): Promise<TravelInfo> {
  try {
    const json = (await fetchJson(travelInfoUrl(code, date), f, timeoutMs)) as Record<string, unknown>
    if (!json || typeof json !== 'object') return { ...EMPTY_TRAVEL_INFO }
    let weather: WeatherInfo | null = null
    const w = json.weather
    if (w && typeof w === 'object') {
      const o = w as Record<string, unknown>
      weather = {
        available: o.available === true,
        date: typeof o.date === 'string' ? o.date : undefined,
        code: typeof o.code === 'number' ? o.code : undefined,
        tmin: typeof o.tmin === 'number' ? o.tmin : undefined,
        tmax: typeof o.tmax === 'number' ? o.tmax : undefined,
        unit: typeof o.unit === 'string' ? o.unit : undefined,
      }
    }
    let rates: Record<string, number> | null = null
    let updated: string | undefined
    let fallback = true
    const ex = json.exchange
    if (ex && typeof ex === 'object') {
      const eo = ex as Record<string, unknown>
      if (eo.rates && typeof eo.rates === 'object') {
        const clean: Record<string, number> = {}
        for (const [k, v] of Object.entries(eo.rates as Record<string, unknown>)) {
          if (typeof v === 'number' && Number.isFinite(v) && v > 0) clean[k.toUpperCase()] = v
        }
        if (Object.keys(clean).length) rates = clean
      }
      if (typeof eo.updated === 'string') updated = eo.updated
      fallback = eo.fallback === true
    }
    return {
      weather,
      rates,
      updated,
      fallback: rates ? fallback : true,
      currency: typeof json.currency === 'string' ? json.currency : undefined,
    }
  } catch {
    return { ...EMPTY_TRAVEL_INFO }
  }
}

/** 기존 호출 호환 — 날씨만 꺼낸다. */
export async function fetchWeather(
  code: string,
  date: string,
  f: FetchLike = defaultFetch,
  timeoutMs = 6000,
): Promise<WeatherInfo | null> {
  return (await fetchTravelInfo(code, date, f, timeoutMs)).weather
}
