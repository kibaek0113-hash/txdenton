// 📈 The idle dashboard's wording and numbers, without a screen or a network:
// the default list, what a typed line means, what currency a quote is shown in,
// and the six lines the wearer reads on the lens.

import { getTextWidth } from '@evenrealities/pretext'
import { describe, expect, it } from 'vitest'
import { bodyGeometry } from '../src/glasses'
import {
  DEFAULT_STOCK_LINES,
  DEFAULT_STOCK_SYMBOLS,
  KNOWN_LABELS,
  MAX_STOCKS,
  buildDashHeader,
  buildDashboardStatus,
  buildDashboardText,
  dashboardCity,
  formatPercent,
  formatPrice,
  fxLine,
  groupNumber,
  isIndex,
  parseStockLine,
  parseStocks,
  profitPercent,
  stockLine,
  stockSymbols,
} from '../src/stocks'

const geo = { ...bodyGeometry(), measure: getTextWidth }

const RELAY_QUOTES = [
  { symbol: '005930.KS', label: '삼성전자', currency: 'KRW', price: 55200, changePercent: -1.2, ok: true },
  { symbol: '028300.KQ', label: 'HLB', currency: 'KRW', price: 26950, changePercent: -4.3, ok: true },
  { symbol: 'NVDA', label: '엔비디아', currency: 'USD', price: 135.2, changePercent: -1.8, ok: true },
  { symbol: '^KS11', label: '코스피', currency: 'KRW', price: 2480.54, changePercent: -0.7, ok: true },
]

const FX = { usdKrw: 1324.53, vnd100Krw: 5.09 }

describe('the default list', () => {
  it('is 삼성전자 · HLB · 엔비디아 · 코스피, in that order', () => {
    expect(DEFAULT_STOCK_SYMBOLS).toEqual(['005930.KS', '028300.KQ', 'NVDA', '^KS11'])
    const entries = parseStocks(DEFAULT_STOCK_LINES)
    expect(entries.map((e) => e.symbol)).toEqual(DEFAULT_STOCK_SYMBOLS)
    expect(entries.map((e) => e.label)).toEqual(['삼성전자', 'HLB', '엔비디아', '코스피'])
    // A fresh list has no purchase price to compare against.
    expect(entries.every((e) => e.avgPrice === 0)).toBe(true)
  })

  it('shows a blank list as the default one, so the lens is never empty by accident', () => {
    expect(stockSymbols(parseStocks(''))).toEqual(DEFAULT_STOCK_SYMBOLS)
    expect(stockSymbols(parseStocks('   \n  '))).toEqual(DEFAULT_STOCK_SYMBOLS)
  })
})

describe('parseStocks', () => {
  it('reads the forms the settings hint shows', () => {
    expect(parseStockLine('삼성전자(005930.KS)@56000')).toEqual({
      symbol: '005930.KS',
      label: '삼성전자',
      avgPrice: 56000,
      customLabel: true,
    })
    // A short symbol a typist wrote: the well-known Korean name fills in.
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

  it('takes the average price in the stock’s own currency (1000.5 stays 1000.5)', () => {
    expect(parseStockLine('NVDA@135.5')?.avgPrice).toBe(135.5)
    expect(parseStockLine('삼성전자(005930.KS)@55,000원')?.avgPrice).toBe(55000)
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

  it('reads only symbols when the relay is asked (a purchase price stays home)', () => {
    const entries = parseStocks('삼성전자(005930.KS)@56000\n엔비디아(NVDA)@135.5\n코스피(^KS11)')
    expect(stockSymbols(entries)).toEqual(['005930.KS', 'NVDA', '^KS11'])
    expect(stockSymbols(entries).join(',')).not.toContain('56000')
    expect(stockSymbols(entries).join(',')).not.toContain('135.5')
  })
})

describe('money on the lens', () => {
  it('writes a Korean price in 원, a US price in dollars, an index in points', () => {
    expect(formatPrice(55200, 'KRW', '005930.KS')).toBe('55,200원')
    expect(formatPrice(135.2, 'USD', 'NVDA')).toBe('$135.20')
    expect(formatPrice(2480.54, 'KRW', '^KS11')).toBe('2,480.54')
    expect(formatPrice(1324.53, 'KRW', '^KS11')).toBe('1,324.53')
    expect(formatPrice(null, 'KRW', '005930.KS')).toBe('—')
    expect(formatPrice(undefined, 'USD', 'NVDA')).toBe('—')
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

  it('works out my return against the price I typed', () => {
    expect(profitPercent(55200, 56000)).toBeCloseTo(-1.43, 2)
    expect(profitPercent(110, 100)).toBeCloseTo(10, 5)
    expect(profitPercent(100, 0)).toBeNull()
    expect(profitPercent(null, 100)).toBeNull()
    expect(isIndex('^KS11')).toBe(true)
    expect(isIndex('NVDA')).toBe(false)
  })
})

describe('a stock line', () => {
  const samsung = parseStockLine('삼성전자(005930.KS)@56000')!
  const nvidia = parseStockLine('엔비디아(NVDA)@135.5')!
  const kospi = parseStockLine('코스피(^KS11)')!

  it('shows today’s move and, with an average price, my own return', () => {
    expect(stockLine(RELAY_QUOTES[0], samsung, geo)).toBe('삼성전자 55,200원 (-1.2%) | 내 -1.4%')
    expect(stockLine(RELAY_QUOTES[2], nvidia, geo)).toBe('엔비디아 $135.20 (-1.8%) | 내 -0.2%')
  })

  it('leaves out my return when no average price was typed, and for an index', () => {
    expect(stockLine(RELAY_QUOTES[1], parseStockLine('HLB(028300.KQ)')!, geo)).toBe('HLB 26,950원 (-4.3%)')
    expect(stockLine(RELAY_QUOTES[3], kospi, geo)).toBe('코스피 2,480.54 (-0.7%)')
  })

  it('says so instead of inventing a price when the quote failed', () => {
    expect(stockLine({ symbol: 'NVDA', ok: false }, nvidia, geo)).toBe('엔비디아 —')
    expect(stockLine(undefined, samsung, geo)).toBe('삼성전자 —')
  })

  it('drops to the shorter forms rather than running off the lens', () => {
    const narrow = { maxWidth: 260, measure: getTextWidth }
    const full = stockLine(RELAY_QUOTES[0], samsung, geo)
    expect(getTextWidth(full)).toBeLessThanOrEqual(geo.maxWidth)
    const clipped = stockLine(RELAY_QUOTES[0], samsung, narrow)
    expect(getTextWidth(clipped)).toBeLessThanOrEqual(narrow.maxWidth)
    expect(clipped).not.toContain('내 ')
  })
})

describe('the dashboard body', () => {
  const entries = parseStocks('삼성전자(005930.KS)@56000\nHLB(028300.KQ)\n엔비디아(NVDA)@135.5\n코스피(^KS11)')
  const now = new Date(2026, 11, 13, 11, 20)
  const weather = { place: { name: '다낭' }, tempC: 28.4, code: 0 }

  it('opens with one line of clock and weather', () => {
    expect(buildDashHeader(new Date(2026, 11, 13, 9, 5), weather)).toBe('09:05 · 다낭 맑음 28도')
    expect(buildDashHeader(now, null)).toBe('11:20 · 다낭')
    expect(buildDashHeader(now, { place: { name: '하노이' }, tempC: 21, code: 3 })).toBe(
      '11:20 · 하노이 흐림 21도',
    )
    expect(buildDashHeader(now, { tempC: 20 })).toBe('11:20 · 다낭 20도')
  })

  it('is the header, one line per stock, the rates, in six short lines', () => {
    const body = buildDashboardText(entries, RELAY_QUOTES, FX, geo, { now, weather })
    const lines = body.split('\n')
    expect(lines[0]).toBe('11:20 · 다낭 맑음 28도')
    expect(lines[1]).toBe('삼성전자 55,200원 (-1.2%) | 내 -1.4%')
    expect(lines[2]).toBe('HLB 26,950원 (-4.3%)')
    expect(lines[3]).toBe('엔비디아 $135.20 (-1.8%) | 내 -0.2%')
    expect(lines[4]).toBe('코스피 2,480.54 (-0.7%)')
    expect(lines[5]).toBe('달러 1,324.5원 · 100동 5.09원')
    expect(lines).toHaveLength(6)
    for (const line of lines) expect(getTextWidth(line)).toBeLessThanOrEqual(geo.maxWidth)
    // Six lines into nine: the default list never has to be scrolled.
    expect(lines.length).toBeLessThanOrEqual(geo.maxLines)
  })

  it('keeps the gesture that brings a put-away answer back', () => {
    const body = buildDashboardText(entries, RELAY_QUOTES, FX, geo, {
      now,
      weather,
      hasLastAnswer: true,
    })
    expect(body.split('\n').at(-1)).toBe('두 번 톡: 방금 답 보기')
    expect(buildDashboardStatus({ hasLastAnswer: true })).toContain('지난 답')
    expect(buildDashboardStatus()).toContain('질문')
  })

  it('still says something useful before the first quote arrives', () => {
    const body = buildDashboardText(entries, [], null, geo, { now, weather })
    expect(body).toContain('삼성전자 —')
    expect(body).not.toContain('달러')
    expect(buildDashboardText([], [], null, geo, { now, weather })).toContain('종목을 설정에서 넣어 주세요')
  })

  it('takes a city from settings, and 다낭 when none is set', () => {
    expect(dashboardCity('하노이')).toEqual({ label: '하노이', query: '하노이' })
    expect(dashboardCity('')).toEqual({ label: '다낭', query: 'Da Nang' })
    expect(fxLine({ usdKrw: 1324.53, vnd100Krw: 5.086 })).toBe('달러 1,324.5원 · 100동 5.09원')
    expect(fxLine({ usdKrw: 1324.53 })).toBe('달러 1,324.5원')
    expect(fxLine(null)).toBe('')
  })
})
