// 1.5.2: textContainerUpgrade writes are batched every 120 ms so a burst of lens
// updates (status + body, interim subtitles, price ticks) becomes one write per
// box carrying only the newest text — the HomeLabs fix for BLE stutter.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { TEXT_BATCH_MS, createTextBatcher, type TextUpdate } from '../src/glasses'

afterEach(() => {
  vi.useRealTimers()
})

describe('120 ms textContainerUpgrade batching', () => {
  it('waits 120 ms and sends only the last content of a burst', async () => {
    vi.useFakeTimers()
    const sent: TextUpdate[] = []
    const batcher = createTextBatcher(async (u) => {
      sent.push(u)
    })
    expect(TEXT_BATCH_MS).toBe(120)
    batcher.setText(2, 'body', '첫 줄')
    vi.advanceTimersByTime(40)
    batcher.setText(2, 'body', '둘째 줄')
    vi.advanceTimersByTime(40)
    batcher.setText(2, 'body', '마지막 줄')
    expect(sent).toEqual([])
    await vi.advanceTimersByTimeAsync(39)
    expect(sent).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    expect(sent).toEqual([{ id: 2, name: 'body', content: '마지막 줄' }])
  })

  it('keeps the window open for later changes instead of starving them (one write per 120 ms)', async () => {
    vi.useFakeTimers()
    const sent: TextUpdate[] = []
    const batcher = createTextBatcher(async (u) => {
      sent.push(u)
    })
    batcher.setText(2, 'body', 'a')
    await vi.advanceTimersByTimeAsync(120)
    expect(sent.map((s) => s.content)).toEqual(['a'])
    batcher.setText(2, 'body', 'b')
    await vi.advanceTimersByTimeAsync(60)
    batcher.setText(2, 'body', 'c')
    await vi.advanceTimersByTimeAsync(60)
    expect(sent.map((s) => s.content)).toEqual(['a', 'c'])
  })

  it('batches each box separately and skips a write that changes nothing', async () => {
    vi.useFakeTimers()
    const sent: TextUpdate[] = []
    const batcher = createTextBatcher(async (u) => {
      sent.push(u)
    })
    batcher.setText(1, 'status', '듣는 중')
    batcher.setText(2, 'body', 'Xin chào')
    await vi.advanceTimersByTimeAsync(120)
    expect(sent.map((s) => [s.id, s.content])).toEqual([
      [1, '듣는 중'],
      [2, 'Xin chào'],
    ])
    batcher.setText(2, 'body', 'Xin chào')
    await vi.advanceTimersByTimeAsync(120)
    expect(sent).toHaveLength(2)
  })

  it('drops queued text when the page is rebuilt, and flushes on demand', async () => {
    vi.useFakeTimers()
    const sent: TextUpdate[] = []
    const batcher = createTextBatcher(async (u) => {
      sent.push(u)
    })
    batcher.setText(2, 'body', 'old page')
    batcher.cancel()
    await vi.advanceTimersByTimeAsync(200)
    expect(sent).toEqual([])

    batcher.setText(2, 'body', 'now')
    await batcher.flush()
    expect(sent).toEqual([{ id: 2, name: 'body', content: 'now' }])
  })
})
