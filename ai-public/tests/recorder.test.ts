import { describe, expect, it } from 'vitest'
import {
  DEFAULT_SILENCE_MS,
  MAX_RECORD_MS,
  Recorder,
  TRAILING_TAIL_MS,
  pcmToInt16,
  rms,
  SAMPLE_RATE,
  trimTrailingSilence,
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

function tone(amp: number, ms: number): Int16Array {
  return new Int16Array(Math.round((SAMPLE_RATE * ms) / 1000)).fill(amp)
}

function concat(...parts: Int16Array[]): Int16Array {
  const out = new Int16Array(parts.reduce((n, p) => n + p.length, 0))
  let off = 0
  for (const p of parts) {
    out.set(p, off)
    off += p.length
  }
  return out
}

describe('trimTrailingSilence', () => {
  const speech = Math.round((SAMPLE_RATE * 400) / 1000)
  const tail = Math.round((SAMPLE_RATE * TRAILING_TAIL_MS) / 1000)

  it('cuts Bluetooth hiss after the last word, keeping a short tail', () => {
    const pcm = concat(tone(1500, 400), tone(10, 600))
    const out = trimTrailingSilence(pcm)
    expect(out.length).toBeLessThan(pcm.length)
    expect(out.length).toBeGreaterThanOrEqual(speech)
    // 400 ms of speech + the 200 ms pad, give or take one 20 ms frame.
    expect(out.length).toBeLessThanOrEqual(speech + tail + Math.round(SAMPLE_RATE * 0.02))
  })

  it('leaves a recording that is still loud at the end alone', () => {
    const pcm = tone(1500, 400)
    expect(trimTrailingSilence(pcm)).toBe(pcm)
  })

  it('leaves a recording with no speech alone, so “too short” still sees it', () => {
    const pcm = tone(10, 400)
    expect(trimTrailingSilence(pcm)).toBe(pcm)
  })

  it('leaves a tail shorter than the pad alone', () => {
    const pcm = concat(tone(1500, 400), tone(5, 100))
    expect(trimTrailingSilence(pcm)).toBe(pcm)
  })
})

describe('recording defaults', () => {
  it('ends the question after 0.8 s of quiet, not 1.2 s of hiss', () => {
    expect(DEFAULT_SILENCE_MS).toBe(800)
  })
})
