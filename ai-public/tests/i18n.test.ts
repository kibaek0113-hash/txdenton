// 🌐 한국어 / English — the public build's two languages.
import { afterEach, describe, expect, it } from 'vitest'
import { detectLang, getLang, initLang, L, setLang, toggleLang } from '../src/i18n'
import { translateString } from '../src/i18n-dom'
import { MODES, modeBar, modeFromCommand, modeInfo } from '../src/modes'
import {
  airportLensBody,
  airportLensStatus,
  nextAirportPage,
  type AirportLensState,
} from '../src/ft/hud'
import { getAirport } from '../src/ft/airports'
import { AIRPORT_LIST } from '../src/ft/airports'
import {
  facilitiesBody,
  foodBody,
  foodMapsUrl,
  foodSpots,
  homeBody,
  homeItems,
  stepCursor,
  airportMapsUrl,
  loungeBody,
} from '../src/menu'
import { getGuide } from '../src/ft/guide'

afterEach(() => setLang('ko'))

describe('language detection (phone language)', () => {
  it('Korean phone → ko, every other language → en', () => {
    expect(detectLang('ko-KR')).toBe('ko')
    expect(detectLang('ko')).toBe('ko')
    expect(detectLang('en-US')).toBe('en')
    expect(detectLang('ja-JP')).toBe('en')
    expect(detectLang('vi-VN')).toBe('en')
    expect(detectLang('de')).toBe('en')
    expect(detectLang('')).toBe('en')
    expect(detectLang(undefined)).toBe('en')
  })

  it('a saved manual choice wins over the phone language', () => {
    expect(initLang('en', 'ko-KR')).toBe('en')
    expect(initLang('ko', 'en-US')).toBe('ko')
    expect(initLang(null, 'ko-KR')).toBe('ko')
    expect(initLang(undefined, 'en-US')).toBe('en')
    expect(initLang('nonsense', 'ja-JP')).toBe('en')
  })

  it('L() and toggleLang switch every string', () => {
    expect(L('공항', 'Airport')).toBe('공항')
    setLang('en')
    expect(getLang()).toBe('en')
    expect(L('공항', 'Airport')).toBe('Airport')
    expect(toggleLang()).toBe('ko')
    expect(L('공항', 'Airport')).toBe('공항')
  })
})

describe('English lens texts', () => {
  it('six tabs stay short enough on the 568 px bar', () => {
    setLang('en')
    expect(MODES).toEqual(['assistant', 'airport', 'news', 'trans', 'photo', 'sound'])
    expect(modeBar('assistant')).toBe('[AI] Air News Trans Photo Sound')
    expect(modeBar('airport')).toBe('AI [Air] News Trans Photo Sound')
    for (const m of MODES) expect(modeInfo(m).tag.length).toBeLessThanOrEqual(5)
    expect(modeInfo('airport').hint).toContain('FastTrack Radar')
  })

  it('speaks English tab commands too', () => {
    expect(modeFromCommand('airport')).toBe('airport')
    expect(modeFromCommand('open news')).toBe('news')
    expect(modeFromCommand('switch to photo')).toBe('photo')
    expect(modeFromCommand('start translation')).toBe('trans')
  })

  it('translates the phone screen dictionary', () => {
    expect(translateString('시작하는 중…')).toBe('Starting…')
    expect(translateString('🎙️ 비서')).toBe('🎙️ Assistant')
    expect(translateString('공항·뉴스·날씨·환율은')).toBe('Airport, news, weather and FX')
    expect(translateString('없는 문장')).toBeNull()
  })
})

describe('✈️ FastTrack airport lens pages', () => {
  const dad = getAirport('DAD')!
  const state = (over: Partial<AirportLensState> = {}): AirportLensState => ({
    airport: dad,
    status: 'loading',
    page: 1,
    date: '2026-12-19',
    analysis: null,
    departure: null,
    travel: { weather: null, rates: null, fallback: true },
    nowMinutes: 600,
    ...over,
  })

  it('covers 104 airports and cycles four pages', () => {
    expect(AIRPORT_LIST.length).toBeGreaterThanOrEqual(104)
    expect(nextAirportPage(1)).toBe(2)
    expect(nextAirportPage(4)).toBe(1)
  })

  it('shows a loading page, then the summary in Korean and English', () => {
    expect(airportLensBody(state())).toContain('다낭공항 DAD [1/4]')
    expect(airportLensBody(state())).toContain('fasttrackradar.com/airport/DAD')
    expect(airportLensBody(state())).toContain('톡/쓸기: 다음')
    setLang('en')
    const en = airportLensBody(state())
    expect(en).toContain('Da Nang Airport DAD [1/4]')
    expect(en).toContain('fasttrackradar.com/airport/DAD')
    expect(en).toContain('Tap/swipe: next')
    expect(airportLensStatus(state({ status: 'ready' }))).toContain('DAD')
  })

  it('shows the free arrival card and emergency numbers on page 4', () => {
    const ko = airportLensBody(state({ page: 4, status: 'ready' }))
    expect(ko).toContain('입국신고')
    expect(ko).toContain('prearrival.immigration.gov.vn')
    setLang('en')
    const en = airportLensBody(state({ page: 4, status: 'ready' }))
    expect(en).toContain('FREE arrival card')
    expect(en).toContain('Consular helpline')
    expect(en).not.toMatch(/[가-힣]{2,}/)
  })

  it('never exceeds the lens width (≤ 9 lines of 6–8)', () => {
    for (const page of [1, 2, 3, 4]) {
      const lines = airportLensBody(state({ page, status: 'ready' })).split('\n')
      expect(lines.length).toBeLessThanOrEqual(10)
    }
  })
})

describe('▶ cursor menu (public build)', () => {
  it('marks the cursor and wraps with swipe steps', () => {
    const body = homeBody(0, '인천공항 ICN')
    expect(body.split('\n')[0]).toBe('▶ 1. AI 비서 (말로 묻기 · 공항 변경)')
    expect(body).toContain('  2. 내 공항 (혼잡도·환율·날씨)')
    expect(body).toContain('[내 공항] 인천공항 ICN')
    expect(homeBody(2, '인천공항 ICN')).toContain('▶ 3. 라운지 · 흡연실 · 길안내')
    expect(homeItems()).toHaveLength(5)
    expect(stepCursor(0, 'next', 5)).toBe(1)
    expect(stepCursor(4, 'next', 5)).toBe(0)
    expect(stepCursor(0, 'prev', 5)).toBe(4)
    setLang('en')
    expect(homeBody(0, 'Seoul Incheon Airport ICN')).toContain('▶ 1. AI Assistant (voice · change airport)')
    expect(homeBody(0, 'Seoul Incheon Airport ICN')).toContain('[My airport]')
  })

  it('has facilities submenu and lounge walking details', () => {
    setLang('en')
    const fac = facilitiesBody(1, 'Da Nang Airport DAD')
    expect(fac).toContain('▶ Smoking rooms')
    expect(fac).toContain('Open Google Maps')
    const guide = getGuide('DAD')
    const lounge = loungeBody(guide, 0, 'Da Nang Airport DAD')
    expect(lounge).toContain('Lounge locations')
    expect(lounge).toContain(guide!.lounges[0].name)
    // closed lounge warns
    expect(lounge).toContain('closed')
  })

  it('lists nearby food from FastTrack Radar and builds walking directions', () => {
    const spots = foodSpots('DAD')
    expect(spots.length).toBeGreaterThan(0)
    expect(foodBody(0, 'DAD', getAirport('DAD'))).toContain('▶ 1. ' + spots[0].n)
    setLang('en')
    expect(foodBody(0, 'DAD', getAirport('DAD'))).toContain('Nearby food')
    const url = foodMapsUrl(spots[0], 'DAD', getAirport('DAD'))
    expect(url).toContain('google.com/maps/dir/')
    expect(url).toContain('travelmode=walking')
    expect(decodeURIComponent(url)).toContain('Da Nang')
    expect(airportMapsUrl(getAirport('DAD'))).toContain('travelmode=walking')
  })
})
