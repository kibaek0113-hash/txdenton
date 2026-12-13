// 1.1.3: the map link under an answer. Every function here is pure, so what the
// phone shows for a place is decided and checked without a browser.

import { describe, expect, it } from 'vitest'
import {
  MAX_NAV_PLACES,
  directionsUrl,
  extractPlacesFromLines,
  isPlaceMark,
  navButtonLabel,
  navPlaces,
  parseNavPlaces,
  parsePlaceBlock,
  placeNameFromLine,
  placeRowsFromJson,
  stripPlaceBlock,
  tidyPlace,
  withRegion,
} from '../src/navigation'

const HERE = { lat: 16.0547, lon: 108.2444, label: '다낭 미케비치' }

describe('a place name inside a lens line', () => {
  it('keeps the shop and drops the distance, rating and price', () => {
    expect(placeNameFromLine('Bánh mì Phượng · 300m · 4.5점')).toBe('Bánh mì Phượng')
    expect(placeNameFromLine('Mì Quảng Bà Mua · 1.2km')).toBe('Mì Quảng Bà Mua')
    expect(placeNameFromLine('포 반: 35,000동')).toBe('포 반')
    expect(placeNameFromLine('Cộng Cà Phê (2층, 에어컨)')).toBe('Cộng Cà Phê')
    expect(placeNameFromLine('Bún chả Hà Nội 45,000동')).toBe('Bún chả Hà Nội')
    expect(placeNameFromLine('· Bánh mì Phượng 300미터')).toBe('Bánh mì Phượng')
  })

  it('refuses a sentence, a price and a bare particle', () => {
    // A local answer is mostly advice; advice is not a shop.
    expect(placeNameFromLine('급하면 약국에서 바로 사도 괜찮아요')).toBe('')
    expect(placeNameFromLine('빅C·롯데마트에 한국 브랜드가 많아요')).toBe('')
    expect(placeNameFromLine('가격은 35,000동')).toBe('')
    expect(placeNameFromLine('여기는 조금 비싸요')).toBe('')
    expect(placeNameFromLine('27도')).toBe('')
    expect(placeNameFromLine('')).toBe('')
  })

  it('reads a place list out of the answer’s lines only where places make sense', () => {
    const lines = ['Bánh mì Phượng · 300m · 4.5점', 'Mì Quảng Bà Mua · 1.2km', '급하면 약국도 좋아요']
    expect(extractPlacesFromLines(lines, { local: true }).map((p) => p.name)).toEqual([
      'Bánh mì Phượng',
      'Mì Quảng Bà Mua',
    ])
    // The same lines without a local question: two distances is still a place list.
    expect(extractPlacesFromLines(lines)).toHaveLength(2)
    // A weather answer has no places, local or not.
    const weather = ['낮에는 27도까지 올라가요', '저녁엔 22도로 떨어져요', '바람이 조금 불어요']
    expect(extractPlacesFromLines(weather, { local: true })).toEqual([])
    expect(extractPlacesFromLines(weather)).toEqual([])
    // A stock answer never grows a map button.
    const stock = ['삼성전자 71,200원', '어제보다 1.2% 올랐어요', '평단보다 조금 위예요']
    expect(extractPlacesFromLines(stock)).toEqual([])
  })

  it('gives at most three places, without repeats', () => {
    const lines = ['A 카페 · 100m', 'B 카페 · 200m', 'C 카페 · 300m', 'D 카페 · 400m']
    expect(extractPlacesFromLines(lines, { local: true })).toHaveLength(MAX_NAV_PLACES)
    expect(navPlaces([{ name: '포 반' }, { name: '포반' }, { name: '포 반' }])).toHaveLength(1)
  })
})

describe('the places block a model writes', () => {
  const raw = [
    '[요약] 미케비치 쌀국수는 두 곳이 좋아요',
    '[핵심]',
    'Bánh mì Phượng은 줄이 길어요',
    'Mì Quảng Bà Mua는 현지인 많아요',
    '[본문] 둘 다 걸어갈 만해요. 아침 일찍 가면 덜 붐벼요.',
    '[장소]',
    'Bánh mì Phượng | Bánh mì Phượng Đà Nẵng',
    'Mì Quảng Bà Mua',
  ].join('\n')

  it('reads name and search text, and keeps the block out of the answer', () => {
    const places = parsePlaceBlock(raw)
    expect(places).toEqual([
      { name: 'Bánh mì Phượng', query: 'Bánh mì Phượng Đà Nẵng' },
      { name: 'Mì Quảng Bà Mua' },
    ])
    const body = stripPlaceBlock(raw)
    expect(body).toContain('[본문] 둘 다 걸어갈 만해요')
    expect(body).not.toContain('[장소]')
    expect(body).not.toContain('Đà Nẵng')
  })

  it('stops at the next block and reads at most three places', () => {
    const many = '[장소]\n카페 A | 카페 A 다낭\n카페 B | 카페 B 다낭\n카페 C | 카페 C 다낭\n카페 D | 카페 D 다낭'
    expect(parsePlaceBlock(many)).toHaveLength(MAX_NAV_PLACES)
    const withNext = '[장소]\n포 반 | 포 반 다낭\n[본문] 맛있어요'
    expect(parsePlaceBlock(withNext)).toEqual([{ name: '포 반', query: '포 반 다낭' }])
    expect(isPlaceMark('**[장소]**')).toBe(true)
    expect(isPlaceMark('장소:')).toBe(true)
    expect(isPlaceMark('[본문] 맛집')).toBe(false)
  })

  it('reads a places array when a model answers in JSON', () => {
    const json = '{"headline":"두 곳","lines":["포 반"],"places":[{"name":"Bánh mì Phượng","query":"Bánh mì Phượng Đà Nẵng"},{"name":"포 반"}]}'
    expect(placeRowsFromJson(json)?.map((p) => p.name)).toEqual(['Bánh mì Phượng', '포 반'])
    expect(placeRowsFromJson('no places here')).toBeNull()
    expect(placeRowsFromJson('{"places":[{"name":"포 반"},]}')?.[0]).toEqual({ name: '포 반' })
  })

  it('reads back the places a saved answer kept', () => {
    const saved = [{ name: ' 포 반 ', query: ' 포 반 다낭 ' }, { name: '' }, 'Bánh mì Phượng']
    expect(parseNavPlaces(saved)).toEqual([
      { name: '포 반', query: '포 반 다낭' },
      { name: 'Bánh mì Phượng' },
    ])
    expect(parseNavPlaces(undefined)).toEqual([])
    expect(parseNavPlaces('포 반')).toEqual([])
    expect(tidyPlace('  **포  반**  ')).toBe('포 반')
  })
})

describe('the Google Maps walking link', () => {
  it('opens walking directions to the shop', () => {
    expect(directionsUrl({ name: '포 반' })).toBe(
      'https://www.google.com/maps/dir/?api=1&destination=%ED%8F%AC%20%EB%B0%98&travelmode=walking',
    )
  })

  it('prefers the search text and adds the neighbourhood when it is missing', () => {
    const url = directionsUrl({ name: '포 반', query: 'Pho Ban' }, HERE)
    expect(url).toContain('destination=Pho%20Ban%20%EB%8B%A4%EB%82%AD%20%EB%AF%B8%EC%BC%80%EB%B9%84%EC%B9%98')
    expect(url).toContain('origin=16.054700,108.244400')
    expect(url).toContain('travelmode=walking')
    // Already the same city: no second "다낭".
    expect(withRegion('Bánh mì Phượng 다낭', HERE.label)).toBe('Bánh mì Phượng 다낭')
    expect(withRegion('포 반', '')).toBe('포 반')
  })

  it('has no link without a place, and no origin without a coordinate', () => {
    expect(directionsUrl({ name: '' })).toBe('')
    expect(directionsUrl({ name: '포 반' }, { lat: NaN, lon: 108 })).not.toContain('origin=')
  })

  it('labels the button with the place', () => {
    expect(navButtonLabel({ name: '포 반' })).toBe('🗺️ 포 반 길찾기')
  })
})
