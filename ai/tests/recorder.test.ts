import { describe, expect, it } from 'vitest'
import {
  MAX_RECORD_MS,
  Recorder,
  pcmToInt16,
  rms,
  SAMPLE_RATE,
} from '../src/recorder'

/** 100 ms of a steady tone at `amp`. */
function chunk(amp: number, ms = 100): Uint8Array {
  const n = Math.round((SAMPLE_RATE * ms) / 1000)
  const a = new Int16Array(n).fill(amp)
  return new Uint8Array(a.buffer)
}

describe('pcm helpers', () => {
  it('reads little-endian signed samples', () => {
    const bytes = new Uint8Array([0x00, 0x00, 0xff, 0xff, 0x10, 0x00])
    expect(Array.from(pcmToInt16(bytes))).toEqual([0, -1, 16])
  })

  it('measures loudness', () => {
    expect(rms(new Int16Array([0, 0, 0]))).toBe(0)
    expect(rms(new Int16Array([1000, -1000]))).toBe(1000)
  })
})

describe('Recorder', () => {
  it('collects the audio it is given', () => {
    const r = new Recorder({ autoStop: false })
    r.push(chunk(1000))
    r.push(chunk(1000))
    expect(r.ms).toBe(200)
    expect(r.finish()).toHaveLength(SAMPLE_RATE * 0.2)
  })

  it('sends the question by itself after the wearer pauses', () => {
    const r = new Recorder({ silenceMs: 300, minSpeechMs: 100 })
    expect(r.push(chunk(1200))).toBe(false)
    expect(r.heard).toBe(true)
    expect(r.push(chunk(1100))).toBe(false)
    // 300 ms of quiet ends the question.
    expect(r.push(chunk(10))).toBe(false)
    expect(r.push(chunk(10))).toBe(false)
    expect(r.push(chunk(10))).toBe(true)
    expect(r.done).toBe(true)
  })

  it('never auto-sends a quiet room, however long it listens', () => {
    const r = new Recorder({ silenceMs: 200 })
    for (let i = 0; i < 30; i++) r.push(chunk(5))
    expect(r.heard).toBe(false)
    expect(r.done).toBe(false)
  })

  it('still sends when auto-send is off after the tap (finish is called)', () => {
    const r = new Recorder({ autoStop: false, silenceMs: 100 })
    r.push(chunk(1200))
    for (let i = 0; i < 10; i++) r.push(chunk(5))
    expect(r.done).toBe(false)
    expect(r.finish().length).toBeGreaterThan(0)
  })

  it('stops at the hard cap so a stuck mic cannot run forever', () => {
    const r = new Recorder({ autoStop: false, maxMs: 300 })
    r.push(chunk(1200))
    expect(r.push(chunk(1200))).toBe(false)
    expect(r.push(chunk(1200))).toBe(true)
    expect(r.ms).toBeGreaterThanOrEqual(300)
    expect(MAX_RECORD_MS).toBe(20000)
  })

  it('reports a level for the meter and resets for the next question', () => {
    const r = new Recorder({ autoStop: false })
    r.push(chunk(1600))
    expect(r.level).toBeGreaterThan(0.9)
    r.push(chunkZero())
    expect(r.level).toBe(0)
    r.reset()
    expect(r.ms).toBe(0)
    expect(r.heard).toBe(false)
    expect(r.finish()).toHaveLength(0)
  })

  it('ignores an empty chunk', () => {
    const r = new Recorder()
    expect(r.push(new Uint8Array(0))).toBe(false)
    expect(r.ms).toBe(0)
  })
})

function chunkZero(): Uint8Array {
  return new Uint8Array(new Int16Array(1600).buffer)
}
