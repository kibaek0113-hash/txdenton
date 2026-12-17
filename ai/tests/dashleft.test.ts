// 🧩 The left box of the idle dashboard (1.4.6): what the wearer checked, in the
// order the card shows it, fitted into the box the glasses really draw — the
// clock with its lunar date, the detailed sky, both batteries, the rates, a world
// clock, a memo and a D-Day.

import { getTextWidth } from '@evenrealities/pretext'
import { describe, expect, it } from 'vitest'
import { boxGeometry, lensContainers } from '../src/glasses'
import {
  DEFAULT_LEFT_ITEMS,
  LEFT_ITEMS,
  WORLD_ZONES,
  batteryLine,
  buildLeftBox,
  dateWithLunar,
  ddayText,
  dustLabel,
  leftItemLines,
  leftItemsValue,
  lunarText,
  parseLeftItems,
  readPhoneBattery,
  worldClockText,
  worldZone,
  type LeftBoxData,
  type LeftItem,
} from '../src/dashleft'
import type { ColumnGeometry } from '../src/stocks'

/** The card the glasses draw: 172 × 248, 6 px padding, a 1 px border. */
const geo = ((): ColumnGeometry => {
  const box = lensContainers('cols2').find((c) => c.id === 3)!
  const g = boxGeometry(box)
  return { maxWidth: g.maxWidth, maxLines: g.maxLines, measure: getTextWidth }
})()

const NOW = new Date(2026, 11, 17, 11, 40)

const DATA: LeftBoxData = {
  now: NOW,
  weather: { name: '광주', tempC: 7.6, feelsC: 5.8, rain: 10, code: 0 },
  dust: { pm10: 21.9, pm25: 12 },
  fx: { usdKrw: 1324.53, vnd100Krw: 5.09, jpy100Krw: 920.81 },
  battery: { glasses: 82, phone: 83 },
  world: WORLD_ZONES['Asia/Ho_Chi_Minh'],
  memo: '치과 서류',
  dday: { label: '베트남', date: '2027-01-31' },
}

const build = (items: readonly LeftItem[], over: Partial<LeftBoxData> = {}) =>
  buildLeftBox({ ...DATA, ...over }, { items, geo })

describe('what the wearer checked', () => {
  it('defaults to the clock with its date, the detailed sky and both batteries', () => {
    expect(parseLeftItems(undefined)).toEqual(['time', 'weather', 'battery'])
    expect(DEFAULT_LEFT_ITEMS).toEqual(['time', 'weather', 'battery'])
    // The rates and the extras anyone has to fill in are off on a fresh install.
    expect(DEFAULT_LEFT_ITEMS).not.toContain('usd')
    expect(DEFAULT_LEFT_ITEMS).not.toContain('jpy')
    expect(DEFAULT_LEFT_ITEMS).not.toContain('memo')
  })

  it('keeps the card order whatever order was saved, and drops what it does not know', () => {
    expect(parseLeftItems('memo,time,jpy')).toEqual(['time', 'jpy', 'memo'])
    expect(parseLeftItems('time,time,time')).toEqual(['time'])
    expect(parseLeftItems('time,atlantis')).toEqual(['time'])
  })

  it('reads a wearer who unchecked everything as an empty box, not the default set', () => {
    expect(parseLeftItems('')).toEqual([])
    expect(leftItemsValue([])).toBe('')
    expect(leftItemsValue(['battery', 'time'])).toBe('time,battery')
  })

  it('counts the lines a set wants, for the phone’s warning', () => {
    expect(leftItemLines(['time', 'weather', 'battery'])).toBe(5)
    expect(leftItemLines(LEFT_ITEMS)).toBe(11)
  })
})

describe('the default box', () => {
  it('is the clock, the solar and lunar date, the sky with today’s rain and dust, and the batteries', () => {
    expect(build(['time', 'weather', 'battery'])).toBe(
      ['11:40', '12.17 (목) 음11.9', '광주 8° (체감6°)', '비10% · 미세좋음', '안경 82% · 폰 83%'].join('\n'),
    )
  })

  it('fits every line inside the card the glasses draw', () => {
    const lines = build(LEFT_ITEMS).split('\n')
    expect(lines.length).toBeLessThanOrEqual(geo.maxLines)
    for (const line of lines) expect(geo.measure(line)).toBeLessThanOrEqual(geo.maxWidth)
  })

  it('still shows the clock before the sky, the dust or a battery has arrived', () => {
    expect(build(['time', 'weather', 'battery'], { weather: null, dust: null, battery: null })).toBe(
      ['11:40', '12.17 (목) 음11.9'].join('\n'),
    )
  })

  it('draws an empty card when nothing is checked', () => {
    expect(build([])).toBe('')
  })
})

describe('each line on its own', () => {
  it('puts the sky word in only when it fits beside the feels-like', () => {
    expect(build(['weather'], { weather: { name: '광주', tempC: 8, feelsC: 8, rain: 0, code: 0 } })).toBe(
      ['광주 맑음 8°', '미세좋음'].join('\n'),
    )
    // A dry day does not write 비0%.
    expect(build(['weather'], { weather: { name: '광주', tempC: 8, feelsC: 8, rain: 0 }, dust: null })).toBe('광주 8°')
    // The feels-like differs, so it takes the room the sky word wanted.
    expect(build(['weather'], { weather: { name: '광주', tempC: 8, feelsC: 6, rain: 0, code: 0 } })).toBe(
      ['광주 8° (체감6°)', '미세좋음'].join('\n'),
    )
  })

  it('writes the three rates in the money the wearer spends', () => {
    expect(build(['usd'])).toBe('$ 1,325원')
    expect(build(['vnd'])).toBe('100동 5.09원')
    expect(build(['jpy'])).toBe('100엔 920.81원')
    // An older relay, or a day without yen: the line is simply not there.
    expect(build(['jpy'], { fx: { usdKrw: 1324.53, vnd100Krw: 5.09 } })).toBe('')
  })

  it('shows one battery when only one can be read (a browser preview has no glasses)', () => {
    expect(batteryLine({ glasses: 82, phone: null }, geo)).toBe('안경 82%')
    expect(batteryLine({ glasses: null, phone: 83 }, geo)).toBe('폰 83%')
    expect(batteryLine({}, geo)).toBe('')
    expect(batteryLine({ glasses: 100, phone: 100 }, geo)).toBe('안경100 폰100')
  })

  it('tells the hour where the wearer’s people are, not where the phone is', () => {
    const now = new Date('2026-12-17T04:06:00Z')
    expect(worldClockText(now, WORLD_ZONES['Asia/Ho_Chi_Minh'])).toBe('호치민 11:06')
    expect(worldClockText(now, WORLD_ZONES['Asia/Tokyo'])).toBe('도쿄 13:06')
    expect(worldClockText(now, WORLD_ZONES['America/New_York'])).toBe('뉴욕 23:06')
    expect(worldClockText(now, null)).toBe('')
    expect(worldZone('Mars/Olympus')).toBeNull()
  })

  it('writes a memo and a D-Day the wearer typed', () => {
    expect(build(['memo'])).toBe('메모: 치과 서류')
    expect(build(['memo'], { memo: '  ' })).toBe('')
    expect(build(['dday'])).toBe('D-45 베트남')
    expect(build(['dday'], { dday: { label: '', date: '2026-12-17' } })).toBe('D-DAY')
    expect(build(['dday'], { dday: { label: '출국', date: '2026-12-14' } })).toBe('D+3 출국')
    expect(build(['dday'], { dday: { label: '출국', date: '2026-12-14' } })).not.toContain('D+2')
    expect(build(['dday'], { dday: { label: '출국', date: '' } })).toBe('')
  })
})

describe('when the wearer checks more than the card holds', () => {
  it('gives the clock, the sky and the batteries their full lines first', () => {
    const lines = build(LEFT_ITEMS).split('\n')
    // Eleven lines wanted, eight held: the clock's date shares its line and the
    // sky loses its second line before a checked item is dropped at all.
    expect(lines.slice(0, 4)).toEqual([
      '11:40 12.17 (목)',
      '광주 8° (체감6°)',
      '안경 82% · 폰 83%',
      '$ 1,325원',
    ])
  })

  it('keeps a memo and a D-Day the wearer typed, and lets the yen go first', () => {
    const lines = build(LEFT_ITEMS).split('\n')
    expect(lines).toContain('메모: 치과 서류')
    expect(lines).toContain('D-45 베트남')
    expect(lines.some((line) => line.includes('100엔'))).toBe(false)
  })

  it('compacts the clock to one line rather than dropping it', () => {
    const lines = build(['time', 'weather', 'battery', 'world', 'memo', 'dday', 'usd', 'vnd']).split('\n')
    expect(lines.length).toBeLessThanOrEqual(geo.maxLines)
    expect(lines[0]).toMatch(/^\d{2}:\d{2} \d{1,2}\.\d{1,2} \([일월화수목금토]\)$/)
    expect(lines.some((line) => line.startsWith('메모: '))).toBe(true)
  })

  it('never writes more lines than the card has, whatever is asked for', () => {
    for (let mask = 0; mask < 1 << LEFT_ITEMS.length; mask++) {
      const items = LEFT_ITEMS.filter((_, i) => mask & (1 << i))
      const lines = build(items).split('\n').filter(Boolean)
      expect(lines.length).toBeLessThanOrEqual(geo.maxLines)
      for (const line of lines) expect(geo.measure(line)).toBeLessThanOrEqual(geo.maxWidth)
    }
  })
})

describe('the date, the lunar day and the dust', () => {
  it('writes the lunar day from the runtime’s own Chinese calendar', () => {
    // 2026-12-17 is 음력 11월 9일 (한국천문연구원).
    expect(lunarText(new Date(2026, 11, 17))).toBe('음11.9')
    expect(dateWithLunar(new Date(2026, 11, 17))).toBe('12.17 (목) 음11.9')
  })

  it('bands the dust the way the ministry does, by the worse of the two', () => {
    expect(dustLabel(21.9, 16.5)).toBe('미세보통')
    expect(dustLabel(20, 10)).toBe('미세좋음')
    expect(dustLabel(90, 20)).toBe('미세나쁨')
    expect(dustLabel(null, 80)).toBe('미세매우나쁨')
    expect(dustLabel(null, null)).toBe('')
  })

  it('counts a D-Day in the wearer’s own calendar days', () => {
    const evening = new Date(2026, 11, 17, 23, 50)
    expect(ddayText('2026-12-18', '', evening)).toBe('D-1')
    expect(ddayText('2026-12-17', '', evening)).toBe('D-DAY')
    expect(ddayText('2026-12-16', '', evening)).toBe('D+1')
    expect(ddayText('nonsense', '', evening)).toBe('')
  })
})

describe('the phone’s battery', () => {
  it('says nothing instead of guessing where the WebView has no Battery API', async () => {
    // happy-dom has no getBattery, and the Even app's WebView usually does not
    // either: the glasses' own number is what the wearer gets there.
    expect(await readPhoneBattery()).toBeNull()
  })
})
