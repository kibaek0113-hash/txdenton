// 앱 설정 — 중계 주소 · 자동 갱신 주기 · 위치 중계 토큰.
//
// 중계는 Even AI Voice / Even Navi 와 같은 Vercel 함수(txdenton)다. 앱은 중계만
// 부르고, 중계가 서울 버스(m.bus.go.kr) · 수도권 지하철(서울 열린데이터광장) ·
// 지방 버스(TAGO)를 대신 읽어 온다(CORS 때문에 앱이 직접 부를 수 없다).

import { SETTINGS_KEY } from './favorites'

export const DEFAULT_RELAY_URL = 'https://txdenton.vercel.app/api/relay'
/** 자동 갱신 주기 후보(초). 안경에서 두 번 톡으로 20 → 25 → 30 → 끔. */
export const AUTO_STEPS = [20, 25, 30] as const
export type AutoSeconds = (typeof AUTO_STEPS)[number]

export interface Settings {
  relayUrl: string
  /** 자동 갱신이 켜져 있는가. */
  auto: boolean
  /** 자동 갱신 주기(초). */
  autoSeconds: AutoSeconds
  /** MacroDroid 가 밀어 넣은 위치를 읽을 때 쓰는 토큰(없으면 폰 GPS 만). */
  locationToken: string
  /** 공공데이터포털 TAGO 인증키(선택) — 지방 버스를 중계 없이 직접 물을 때. */
  dataKey: string
}

export const DEFAULT_SETTINGS: Settings = {
  relayUrl: DEFAULT_RELAY_URL,
  auto: true,
  autoSeconds: 25,
  locationToken: '',
  dataKey: '',
}

function cleanUrl(value: unknown): string {
  const raw = String(value ?? '').trim()
  if (!raw) return DEFAULT_RELAY_URL
  try {
    const url = new URL(raw)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return DEFAULT_RELAY_URL
    return url.toString()
  } catch {
    return DEFAULT_RELAY_URL
  }
}

export function parseSettings(raw: string | null | undefined): Settings {
  if (!raw) return { ...DEFAULT_SETTINGS }
  try {
    const o = JSON.parse(raw) as Record<string, unknown>
    const step = Number(o.autoSeconds)
    const autoSeconds = (AUTO_STEPS as readonly number[]).includes(step) ? (step as AutoSeconds) : DEFAULT_SETTINGS.autoSeconds
    return {
      relayUrl: cleanUrl(o.relayUrl),
      auto: o.auto === undefined ? DEFAULT_SETTINGS.auto : o.auto === true,
      autoSeconds,
      locationToken: String(o.locationToken ?? '').trim().slice(0, 200),
      dataKey: String(o.dataKey ?? '').trim().slice(0, 200),
    }
  } catch {
    return { ...DEFAULT_SETTINGS }
  }
}

/** 자동 갱신 주기를 다음 값으로(20 → 25 → 30 → 끔 → 20). */
export function nextAuto(auto: boolean, seconds: AutoSeconds): { auto: boolean; autoSeconds: AutoSeconds } {
  if (!auto) return { auto: true, autoSeconds: AUTO_STEPS[0] }
  const at = AUTO_STEPS.indexOf(seconds)
  if (at < 0 || at === AUTO_STEPS.length - 1) return { auto: false, autoSeconds: seconds }
  return { auto: true, autoSeconds: AUTO_STEPS[at + 1] }
}

/**
 * MacroDroid 중계 주소에서 토큰만 뽑는다. 전체 URL 을 붙여넣어도 되고 토큰만 넣어도 된다.
 * 위치 주소가 아니어도 된다(토큰이 곧 방 이름).
 */
export function splitLocationInput(text: string): { relayUrl: string; token: string } | null {
  const raw = String(text ?? '').trim()
  if (!raw) return null
  if (!/^https?:\/\//i.test(raw)) {
    const token = raw.replace(/\s+/g, '')
    return token.length >= 6 ? { relayUrl: DEFAULT_RELAY_URL, token } : null
  }
  try {
    const url = new URL(raw)
    const token = (url.searchParams.get('token') || '').trim()
    if (!token) return null
    return { relayUrl: `${url.origin}${url.pathname}`, token }
  } catch {
    return null
  }
}

/** 위치 중계를 읽는 주소(action=location, 좌표 없이 = 저장된 값). */
export function locationUrl(relayUrl: string, token: string): string {
  const base = String(relayUrl ?? '').trim()
  if (!base || !token) return ''
  try {
    const url = new URL(base)
    url.searchParams.set('action', 'location')
    url.searchParams.set('token', token)
    return url.toString()
  } catch {
    return ''
  }
}

/** Every app of the user's shares one relay — Even AI Voice 에 넣어 둔 토큰을 그대로 쓴다. */
export const AI_APP_SETTINGS_KEY = 'even-ai-voice.settings.v1'

export function adoptAiToken(raw: string | null | undefined, base: Settings): Settings | null {
  if (!raw) return null
  try {
    const o = JSON.parse(raw) as Record<string, unknown>
    const token = String(o.locationToken ?? '').trim()
    if (token.length < 6) return null
    return { ...base, locationToken: token }
  } catch {
    return null
  }
}

export { SETTINGS_KEY }
