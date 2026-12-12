// Records one question: collects the PCM the glasses (or the phone) hand over,
// follows its loudness for the level bar, and decides when the wearer has
// stopped talking.
//
// The tap starts the question and a second tap sends it, so silence detection is
// only a convenience: when the wearer pauses for `silenceMs` after speaking, the
// recorder says so and the app sends what it has. Pure logic (time is measured in
// samples), so the auto-send rule is unit tested without a microphone.

export const SAMPLE_RATE = 16000

export interface RecorderOptions {
  /** Send by itself when the wearer pauses (the tap still works when false). */
  autoStop?: boolean
  /** A pause this long ends the question. */
  silenceMs?: number
  /** This much loud audio must be heard before a pause can end the question. */
  minSpeechMs?: number
  /** Hard cap: a stuck microphone can never make an endless request. */
  maxMs?: number
  /** Absolute RMS floor for "the wearer is speaking" (int16 samples). */
  minRms?: number
  /** How far above the learned room noise speech must be. */
  noiseFactor?: number
}

export const DEFAULT_SILENCE_MS = 800
export const MIN_SPEECH_MS = 240
export const MAX_RECORD_MS = 20000
export const MIN_RMS = 110
export const NOISE_FACTOR = 1.8
/** Length of one loudness frame used when trimming the end of a recording. */
export const TRIM_FRAME_MS = 20
/** Silence kept after the last loud frame so a word's tail is never cut. */
export const TRAILING_TAIL_MS = 200

const toSamples = (v: number) => Math.round((v * SAMPLE_RATE) / 1000)

export function pcmToInt16(bytes: Uint8Array): Int16Array {
  const n = Math.floor(bytes.length / 2)
  const out = new Int16Array(n)
  for (let i = 0; i < n; i++) {
    const v = (bytes[i * 2] | (bytes[i * 2 + 1] << 8)) & 0xffff
    out[i] = v >= 0x8000 ? v - 0x10000 : v
  }
  return out
}

export function rms(samples: Int16Array): number {
  if (!samples.length) return 0
  let sum = 0
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i]
  return Math.sqrt(sum / samples.length)
}

/**
 * Cuts the quiet tail off a finished recording, keeping `tailMs` of it.
 *
 * Whisper invents whole sentences out of a second of Bluetooth hiss after the
 * question, so the 800 ms pause is not the only thing to shorten: whatever hiss
 * the recorder still holds is dropped here before the WAV is sent. Nothing is
 * cut when the recording never got loud, so the "too short" check still sees
 * the real length.
 */
export function trimTrailingSilence(
  pcm: Int16Array,
  opts: { minRms?: number; tailMs?: number } = {},
): Int16Array {
  const minRms = opts.minRms ?? MIN_RMS
  const tailMs = opts.tailMs ?? TRAILING_TAIL_MS
  const frame = Math.round((SAMPLE_RATE * TRIM_FRAME_MS) / 1000)
  if (frame <= 0 || pcm.length <= frame) return pcm
  const lastFrame = Math.ceil(pcm.length / frame) - 1
  let loudFrame = -1
  for (let f = lastFrame; f >= 0; f--) {
    const start = f * frame
    if (rms(pcm.subarray(start, Math.min(start + frame, pcm.length))) > minRms) {
      loudFrame = f
      break
    }
  }
  if (loudFrame < 0) return pcm
  const keep = Math.min(
    pcm.length,
    Math.min(loudFrame * frame + frame, pcm.length) + Math.round((SAMPLE_RATE * tailMs) / 1000),
  )
  return keep >= pcm.length ? pcm : pcm.subarray(0, keep)
}

export class Recorder {
  private chunks: Int16Array[] = []
  private total = 0
  private speech = 0
  private silence = 0
  private noise = 120
  private loudSeen = false
  private stopped = false
  private lastLevel = 0

  private readonly autoStop: boolean
  private readonly silenceLen: number
  private readonly minSpeech: number
  private readonly maxLen: number
  private readonly minRms: number
  private readonly noiseFactor: number

  constructor(opts: RecorderOptions = {}) {
    this.autoStop = opts.autoStop !== false
    this.silenceLen = toSamples(opts.silenceMs ?? DEFAULT_SILENCE_MS)
    this.minSpeech = toSamples(opts.minSpeechMs ?? MIN_SPEECH_MS)
    this.maxLen = toSamples(opts.maxMs ?? MAX_RECORD_MS)
    this.minRms = opts.minRms ?? MIN_RMS
    this.noiseFactor = opts.noiseFactor ?? NOISE_FACTOR
  }

  /** Milliseconds recorded so far. */
  get ms(): number {
    return Math.round((this.total / SAMPLE_RATE) * 1000)
  }

  /** True once enough loud audio was heard for this to be a real question. */
  get heard(): boolean {
    return this.speech >= this.minSpeech
  }

  /** 0–1 loudness of the newest chunk, for the level bar. */
  get level(): number {
    return this.lastLevel
  }

  /** True when the app should send the question now (pause or hard cap). */
  get done(): boolean {
    return this.stopped
  }

  /**
   * Feeds one chunk of PCM s16le. Returns true when the question should be sent
   * (the caller must not keep feeding it afterwards).
   */
  push(bytes: Uint8Array): boolean {
    if (this.stopped) return true
    const samples = pcmToInt16(bytes)
    if (!samples.length) return false
    this.chunks.push(samples)
    this.total += samples.length

    const level = rms(samples)
    this.lastLevel = Math.min(1, level / 1600)
    const loud = level > Math.max(this.minRms, this.noise * this.noiseFactor)

    if (loud) {
      this.loudSeen = true
      this.speech += samples.length
      this.silence = 0
    } else {
      // Only learn the room while nobody is talking, so a voice cannot raise
      // the floor above itself.
      if (!this.loudSeen) this.noise = Math.min(1200, this.noise * 0.95 + level * 0.05)
      if (this.loudSeen) this.silence += samples.length
    }

    if (this.total >= this.maxLen) this.stopped = true
    else if (this.autoStop && this.heard && this.silence >= this.silenceLen) this.stopped = true
    return this.stopped
  }

  /** The whole recording, trimmed of the leading pause before speech. */
  finish(): Int16Array {
    const all = new Int16Array(this.total)
    let off = 0
    for (const c of this.chunks) {
      all.set(c, off)
      off += c.length
    }
    return all
  }

  reset(): void {
    this.chunks = []
    this.total = 0
    this.speech = 0
    this.silence = 0
    this.noise = 120
    this.loudSeen = false
    this.stopped = false
    this.lastLevel = 0
  }
}
