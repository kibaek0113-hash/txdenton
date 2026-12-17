import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, adoptAiToken, parseSettings, splitLocationInput, usesGps, usesRelay } from '../src/settings'
import { DEFAULT_RELAY_URL } from '../src/location'

const TOKEN = 'abc123def456ghi789jkl012'
const RELAY = 'https://txdenton.vercel.app/api/relay'

describe('parseSettings', () => {
  it('아무것도 없으면 기본값', () => {
    expect(parseSettings(null)).toEqual(DEFAULT_SETTINGS)
    expect(parseSettings('')).toEqual(DEFAULT_SETTINGS)
    expect(parseSettings('{망가진')).toEqual(DEFAULT_SETTINGS)
  })

  it('기본은 도보·티맵·음성 켜짐·자동 GPS', () => {
    expect(DEFAULT_SETTINGS.mode).toBe('foot')
    expect(DEFAULT_SETTINGS.engine).toBe('tmap')
    expect(DEFAULT_SETTINGS.voice).toBe(true)
    expect(DEFAULT_SETTINGS.gpsMode).toBe('auto')
    expect(DEFAULT_SETTINGS.relayUrl).toBe(DEFAULT_RELAY_URL)
    expect(DEFAULT_SETTINGS.locationToken).toBe('')
  })

  it('저장한 값을 읽는다', () => {
    const s = parseSettings(
      JSON.stringify({
        relayUrl: RELAY,
        locationToken: TOKEN,
        mode: 'driving',
        voice: false,
        ttsWebhookUrl: 'https://trigger.macrodroid.com/abc/def',
        ttsRate: 1.2,
        gpsMode: 'relay',
        lastQuery: 'Chợ Hàn',
      }),
    )
    expect(s.mode).toBe('driving')
    expect(s.voice).toBe(false)
    expect(s.ttsRate).toBe(1.2)
    expect(s.gpsMode).toBe('relay')
    expect(s.locationToken).toBe(TOKEN)
    expect(s.ttsWebhookUrl).toBe('https://trigger.macrodroid.com/abc/def')
  })

  it('이상한 값은 기본값으로 되돌린다', () => {
    const s = parseSettings(
      JSON.stringify({
        relayUrl: '주소 아님',
        mode: 'flying',
        ttsWebhookUrl: 'javascript:alert(1)',
        ttsRate: 99,
        gpsMode: 'gps2',
      }),
    )
    expect(s.relayUrl).toBe(DEFAULT_RELAY_URL)
    expect(s.mode).toBe('foot')
    expect(s.ttsWebhookUrl).toBe('')
    expect(s.ttsRate).toBeLessThanOrEqual(1.4)
    expect(s.gpsMode).toBe('auto')
  })

  it('토큰 앞뒤 공백은 지운다', () => {
    expect(parseSettings(JSON.stringify({ locationToken: `  ${TOKEN}  ` })).locationToken).toBe(TOKEN)
  })
})

describe('splitLocationInput', () => {
  it('전체 중계 URL 을 주소와 토큰으로 나눈다', () => {
    expect(splitLocationInput(`${RELAY}?action=location&token=${TOKEN}`)).toEqual({
      relayUrl: RELAY,
      locationToken: TOKEN,
    })
  })

  it('토큰만 넣으면 기본 주소를 쓴다', () => {
    expect(splitLocationInput(TOKEN)).toEqual({ relayUrl: DEFAULT_SETTINGS.relayUrl, locationToken: TOKEN })
  })

  it('빈 값·이상한 값은 null', () => {
    expect(splitLocationInput('')).toBeNull()
    expect(splitLocationInput('   ')).toBeNull()
    expect(splitLocationInput('주소가 아닌 문장입니다')).toBeNull()
  })
})

describe('adoptAiToken — Even AI Voice 에 넣어 둔 위치 토큰', () => {
  const AI_RAW = JSON.stringify({ notifyToken: TOKEN, relayUrl: RELAY, voice: 'x' })

  it('비어 있으면 가져온다', () => {
    const adopted = adoptAiToken(AI_RAW, DEFAULT_SETTINGS)
    expect(adopted?.locationToken).toBe(TOKEN)
    expect(adopted?.relayUrl).toBe(RELAY)
  })

  it('이미 토큰이 있으면 덮어쓰지 않는다', () => {
    expect(adoptAiToken(AI_RAW, { ...DEFAULT_SETTINGS, locationToken: 'mine' })).toBeNull()
  })

  it('토큰이 없거나 망가졌으면 null', () => {
    expect(adoptAiToken(null, DEFAULT_SETTINGS)).toBeNull()
    expect(adoptAiToken('{', DEFAULT_SETTINGS)).toBeNull()
    expect(adoptAiToken(JSON.stringify({ relayUrl: RELAY }), DEFAULT_SETTINGS)).toBeNull()
  })

  it('중계 주소가 이상하면 기본 주소를 남긴다', () => {
    const adopted = adoptAiToken(JSON.stringify({ notifyToken: TOKEN, relayUrl: '이상한 주소' }), DEFAULT_SETTINGS)
    expect(adopted?.relayUrl).toBe(DEFAULT_SETTINGS.relayUrl)
  })
})

describe('usesGps / usesRelay', () => {
  it('자동은 둘 다', () => {
    const s = { ...DEFAULT_SETTINGS, locationToken: TOKEN }
    expect(usesGps(s)).toBe(true)
    expect(usesRelay(s)).toBe(true)
  })

  it('GPS 만 고르면 중계를 부르지 않는다', () => {
    const s = { ...DEFAULT_SETTINGS, locationToken: TOKEN, gpsMode: 'gps' as const }
    expect(usesGps(s)).toBe(true)
    expect(usesRelay(s)).toBe(false)
  })

  it('중계만 고르면 GPS 를 끈다', () => {
    const s = { ...DEFAULT_SETTINGS, locationToken: TOKEN, gpsMode: 'relay' as const }
    expect(usesGps(s)).toBe(false)
    expect(usesRelay(s)).toBe(true)
  })

  it('토큰이 없으면 중계는 꺼진 것', () => {
    expect(usesRelay(DEFAULT_SETTINGS)).toBe(false)
  })

  it('도보 엔진은 tmap·osm 만 받고, 모르는 값은 티맵으로 되돌린다', () => {
    expect(parseSettings(JSON.stringify({ engine: 'osm' })).engine).toBe('osm')
    expect(parseSettings(JSON.stringify({ engine: 'tmap' })).engine).toBe('tmap')
    expect(parseSettings(JSON.stringify({ engine: 'kakao' })).engine).toBe('tmap')
    expect(parseSettings('{}').engine).toBe('tmap')
  })
})
