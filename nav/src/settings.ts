// 이 폰에만 저장되는 설정. 토큰·웹훅 주소는 여기에만 있고 코드·저장소에는 없다.

import { DEFAULT_RELAY_URL, parseLocationLink } from './location'
import type { RouteEngine, TravelMode } from './route'
import { normalizeWebhookUrl } from './webhook'
import { clampTtsRate, DEFAULT_TTS_RATE } from './tts'

export type GpsMode = 'auto' | 'gps' | 'relay'

export interface Settings {
  /** MacroDroid 위치 중계 주소(보통 https://txdenton.vercel.app/api/relay). */
  relayUrl: string
  /** 기기별 방 이름(24자리 토큰). */
  locationToken: string
  /** 기본 이동 수단. */
  mode: TravelMode
  /**
   * 도보 경로를 누가 계산하는가(1.1.3). 기본은 티맵 보행자 — 한국 길·골목을 안다.
   * 해외에서는 티맵이 못 알아보므로 앱이 무료 도보(OSM routed-foot)로 넘어간다.
   */
  engine: RouteEngine
  /** 이어폰 음성 안내를 쓸지. */
  voice: boolean
  /** MacroDroid TTS 웹훅('' 이면 폰 음성만). */
  ttsWebhookUrl: string
  ttsRate: number
  gpsMode: GpsMode
  /** 지난 검색어(최근 목적지와 별개로 입력창에 남길 것). */
  lastQuery: string
}

export const SETTINGS_KEY = 'even-navi.settings.v1'

export const DEFAULT_SETTINGS: Settings = {
  relayUrl: DEFAULT_RELAY_URL,
  locationToken: '',
  mode: 'foot',
  engine: 'tmap',
  voice: true,
  ttsWebhookUrl: '',
  ttsRate: DEFAULT_TTS_RATE,
  gpsMode: 'auto',
  lastQuery: '',
}

/**
 * Even AI Voice 앱이 이미 저장해 둔 MacroDroid 위치(중계 주소 + 기기 토큰)를 그대로
 * 쓴다. 같은 폰에서 같은 중계를 쓰는 것이고, 안경 앱끼리 저장소가 같으면 사용자는
 * 아무것도 붙여넣지 않아도 된다(다르면 빈 채로 남고 설정에 직접 넣으면 된다).
 */
export const AI_APP_SETTINGS_KEY = 'even-ai-voice.settings.v1'

export function adoptAiToken(raw: string | null | undefined, base: Settings): Settings | null {
  if (base.locationToken) return null
  if (!raw) return null
  try {
    const obj = JSON.parse(raw) as { notifyToken?: unknown; relayUrl?: unknown }
    const token = typeof obj.notifyToken === 'string' ? obj.notifyToken.trim() : ''
    if (!token) return null
    const relay = typeof obj.relayUrl === 'string' && obj.relayUrl.trim() ? obj.relayUrl.trim() : ''
    let relayUrl = base.relayUrl
    if (relay) {
      try {
        new URL(relay)
        relayUrl = relay
      } catch {
        relayUrl = base.relayUrl
      }
    }
    return { ...base, locationToken: token, relayUrl }
  } catch {
    return null
  }
}

/**
 * 붙여넣은 주소를 받아 준다: 전체 중계 URL 이면 주소와 토큰을 나눈다.
 */
export function splitLocationInput(raw: string): { relayUrl: string; locationToken: string } | null {
  const text = String(raw ?? '').trim()
  if (!text) return null
  const parsed = parseLocationLink(text)
  if (parsed) return { relayUrl: parsed.relayUrl, locationToken: parsed.token }
  // 주소가 아니라 토큰만 붙여넣은 경우.
  if (/^[A-Za-z0-9_-]{6,200}$/.test(text)) return { relayUrl: DEFAULT_SETTINGS.relayUrl, locationToken: text }
  return null
}

export function parseSettings(raw: string | null | undefined): Settings {
  if (!raw) return { ...DEFAULT_SETTINGS }
  try {
    const obj = JSON.parse(raw) as Partial<Settings>
    const s: Settings = { ...DEFAULT_SETTINGS, ...obj }
    s.relayUrl = typeof s.relayUrl === 'string' && s.relayUrl.trim() ? s.relayUrl.trim() : DEFAULT_SETTINGS.relayUrl
    try {
      new URL(s.relayUrl)
    } catch {
      s.relayUrl = DEFAULT_SETTINGS.relayUrl
    }
    s.locationToken = typeof s.locationToken === 'string' ? s.locationToken.trim() : ''
    s.mode = s.mode === 'driving' ? 'driving' : 'foot'
    s.engine = s.engine === 'osm' ? 'osm' : 'tmap'
    s.voice = s.voice !== false
    s.ttsWebhookUrl = normalizeWebhookUrl(s.ttsWebhookUrl)
    s.ttsRate = clampTtsRate(typeof s.ttsRate === 'number' ? s.ttsRate : DEFAULT_TTS_RATE)
    s.gpsMode = s.gpsMode === 'gps' || s.gpsMode === 'relay' ? s.gpsMode : 'auto'
    s.lastQuery = typeof s.lastQuery === 'string' ? s.lastQuery.slice(0, 80) : ''
    return s
  } catch {
    return { ...DEFAULT_SETTINGS }
  }
}

/** 위치를 중계에서도 읽는가. */
export function usesRelay(s: Settings): boolean {
  return s.gpsMode !== 'gps' && !!s.locationToken && !!s.relayUrl
}

/** 폰 GPS 를 읽는가. */
export function usesGps(s: Settings): boolean {
  return s.gpsMode !== 'relay'
}

/** 안내를 이어폰으로 읽을 수 있는가(폰 음성 또는 MacroDroid). */
export function canSpeak(s: Settings): boolean {
  return s.voice
}
