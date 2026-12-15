// 중계(?action=transit) 부르기 — 주소 만들기와 한 번의 요청.
//
// 앱은 원천(m.bus.go.kr · 서울 열린데이터광장 · TAGO)을 직접 부르지 않는다.
// 셋 다 CORS 를 열어 주지 않아 안경 앱(WebView)에서 부르면 브라우저가 막는다.
// 사용자의 Vercel 중계가 대신 읽어 정리된 JSON 을 준다.

import type { GeoPoint, StopRefLike } from './types'

export interface TransitPoint {
  lat: number
  lon: number
}

export interface RequestResult {
  ok: boolean
  status: number
  json: unknown
  /** 브라우저가 못 닿았을 때(네트워크·시간 초과). */
  failure: string
}

export const TRANSIT_TIMEOUT_MS = 12_000

function put(url: URL, key: string, value: string | number | null | undefined): void {
  if (value === null || value === undefined) return
  const text = String(value).trim()
  if (!text) return
  url.searchParams.set(key, text)
}

/** 중계 주소에 파라미터를 붙인다(이미 있는 ?action=... 는 살린다). */
export function relayUrl(base: string, params: Record<string, string | number | null | undefined>): string {
  const raw = String(base ?? '').trim() || 'https://txdenton.vercel.app/api/relay'
  try {
    const url = new URL(raw)
    if (!url.searchParams.get('action')) url.searchParams.set('action', 'transit')
    for (const [key, value] of Object.entries(params)) put(url, key, value)
    return url.toString()
  } catch {
    return ''
  }
}

export function searchUrl(base: string, query: string, at?: TransitPoint | null): string {
  return relayUrl(base, {
    op: 'search',
    q: String(query ?? '').trim(),
    lat: at ? at.lat.toFixed(5) : undefined,
    lon: at ? at.lon.toFixed(5) : undefined,
  })
}

export function nearUrl(base: string, at: TransitPoint, radius = 500): string {
  return relayUrl(base, {
    op: 'near',
    lat: at.lat.toFixed(5),
    lon: at.lon.toFixed(5),
    radius: Math.round(radius),
  })
}

/**
 * 도착 주소. 즐겨찾기에 저장된 ARS 번호가 있으면 그걸로 바로 묻고,
 * 없으면 지금 위치를 함께 보내 중계가 한 번 찾게 한다.
 */
export function arriveUrl(
  base: string,
  stop: StopRefLike,
  at?: TransitPoint | null,
  dataKey?: string,
): string {
  const name = String(stop.name ?? '').trim()
  if (stop.kind === 'subway') {
    return relayUrl(base, { op: 'arrive', kind: 'subway', station: name, id: stop.id })
  }
  return relayUrl(base, {
    op: 'arrive',
    kind: 'bus',
    id: stop.id,
    name,
    arsId: stop.arsId,
    stId: stop.stId,
    cityCode: stop.cityCode,
    nodeId: stop.nodeId,
    lat: stop.lat !== undefined ? stop.lat.toFixed(5) : at ? at.lat.toFixed(5) : undefined,
    lon: stop.lon !== undefined ? stop.lon.toFixed(5) : at ? at.lon.toFixed(5) : undefined,
    key: dataKey,
  })
}

/** 중계가 transit 액션을 아는 빌드인지 확인. */
export function healthUrl(base: string): string {
  return relayUrl(base, { action: 'health' })
}

function failureMessage(status: number, error: string): string {
  // 중계가 사람에게 할 말을 적어 보냈으면 그것을 그대로 쓴다(정류소를 못 찾음 등).
  if (error) return error
  if (status === 0) return '중계에 닿지 못했습니다(인터넷·중계 주소 확인).'
  if (status === 502) return '실시간 도착 정보를 받지 못했어요. 잠시 뒤 다시 시도해 주세요.'
  if (status === 404) return '이 정류소를 찾지 못했습니다. 다시 골라 주세요.'
  if (status === 400) return '요청이 올바르지 않습니다. 정류장을 다시 골라 주세요.'
  return `중계가 ${status} 로 답했습니다.`
}

/** 한 번의 요청. 예외를 던지지 않고 결과로 알려 준다(안경 화면이 멈추지 않게). */
export async function requestTransit(
  target: string,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = TRANSIT_TIMEOUT_MS,
): Promise<RequestResult> {
  if (!target) return { ok: false, status: 0, json: null, failure: '중계 주소가 올바르지 않습니다.' }
  const controller = typeof AbortController === 'function' ? new AbortController() : undefined
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : undefined
  try {
    const res = await fetchImpl(target, {
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      ...(controller ? { signal: controller.signal } : {}),
    })
    let json: unknown = null
    try {
      json = await res.json()
    } catch {
      json = null
    }
    if (!res.ok) {
      const body = json && typeof json === 'object' ? (json as Record<string, unknown>) : {}
      const text = typeof body.message === 'string' ? body.message : ''
      return { ok: false, status: res.status, json, failure: failureMessage(res.status, text) }
    }
    if (!json || typeof json !== 'object') {
      return { ok: false, status: res.status, json: null, failure: '중계가 빈 답을 보냈습니다.' }
    }
    return { ok: true, status: res.status, json, failure: '' }
  } catch {
    return { ok: false, status: 0, json: null, failure: failureMessage(0, '') }
  } finally {
    if (timer) clearTimeout(timer)
  }
}

export type { GeoPoint }
