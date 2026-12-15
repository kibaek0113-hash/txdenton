import { describe, expect, it } from 'vitest'
import {
  DEFAULT_RELAY_URL,
  DEFAULT_SETTINGS,
  adoptAiToken,
  locationUrl,
  nextAuto,
  parseSettings,
  splitLocationInput,
} from '../src/settings'

describe('parseSettings', () => {
  it('아무것도 없으면 기본값', () => {
    expect(parseSettings('')).toEqual(DEFAULT_SETTINGS)
    expect(parseSettings(null)).toEqual(DEFAULT_SETTINGS)
    expect(parseSettings('{')).toEqual(DEFAULT_SETTINGS)
  })

  it('중계 주소가 이상하면 기본 주소', () => {
    expect(parseSettings(JSON.stringify({ relayUrl: 'javascript:alert(1)' })).relayUrl).toBe(DEFAULT_RELAY_URL)
    expect(parseSettings(JSON.stringify({ relayUrl: 'https://my-relay.vercel.app/api/relay' })).relayUrl).toBe(
      'https://my-relay.vercel.app/api/relay',
    )
  })

  it('자동 주기는 20·25·30 만 받는다', () => {
    expect(parseSettings(JSON.stringify({ autoSeconds: 25 })).autoSeconds).toBe(25)
    expect(parseSettings(JSON.stringify({ autoSeconds: 7 })).autoSeconds).toBe(DEFAULT_SETTINGS.autoSeconds)
    expect(parseSettings(JSON.stringify({ auto: false })).auto).toBe(false)
  })

  it('토큰·키는 다듬어서', () => {
    const s = parseSettings(JSON.stringify({ locationToken: '  abcdef1234  ', dataKey: ' KEY ' }))
    expect(s.locationToken).toBe('abcdef1234')
    expect(s.dataKey).toBe('KEY')
  })
})

describe('nextAuto', () => {
  it('20 → 25 → 30 → 끔 → 20', () => {
    expect(nextAuto(true, 20)).toEqual({ auto: true, autoSeconds: 25 })
    expect(nextAuto(true, 25)).toEqual({ auto: true, autoSeconds: 30 })
    expect(nextAuto(true, 30)).toEqual({ auto: false, autoSeconds: 30 })
    expect(nextAuto(false, 30)).toEqual({ auto: true, autoSeconds: 20 })
  })
})

describe('splitLocationInput', () => {
  it('전체 주소에서 토큰만 뽑는다', () => {
    const link = splitLocationInput('https://txdenton.vercel.app/api/relay?action=location&token=abcdef12')
    expect(link).toEqual({ relayUrl: 'https://txdenton.vercel.app/api/relay', token: 'abcdef12' })
  })

  it('토큰만 넣어도 된다', () => {
    expect(splitLocationInput('abcdef12')).toEqual({ relayUrl: DEFAULT_RELAY_URL, token: 'abcdef12' })
  })

  it('너무 짧은 토큰·빈 값은 null', () => {
    expect(splitLocationInput('abc')).toBeNull()
    expect(splitLocationInput('')).toBeNull()
    expect(splitLocationInput('https://txdenton.vercel.app/api/relay')).toBeNull()
  })
})

describe('locationUrl', () => {
  it('action=location 으로 읽는다', () => {
    const url = new URL(locationUrl(DEFAULT_RELAY_URL, 'abcdef12'))
    expect(url.searchParams.get('action')).toBe('location')
    expect(url.searchParams.get('token')).toBe('abcdef12')
  })

  it('토큰이 없으면 빈 글자', () => {
    expect(locationUrl(DEFAULT_RELAY_URL, '')).toBe('')
  })
})

describe('adoptAiToken', () => {
  it('Even AI Voice 에 넣어 둔 위치 토큰을 그대로 쓴다', () => {
    const adopted = adoptAiToken(JSON.stringify({ locationToken: 'abcdef12' }), DEFAULT_SETTINGS)
    expect(adopted?.locationToken).toBe('abcdef12')
  })

  it('없거나 짧으면 null', () => {
    expect(adoptAiToken('', DEFAULT_SETTINGS)).toBeNull()
    expect(adoptAiToken(JSON.stringify({ locationToken: 'abc' }), DEFAULT_SETTINGS)).toBeNull()
    expect(adoptAiToken('{', DEFAULT_SETTINGS)).toBeNull()
  })
})
