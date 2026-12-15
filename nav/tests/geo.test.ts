import { describe, expect, it } from 'vitest'
import {
  ageText,
  formatCoordinate,
  formatDistance,
  formatDuration,
  formatEta,
  haversine,
  isCoordinate,
  lonLat,
  spokenDistance,
} from '../src/geo'

const BEN_THANH = { lat: 10.7725, lon: 106.698 }
const HAN_MARKET = { lat: 16.0684, lon: 108.2243 }

describe('haversine', () => {
  it('같은 점은 0m', () => {
    expect(haversine(BEN_THANH, BEN_THANH)).toBe(0)
  })

  it('벤타인 시장 → 한시장(다낭)은 약 610km', () => {
    const d = haversine(BEN_THANH, HAN_MARKET)
    expect(d / 1000).toBeGreaterThan(600)
    expect(d / 1000).toBeLessThan(625)
  })

  it('위도 1도는 약 111km', () => {
    const d = haversine({ lat: 16, lon: 108 }, { lat: 17, lon: 108 })
    expect(d).toBeGreaterThan(110_000)
    expect(d).toBeLessThan(112_500)
  })

  it('경도 방향도 대칭이다', () => {
    const a = haversine({ lat: 16.05, lon: 108.2 }, { lat: 16.06, lon: 108.25 })
    const b = haversine({ lat: 16.06, lon: 108.25 }, { lat: 16.05, lon: 108.2 })
    expect(Math.abs(a - b)).toBeLessThan(0.001)
  })
})

describe('isCoordinate', () => {
  it('정상 좌표만 통과한다', () => {
    expect(isCoordinate(16.05, 108.2)).toBe(true)
    expect(isCoordinate(-90, 180)).toBe(true)
    expect(isCoordinate(91, 108)).toBe(false)
    expect(isCoordinate(16, 181)).toBe(false)
    expect(isCoordinate(NaN, 108)).toBe(false)
    expect(isCoordinate('16' as unknown, 108)).toBe(false)
    expect(isCoordinate(undefined, undefined)).toBe(false)
  })
})

describe('formatDistance', () => {
  it('가까우면 지금, 100m 아래는 5m 단위, 1km 아래는 10m 단위', () => {
    expect(formatDistance(0)).toBe('지금')
    expect(formatDistance(8)).toBe('지금')
    expect(formatDistance(12)).toBe('10m')
    expect(formatDistance(37)).toBe('35m')
    expect(formatDistance(126)).toBe('130m')
    expect(formatDistance(999)).toBe('1000m')
  })

  it('1km 부터는 소수 한 자리 km, 10km 부터는 정수', () => {
    expect(formatDistance(1000)).toBe('1.0km')
    expect(formatDistance(1240)).toBe('1.2km')
    expect(formatDistance(12_400)).toBe('12km')
    expect(formatDistance(240_000)).toBe('240km')
    expect(formatDistance(Number.NaN)).toBe('-')
  })
})

describe('spokenDistance', () => {
  it('이어폰으로 읽는 말', () => {
    expect(spokenDistance(20)).toBe('곧')
    expect(spokenDistance(126)).toBe('130미터')
    expect(spokenDistance(1240)).toBe('1.2킬로미터')
  })
})

describe('formatDuration / formatEta', () => {
  it('분·시간으로 읽는다', () => {
    expect(formatDuration(20)).toBe('1분 안')
    expect(formatDuration(8 * 60)).toBe('8분')
    expect(formatDuration(65 * 60)).toBe('1시간 5분')
    expect(formatDuration(120 * 60)).toBe('2시간')
    expect(formatDuration(Number.NaN)).toBe('-')
  })

  it('도착 시각은 지금 + 남은 시간', () => {
    const now = new Date('2026-12-15T09:30:00')
    expect(formatEta(45 * 60, now)).toBe('10:15')
    expect(formatEta(0, now)).toBe('09:30')
  })
})

describe('ageText / formatCoordinate / lonLat', () => {
  it('나이를 말로', () => {
    expect(ageText(10_000)).toBe('방금')
    expect(ageText(3 * 60_000)).toBe('3분 전')
    expect(ageText(2 * 3600_000)).toBe('2시간 전')
  })

  it('좌표 두 가지 순서', () => {
    expect(formatCoordinate({ lat: 16.05442, lon: 108.24723 })).toBe('16.0544, 108.2472')
    expect(lonLat({ lat: 16.05442, lon: 108.24723 })).toBe('108.247230,16.054420')
  })
})
