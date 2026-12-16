// 📈 The idle dashboard's wording and numbers, without a screen or a network:
// the default list, what a typed name or code becomes, what currency a quote is
// shown in, and the three shapes the wearer can put on the lens (1.1.1).

import { getTextWidth } from '@evenrealities/pretext'
import { describe, expect, it } from 'vitest'
import { boxGeometry, lensContainers } from '../src/glasses'
import {
  DEFAULT_STOCK_LINES,
  DEFAULT_STOCK_SYMBOLS,
  DASHBOARD_MODES,
  KNOWN_LABELS,
  MAX_STOCKS,
  SYMBOL_ALIASES,
  arrowPercent,
  buildClockColumn,
  buildDashboardStatus,
  buildSlimDashboard,
  buildStockColumn,
  clockText,
  dashboardCity,
  dateText,
  formatPercent,
  formatPrice,
  formatPriceCompact,
  fxLine,
  groupNumber,
  isIndex,
  parseStockLine,
  parseStocks,
  profitPercent,
  resolveSymbol,
  serializeStocks,
  slimHeader,
  stockCell,
  stockSymbols,
  usdLine,
  usdTight,
  vndLine,
  vndTight,
  weatherLine,
  type ColumnGeometry,
} from '../src/stocks'

/** The boxes the glasses will really draw, so the tests measure what they see. */
const boxOf = (layout: 'cols2' | 'slimTop' | 'slimBottom', id: number): ColumnGeometry => {
  const box = lensContainers(layout).find((c) => c.id === id)!
  const g = boxGeometry(box)
  return { maxWidth: g.maxWidth, maxLines: g.maxLines, measure: getTextWidth }
}

const leftGeo = boxOf('cols2', 3)
const rightGeo = boxOf('cols2', 4)
const slimGeo = boxOf('slimTop', 2)
const statusGeo = boxOf('cols2', 1)

const RELAY_QUOTES = [
  { symbol: '005930.KS', label: '삼성전자', currency: 'KRW', price: 55200, changePercent: -1.2, ok: true },
  { symbol: '028300.KQ', label: 'HLB', currency: 'KRW', price: 26950, changePercent: -4.3, ok: true },
  { symbol: 'NVDA', label: '엔비디아', currency: 'USD', price: 135.2, changePercent: -1.8, ok: true },
  { symbol: '^KS11', label: '코스피', currency: 'KRW', price: 2480.54, changePercent: -0.7, ok: true },
]

const FX = { usdKrw: 1324.53, vnd100Krw: 5.09 }

const ENTRIES = parseStocks(
  '삼성전자(005930.KS)@56000\nHLB(028300.KQ)\n엔비디아(NVDA)@135.5\n코스피(^KS11)',
)

const NOW = new Date(2026, 11, 13, 11, 40)
const WEATHER = { place: { name: '다낭' }, tempC: 30.4, code: 0 }

const input = (over: Partial<Parameters<typeof buildClockColumn>[0]> = {}) => ({
  entries: ENTRIES,
  quotes: RELAY_QUOTES,
  fx: FX,
  now: NOW,
  weather: WEATHER,
  city: '다낭',
  ...over,
})

describe('the default list', () => {
  it('is 삼성전자 · HLB · 엔비디아 · 코스피, in that order', () => {
    expect(DEFAULT_STOCK_SYMBOLS).toEqual(['005930.KS', '028300.KQ', 'NVDA', '^KS11'])
    const entries = parseStocks(DEFAULT_STOCK_LINES)
    expect(entries.map((e) => e.symbol)).toEqual(DEFAULT_STOCK_SYMBOLS)
    expect(entries.map((e) => e.label)).toEqual(['삼성전자', 'HLB', '엔비디아', '코스피'])
    // A fresh list has no purchase price to compare against.
    expect(entries.every((e) => e.avgPrice === 0)).toBe(true)
  })

  it('is only a fallback when nothing was ever saved', () => {
    expect(stockSymbols(parseStocks(undefined))).toEqual(DEFAULT_STOCK_SYMBOLS)
    expect(stockSymbols(parseStocks(null))).toEqual(DEFAULT_STOCK_SYMBOLS)
    // A wearer who deleted every row keeps an empty list (1.1.1).
    expect(parseStocks('')).toEqual([])
    expect(parseStocks('   \n  ')).toEqual([])
  })
})

describe('finding a stock from a name or a code (1.1.1)', () => {
  it('resolves the Korean names people type, without .KS or parentheses', () => {
    expect(resolveSymbol('삼성전자')).toBe('005930.KS')
    expect(resolveSymbol('SK하이닉스')).toBe('000660.KS')
    expect(resolveSymbol('현대차')).toBe('005380.KS')
    expect(resolveSymbol('카카오')).toBe('035720.KS')
    expect(resolveSymbol('네이버')).toBe('035420.KS')
    expect(resolveSymbol('HLB')).toBe('028300.KQ')
    expect(resolveSymbol('코스피')).toBe('^KS11')
    expect(resolveSymbol('코스닥')).toBe('^KQ11')
    expect(resolveSymbol('나스닥')).toBe('^IXIC')
    expect(SYMBOL_ALIASES['삼성전자']).toBe('005930.KS')
  })

  it('resolves US names in either script or case', () => {
    expect(resolveSymbol('엔비디아')).toBe('NVDA')
    expect(resolveSymbol('nvidia')).toBe('NVDA')
    expect(resolveSymbol('테슬라')).toBe('TSLA')
    expect(resolveSymbol('TSLA')).toBe('TSLA')
    expect(resolveSymbol('애플')).toBe('AAPL')
  })

  it('takes a bare six-digit KRX code as KOSPI (the relay retries KOSDAQ)', () => {
    expect(resolveSymbol('005930')).toBe('005930.KS')
    expect(resolveSymbol('028300')).toBe('028300.KS')
  })

  it('keeps a symbol that is already a symbol', () => {
    expect(resolveSymbol('005930.KS')).toBe('005930.KS')
    expect(resolveSymbol('^KS11')).toBe('^KS11')
    expect(resolveSymbol('BRK-B')).toBe('BRK-B')
    expect(resolveSymbol('aapl')).toBe('AAPL')
  })

  it('refuses what is not a stock instead of asking for nonsense', () => {
    expect(resolveSymbol('')).toBe('')
    expect(resolveSymbol('   ')).toBe('')
    expect(resolveSymbol('안녕하세요')).toBe('')
    expect(resolveSymbol('$100')).toBe('')
  })
})

describe('parseStocks', () => {
  it('reads the forms the row editor and the old textarea both write', () => {
    expect(parseStockLine('삼성전자(005930.KS)@56000')).toEqual({
      symbol: '005930.KS',
      label: '삼성전자',
      avgPrice: 56000,
      customLabel: true,
    })
    expect(parseStockLine('005930.KS=56000')).toEqual({
      symbol: '005930.KS',
      label: '삼성전자',
      avgPrice: 56000,
    })
    expect(parseStockLine('엔비디아(NVDA)@135.5')).toEqual({
      symbol: 'NVDA',
      label: '엔비디아',
      avgPrice: 135.5,
      customLabel: true,
    })
    expect(parseStockLine('코스피(^KS11)')).toEqual({
      symbol: '^KS11',
      label: '코스피',
      avgPrice: 0,
      customLabel: true,
    })
    expect(parseStockLine(' NVDA ')?.label).toBe('엔비디아')
  })

  it('reads a name or a code on its own, which is all the editor needs', () => {
    expect(parseStockLine('삼성전자')?.symbol).toBe('005930.KS')
    expect(parseStockLine('삼성전자')?.label).toBe('삼성전자')
    expect(parseStockLine('005930')?.symbol).toBe('005930.KS')
    expect(parseStockLine('삼성@56000')?.avgPrice).toBe(56000)
  })

  it('takes the average price in the stock’s own currency (1000.5 stays 1000.5)', () => {
    expect(parseStockLine('NVDA@135.5')?.avgPrice).toBe(135.5)
    expect(parseStockLine('삼성전자(005930.KS)@55,000원')?.avgPrice).toBe(55000)
    expect(parseStockLine('NVDA@$135.5')?.avgPrice).toBe(135.5)
  })

  it('never splits a price at its comma and never duplicates a symbol', () => {
    const entries = parseStocks('삼성전자(005930.KS)@55,000\n005930.KS@56000\nNVDA;AAPL')
    expect(entries.map((e) => e.symbol)).toEqual(['005930.KS', 'NVDA', 'AAPL'])
    expect(entries[0].avgPrice).toBe(55000)
  })

  it('keeps a stock the app has no Korean name for, readable', () => {
    const entry = parseStockLine('PLTR@180')
    expect(entry).toEqual({ symbol: 'PLTR', label: 'PLTR', avgPrice: 180 })
    expect(KNOWN_LABELS['PLTR']).toBeUndefined()
  })

  it('drops lines that are not a stock, and stops at the lens limit', () => {
    expect(parseStockLine('')).toBeNull()
    expect(parseStockLine('안녕하세요')).toBeNull()
    expect(parseStockLine('$100')).toBeNull()
    const many = Array.from({ length: 10 }, (_, i) => `SYM${i}`).join('\n')
    expect(parseStocks(many)).toHaveLength(MAX_STOCKS)
  })

  it('writes the list back in the same shape it reads (the editor round trip)', () => {
    const entries = parseStocks('삼성전자@56000\n엔비디아@135.5\n코스피')
    const text = serializeStocks(entries)
    expect(text).toBe('삼성전자(005930.KS)@56000\n엔비디아(NVDA)@135.5\n코스피(^KS11)')
    expect(parseStocks(text).map((e) => [e.symbol, e.label, e.avgPrice])).toEqual(
      entries.map((e) => [e.symbol, e.label, e.avgPrice]),
    )
  })

  it('reads only symbols when the relay is asked (a purchase price stays home)', () => {
    expect(stockSymbols(ENTRIES)).toEqual(['005930.KS', '028300.KQ', 'NVDA', '^KS11'])
    expect(stockSymbols(ENTRIES).join(',')).not.toContain('56000')
    expect(stockSymbols(ENTRIES).join(',')).not.toContain('135.5')
  })
})

describe('money on the lens', () => {
  it('writes a Korean price in 원, a US price in dollars, an index in points', () => {
    expect(formatPrice(55200, 'KRW', '005930.KS')).toBe('55,200원')
    expect(formatPrice(135.2, 'USD', 'NVDA')).toBe('$135.20')
    expect(formatPrice(2480.54, 'KRW', '^KS11')).toBe('2,480.54')
    expect(formatPrice(null, 'KRW', '005930.KS')).toBe('—')
    expect(formatPrice(undefined, 'USD', 'NVDA')).toBe('—')
  })

  it('leaves the 원 off in the narrow columns, where the name already says it', () => {
    expect(formatPriceCompact(175900, 'KRW', '005930.KS')).toBe('175,900')
    expect(formatPriceCompact(135.2, 'USD', 'NVDA')).toBe('$135.20')
    expect(formatPriceCompact(2480.54, 'KRW', '^KS11')).toBe('2,480.54')
  })

  it('groups thousands without a locale', () => {
    expect(groupNumber(1234567.8, 1)).toBe('1,234,567.8')
    expect(groupNumber(-1200, 0)).toBe('-1,200')
    expect(groupNumber(999, 0)).toBe('999')
  })

  it('writes a move with its sign, one decimal', () => {
    expect(formatPercent(3.44)).toBe('+3.4%')
    expect(formatPercent(-5.885)).toBe('-5.9%')
    expect(formatPercent(0)).toBe('0.0%')
    expect(formatPercent(null)).toBe('')
  })

  it('writes a move as one arrow, without the sign or the parentheses (1.1.1)', () => {
    expect(arrowPercent(3.44)).toBe('▲3.4%')
    expect(arrowPercent(-5.885)).toBe('▼5.9%')
    expect(arrowPercent(0)).toBe('0.0%')
    expect(arrowPercent(null)).toBe('')
  })

  it('works out my return against the price I typed', () => {
    expect(profitPercent(55200, 56000)).toBeCloseTo(-1.43, 2)
    expect(profitPercent(110, 100)).toBeCloseTo(10, 5)
    expect(profitPercent(100, 0)).toBeNull()
    expect(profitPercent(null, 100)).toBeNull()
    expect(isIndex('^KS11')).toBe(true)
    expect(isIndex('NVDA')).toBe(false)
  })

  it('keeps the two rates short enough for the left column', () => {
    expect(usdLine(FX)).toBe('$ 1,325원')
    expect(vndLine(FX)).toBe('100동 5.09원')
    expect(usdTight(FX)).toBe('$1,325')
    expect(vndTight(FX)).toBe('100동 5.09')
    expect(usdLine(null)).toBe('')
    expect(fxLine(FX)).toBe('달러 1,324.5원 · 100동 5.09원')
  })
})

describe('a stock line', () => {
  const samsung = parseStockLine('삼성전자(005930.KS)@56000')!
  const nvidia = parseStockLine('엔비디아(NVDA)@135.5')!
  const kospi = parseStockLine('코스피(^KS11)')!

  it('shows today’s move as an arrow and, with an average price, my own return', () => {
    expect(stockCell(RELAY_QUOTES[0], samsung, rightGeo)).toBe('삼성전자 55,200 ▼1.2% 내 -1.4%')
    expect(stockCell(RELAY_QUOTES[2], nvidia, rightGeo)).toBe('엔비디아 $135.20 ▼1.8% 내 -0.2%')
  })

  it('leaves out my return when no average price was typed, and for an index', () => {
    expect(stockCell(RELAY_QUOTES[1], parseStockLine('HLB(028300.KQ)')!, rightGeo)).toBe(
      'HLB 26,950 ▼4.3%',
    )
    expect(stockCell(RELAY_QUOTES[3], kospi, rightGeo)).toBe('코스피 2,480.54 ▼0.7%')
  })

  it('says so instead of inventing a price when the quote failed', () => {
    expect(stockCell({ symbol: 'NVDA', ok: false }, nvidia, rightGeo)).toBe('엔비디아 —')
    expect(stockCell(undefined, samsung, rightGeo)).toBe('삼성전자 —')
  })

  it('shortens the name, then drops my return, rather than running off the lens', () => {
    const narrow = { maxWidth: 150, measure: getTextWidth }
    const clipped = stockCell(RELAY_QUOTES[0], samsung, narrow)
    expect(getTextWidth(clipped)).toBeLessThanOrEqual(narrow.maxWidth)
    expect(clipped).not.toContain('내 ')
    expect(clipped).toContain('55,200')
  })
})

describe('좌우 2칸 — the left column', () => {
  it('is the clock, the date, the sky and the two rates, exactly as designed', () => {
    expect(buildClockColumn(input(), leftGeo)).toBe(
      ['11:40', '12.13 (일)', '다낭 맑음 30°', '$ 1,325원', '100동 5.09원'].join('\n'),
    )
  })

  it('fits every line inside the box', () => {
    const lines = buildClockColumn(input(), leftGeo).split('\n')
    for (const line of lines) expect(getTextWidth(line)).toBeLessThanOrEqual(leftGeo.maxWidth)
    expect(lines.length).toBeLessThanOrEqual(leftGeo.maxLines)
  })

  it('keeps the clock and date even before the weather or the rates arrive', () => {
    expect(buildClockColumn(input({ weather: null, fx: null }), leftGeo)).toBe(
      ['11:40', '12.13 (일)', '다낭'].join('\n'),
    )
  })

  it('writes the date in the order a Korean reads it', () => {
    expect(clockText(new Date(2026, 0, 3, 7, 5))).toBe('07:05')
    expect(dateText(new Date(2026, 11, 13))).toBe('12.13 (일)')
    expect(dateText(new Date(2026, 11, 14))).toBe('12.14 (월)')
  })

  it('drops the sky, then leans on an ellipsis, for a long place name', () => {
    expect(weatherLine({ place: { name: '다낭' }, tempC: 30, code: 0 }, '다낭')).toBe('다낭 맑음 30°')
    expect(weatherLine(null, '하노이')).toBe('하노이')
    expect(weatherLine({ tempC: 20 }, '다낭')).toBe('다낭 20°')
    const long = weatherLine({ place: { name: '호치민시 떤빈구' }, tempC: 31, code: 0 }, '', leftGeo)
    expect(getTextWidth(long)).toBeLessThanOrEqual(leftGeo.maxWidth)
  })
})

describe('좌우 2칸 — the right column', () => {
  it('is one clean line per stock, in the wearer’s own order', () => {
    expect(buildStockColumn(input(), rightGeo)).toBe(
      [
        '삼성전자 55,200 ▼1.2% 내 -1.4%',
        'HLB 26,950 ▼4.3%',
        '엔비디아 $135.20 ▼1.8% 내 -0.2%',
        '코스피 2,480.54 ▼0.7%',
      ].join('\n'),
    )
  })

  it('fits six stocks in the box, one per line', () => {
    const entries = parseStocks(
      ['삼성전자@56000', 'HLB', '엔비디아@135.5', '코스피', '테슬라', '애플'].join('\n'),
    )
    const quotes = [
      ...RELAY_QUOTES,
      { symbol: 'TSLA', label: '테슬라', currency: 'USD', price: 420.1, changePercent: 2.2, ok: true },
      { symbol: 'AAPL', label: '애플', currency: 'USD', price: 280.1, changePercent: 0.4, ok: true },
    ]
    const body = buildStockColumn(input({ entries, quotes }), rightGeo)
    const lines = body.split('\n')
    expect(lines).toHaveLength(6)
    expect(lines[4]).toBe('테슬라 $420.10 ▲2.2%')
    for (const line of lines) expect(getTextWidth(line)).toBeLessThanOrEqual(rightGeo.maxWidth)
  })

  it('says something useful before the first quote arrives, and with no stocks', () => {
    expect(buildStockColumn(input({ quotes: [] }), rightGeo)).toContain('삼성전자 —')
    expect(buildStockColumn(input({ entries: [] }), rightGeo)).toBe('종목을 설정에서 넣어 주세요')
  })

  it('closes with the one gesture the idle lens has', () => {
    expect(buildDashboardStatus()).toBe('시세 · 두 번 톡: 접기')
    // 1.2.1: the gesture is the wearer's, so the caller says what it is.
    expect(buildDashboardStatus('톡: 말하기 · 두 번 톡: 접기')).toBe('시세 · 톡: 말하기 · 두 번 톡: 접기')
    expect(getTextWidth(buildDashboardStatus())).toBeLessThanOrEqual(statusGeo.maxWidth)
  })
})

describe('슬림 3줄', () => {
  it('puts the clock, the sky and both rates on one line', () => {
    expect(slimHeader(input(), slimGeo)).toBe('11:40 · 다낭 맑음 30° · $1,325 · 100동 5.09')
  })

  it('opens that line with the four tabs, since the strip has no status bar', () => {
    // 1.2.1: the wearer must still see all four tabs in the slim shape.
    expect(slimHeader({ ...input(), tabs: '[비서] 사진 뉴스 소리' }, slimGeo)).toBe(
      '[비서] 사진 뉴스 소리 · 11:40 · 다낭 맑음 30° · $1,325 · 100동 5.09',
    )
    // A longer place drops the rates first: the tabs and the clock never go.
    const long = slimHeader(
      {
        ...input(),
        tabs: '[비서] 사진 뉴스 소리',
        weather: { place: { name: '호치민시 벤탄시장' }, tempC: 33, code: 0 },
      },
      slimGeo,
    )
    expect(long.startsWith('[비서] 사진 뉴스 소리 · 11:40')).toBe(true)
    expect(getTextWidth(long)).toBeLessThanOrEqual(slimGeo.maxWidth)
  })

  it('and two stocks per line under it — three lines, nothing more', () => {
    const body = buildSlimDashboard(input(), slimGeo)
    const lines = body.split('\n')
    expect(lines).toHaveLength(3)
    expect(lines[0]).toBe('11:40 · 다낭 맑음 30° · $1,325 · 100동 5.09')
    expect(lines[1]).toContain('삼성전자')
    expect(lines[1]).toContain(' ▼1.2%')
    expect(lines[1]).toContain(' · ')
    expect(lines[1]).toContain('HLB')
    expect(lines[2]).toContain('엔비디아')
    expect(lines[2]).toContain('코스피')
    for (const line of lines) expect(getTextWidth(line)).toBeLessThanOrEqual(slimGeo.maxWidth)
  })

  it('leaves most of the lens empty: three short lines in a ninety-six pixel box', () => {
    const box = lensContainers('slimTop')[0]
    expect(box.y).toBe(0)
    expect(box.height).toBe(96)
    expect(lensContainers('slimBottom')[0].y).toBe(288 - 96)
    // 96 of 288 pixels is a third of the lens; the other two thirds stay clear.
    expect(box.height / 288).toBeLessThan(0.34)
    expect(buildSlimDashboard(input(), slimGeo).split('\n').length).toBe(3)
  })

  it('takes a city from settings, and the home city when none is set', () => {
    expect(dashboardCity('하노이')).toEqual({ label: '하노이', query: '하노이' })
    // 1.4.3: nothing pinned means the last-resort city, not the old trip.
    expect(dashboardCity('')).toEqual({ label: '광주', query: 'Gwangju' })
  })
})

describe('the shapes the wearer can choose', () => {
  it('offers two columns first, then the two slim strips, then off', () => {
    expect(DASHBOARD_MODES).toEqual(['cols2', 'slimTop', 'slimBottom', 'off'])
  })

  it('gives every shape the geometry it was designed with', () => {
    const cols = lensContainers('cols2')
    expect(cols.map((b) => [b.id, b.x, b.y, b.width, b.height])).toEqual([
      [3, 0, 0, 172, 224],
      [4, 180, 0, 396, 248],
      [1, 0, 252, 576, 36],
    ])
    // Exactly one box takes the tap, and it is the stocks on the right.
    expect(cols.filter((b) => b.capture).map((b) => b.id)).toEqual([4])
    expect(lensContainers('slimTop').map((b) => [b.y, b.height])).toEqual([[0, 96]])
    expect(lensContainers('slimBottom').map((b) => [b.y, b.height])).toEqual([[192, 96]])
    // Folded: one empty box over the whole lens.
    expect(lensContainers('blank')).toHaveLength(1)
    expect(lensContainers('blank')[0].height).toBe(288)
  })

  it('sizes the text area from border and padding, not the outer box', () => {
    expect(leftGeo.maxWidth).toBe(158)
    expect(rightGeo.maxWidth).toBe(384)
    expect(slimGeo.maxWidth).toBe(564)
    expect(leftGeo.maxLines).toBe(7)
    expect(slimGeo.maxLines).toBe(3)
  })
})
