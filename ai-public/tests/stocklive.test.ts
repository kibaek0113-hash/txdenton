import { describe, expect, it } from 'vitest'
import {
  buildStockAnswer,
  isLiveRefusal,
  keepLiveNumbers,
  namesStock,
  quoteBlock,
  readStockLive,
  stockSymbolsInText,
  timeLabel,
  withTopic,
} from '../src/stocklive'
import type { QuoteSnapshot } from '../src/dashboard'
import { parseStocks, type StockEntry } from '../src/stocks'

const RELAY = 'https://txdenton.vercel.app/api/relay'

const ENTRIES: StockEntry[] = parseStocks(
  ['삼성전자(005930.KS)@170000', 'HLB(028300.KQ)', '엔비디아(NVDA)', '코스피(^KS11)'].join('\n'),
)

const QUOTES = [
  { symbol: '005930.KS', label: '삼성전자', currency: 'KRW', price: 175900, changePercent: -5.9, ok: true },
  { symbol: '028300.KQ', label: 'HLB', currency: 'KRW', price: 24000, changePercent: 1.2, ok: true },
  { symbol: 'NVDA', label: '엔비디아', currency: 'USD', price: 135.2, changePercent: 0, ok: true },
  { symbol: '^KS11', label: '코스피', currency: 'KRW', price: 2480.54, changePercent: 0.3, ok: true },
]

// 1.4.3: a quote is stamped on the wearer's own clock, so this is a local 10:00
// (the ISO string differs by machine, the label does not).
const UPDATED = new Date(2026, 11, 13, 10, 0).toISOString()

function snapshot(quotes = QUOTES, updatedAt = UPDATED): QuoteSnapshot {
  return { quotes: quotes.map((q) => ({ ...q })), fx: { usdKrw: 1325, vnd100Krw: 5.09 }, updatedAt }
}

function quoteResponse(quotes = QUOTES, updatedAt = UPDATED): Response {
  return new Response(JSON.stringify({ ok: true, quotes, fx: { usdKrw: 1325 }, updatedAt }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
}

/** Just after the snapshot was fetched: still fresh. */
const NOW = new Date(Date.parse(UPDATED) + 30_000)
/** Ten minutes later: past the minute the relay caches for. */
const LATER = new Date(Date.parse(UPDATED) + 10 * 60_000)

describe('reading a stock question (1.2.3)', () => {
  it('finds the stocks a sentence names, by the names people use', () => {
    expect(stockSymbolsInText('삼성전자 주가 어때')).toEqual(['005930.KS'])
    expect(stockSymbolsInText('내 종목 시세 알려 줘')).toEqual([])
    expect(stockSymbolsInText('코스피랑 NVDA')).toEqual(['^KS11', 'NVDA'])
  })

  it('reads a longer name before a shorter one inside it', () => {
    // 삼성SDI is its own stock; the 삼성 in it must not add 삼성전자 as well.
    expect(stockSymbolsInText('삼성SDI 주가')).toEqual(['006400.KS'])
    expect(stockSymbolsInText('삼성바이오로직스 어때')).toEqual(['207940.KS'])
  })

  it('recognises the wearer talking about their own list', () => {
    expect(namesStock('내 종목 시세 어때', ENTRIES)).toBe(true)
    expect(namesStock('내가 넣어놓은 종목 있잖아', ENTRIES)).toBe(true)
    expect(namesStock('삼성전자 얼마야', ENTRIES)).toBe(true)
    expect(namesStock('테슬라 어때', ENTRIES)).toBe(false)
    expect(namesStock('재밌는 얘기 해 줘', ENTRIES)).toBe(false)
  })
})

describe('the numbers as an answer, with no model', () => {
  it('leads with the price and the day’s move', () => {
    const a = buildStockAnswer([ENTRIES[0]], [QUOTES[0]], { updatedAt: UPDATED })
    expect(a.headline).toBe('삼성전자 175,900원 ▼5.9%')
    expect(a.lines).toEqual(['삼성전자 175,900원 ▼5.9% 내 +3.5%'])
    expect(a.detail).toBe(
      '삼성전자는 지금 175,900원인데 어제보다 5.9% 내렸어요. 내 평균 170,000원보다 3.5% 위예요.',
    )
  })

  it('says an index in points, with no 원 and no purchase price', () => {
    const a = buildStockAnswer([ENTRIES[3]], [QUOTES[3]], { updatedAt: UPDATED })
    expect(a.lines[0]).toBe('코스피 2,480.54 ▲0.3%')
    expect(a.detail).toBe('코스피는 지금 2,480.54포인트인데 어제보다 0.3% 올랐어요.')
  })

  it('says a flat day as flat, and a dollar stock in dollars', () => {
    const a = buildStockAnswer([ENTRIES[2]], [QUOTES[2]], { updatedAt: UPDATED })
    expect(a.lines[0]).toBe('엔비디아 $135.20 0.0%')
    expect(a.detail).toBe('엔비디아는 지금 $135.20인데 어제와 거의 같아요.')
  })

  it('keeps going when one quote failed, and counts the stocks', () => {
    const a = buildStockAnswer(ENTRIES, [QUOTES[0], QUOTES[2], QUOTES[3]], { updatedAt: UPDATED })
    expect(a.headline).toBe('4종목 · 삼성전자 ▼5.9%')
    expect(a.lines).toContain('HLB 시세를 못 받았어요')
    expect(a.detail).toContain('HLB는 지금 시세를 못 받았어요.')
  })

  it('says how old the numbers are instead of hiding it', () => {
    const a = buildStockAnswer([ENTRIES[1]], [QUOTES[1]], { updatedAt: UPDATED, stale: true })
    expect(a.detail).toContain('12.13 10:00에 받은 값이라 지금과 조금 다를 수 있어요.')
  })

  it('never makes a price the wearer did not ask for', () => {
    const a = buildStockAnswer([ENTRIES[0]], [], { updatedAt: UPDATED })
    expect(a.headline).toBe('지금 시세를 받지 못했어요')
    expect(a.lines).toEqual(['삼성전자 시세를 못 받았어요'])
  })
})

describe('the block the model reads', () => {
  it('labels the list, the relay and the minute it was fetched', () => {
    const block = quoteBlock([ENTRIES[0]], [QUOTES[0]], { updatedAt: UPDATED })
    expect(block.split('\n')[0]).toBe('[LIVE] 내 종목 시세 — 중계 서버에서 방금 받은 값 (12.13 10:00 기준)')
    expect(block).toContain('삼성전자 (005930.KS): 175,900원 ▼5.9% · 내 평균 170,000원 대비 +3.5%')
  })

  it('marks a stale block as old, and a failed quote as failed', () => {
    const block = quoteBlock(ENTRIES, [QUOTES[0]], { updatedAt: UPDATED, stale: true })
    expect(block).toContain('조금 전에 받은 값 (12.13 10:00)')
    expect(block).toContain('HLB (028300.KQ): 시세를 받지 못했어요')
  })
})

describe('where the quotes come from', () => {
  it('reuses the dashboard’s fresh snapshot without asking the relay', async () => {
    let relayCalls = 0
    let refreshes = 0
    const fetchFn = (async () => {
      relayCalls++
      return quoteResponse()
    }) as unknown as typeof fetch
    const live = await readStockLive({
      entries: ENTRIES,
      question: '주식, 시세',
      relayUrl: RELAY,
      fetchFn,
      now: NOW,
      cache: {
        snapshot: snapshot(),
        refresh: async () => {
          refreshes++
          return null
        },
      },
    })
    expect(relayCalls).toBe(0)
    expect(refreshes).toBe(0)
    expect(live?.stale).toBe(false)
    expect(live?.entries).toHaveLength(4)
  })

  it('refreshes a snapshot that is older than the relay’s minute', async () => {
    const fresh = QUOTES.map((q) => (q.symbol === '005930.KS' ? { ...q, price: 180000 } : q))
    let refreshes = 0
    const live = await readStockLive({
      entries: ENTRIES,
      question: '삼성전자 주가',
      relayUrl: RELAY,
      now: LATER,
      cache: {
        snapshot: snapshot(),
        refresh: async () => {
          refreshes++
          return snapshot(fresh, '2026-12-13T03:10:00Z')
        },
      },
    })
    expect(refreshes).toBe(1)
    expect(live?.answer.lines[0]).toContain('180,000원')
  })

  it('asks the relay itself when the dashboard has nothing', async () => {
    const calls: string[] = []
    const fetchFn = (async (input: RequestInfo | URL) => {
      calls.push(String(input))
      return quoteResponse()
    }) as unknown as typeof fetch
    const live = await readStockLive({
      entries: ENTRIES,
      question: '삼성전자 주가 어때',
      relayUrl: RELAY,
      fetchFn,
      now: NOW,
    })
    expect(calls).toHaveLength(1)
    expect(calls[0]).toContain('action=quote')
    expect(calls[0]).toContain('symbols=005930.KS')
    expect(live?.entries.map((e) => e.symbol)).toEqual(['005930.KS'])
    expect(live?.covered).toBe(true)
  })

  it('keeps the last good numbers when the relay does not answer', async () => {
    const fetchFn = (async () => new Response('down', { status: 502 })) as unknown as typeof fetch
    const live = await readStockLive({
      entries: ENTRIES,
      question: '내 종목 시세',
      relayUrl: RELAY,
      fetchFn,
      now: LATER,
      cache: { snapshot: snapshot() },
    })
    expect(live?.stale).toBe(true)
    expect(live?.block).toContain('조금 전에 받은 값')
  })

  it('says nothing when there is no list, and nothing when the relay fails cold', async () => {
    const fetchFn = (async () => new Response('down', { status: 502 })) as unknown as typeof fetch
    expect(await readStockLive({ entries: [], question: '주식 시세', relayUrl: RELAY, fetchFn })).toBeNull()
    expect(
      await readStockLive({ entries: ENTRIES, question: '주식 시세', relayUrl: RELAY, fetchFn, now: NOW }),
    ).toBeNull()
  })

  it('does not claim a stock the wearer does not have', async () => {
    const live = await readStockLive({
      entries: ENTRIES,
      question: '테슬라 주가 어때',
      relayUrl: RELAY,
      now: NOW,
      cache: { snapshot: snapshot() },
    })
    expect(live?.missing).toEqual(['TSLA'])
    expect(live?.covered).toBe(false)
    // The dashboard stocks still ride along, for the model to mention them.
    expect(live?.block).toContain('삼성전자 (005930.KS)')
  })
})

describe('the model’s answer against the numbers it was given', () => {
  const live = {
    entries: [ENTRIES[0]],
    quotes: [QUOTES[0]],
    asked: ['005930.KS'],
    missing: [],
    updatedAt: UPDATED,
    stale: false,
    covered: true,
    answer: buildStockAnswer([ENTRIES[0]], [QUOTES[0]], { updatedAt: UPDATED }),
    block: quoteBlock([ENTRIES[0]], [QUOTES[0]], { updatedAt: UPDATED }),
  }

  it('knows the sentence that must never be the answer (1.2.3)', () => {
    expect(isLiveRefusal('실시간 주식 시세는 확인이 어려워요')).toBe(true)
    expect(isLiveRefusal('지금 시세는 확인할 수 없어요')).toBe(true)
    expect(isLiveRefusal('실시간 데이터가 없어요')).toBe(true)
    expect(isLiveRefusal('삼성전자는 175,900원이고 5.9% 내렸어요')).toBe(false)
  })

  it('replaces a refusal with the numbers', () => {
    const kept = keepLiveNumbers(
      { headline: '실시간 주식 시세는 확인이 어려워요', lines: ['지금은 확인이 어려워요'], detail: '확인이 어려워요.' },
      live,
    )
    expect(kept.headline).toBe('삼성전자 175,900원 ▼5.9%')
  })

  it('replaces an answer that ignored the block and used no number', () => {
    const kept = keepLiveNumbers(
      { headline: '삼성전자는 요즘 힘들어 보여요', lines: ['반도체가 안 좋아요'], detail: '조금 더 지켜보세요.' },
      live,
    )
    expect(kept.detail).toContain('175,900원')
  })

  it('keeps the model’s own words when it used the numbers', () => {
    const answer = {
      headline: '삼성전자 175,900원, 5.9% 빠졌어요',
      lines: ['어제보다 5.9% 내렸어요'],
      detail: '삼성전자는 지금 175,900원으로 어제보다 5.9% 내렸어요.',
    }
    expect(keepLiveNumbers(answer, live)).toBe(answer)
  })
})

describe('small helpers', () => {
  it('writes the wearer’s clock, not UTC', () => {
    expect(timeLabel(UPDATED)).toBe('12.13 10:00')
    expect(timeLabel('nonsense')).toBe('')
  })

  it('picks the topic particle a Korean speaker would say', () => {
    expect(withTopic('삼성전자')).toBe('삼성전자는')
    expect(withTopic('코스피')).toBe('코스피는')
    expect(withTopic('엔비디아')).toBe('엔비디아는')
    expect(withTopic('HLB')).toBe('HLB는')
  })
})
