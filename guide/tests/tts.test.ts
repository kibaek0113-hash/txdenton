// @vitest-environment happy-dom
// The Korean voice wrapper, driven by a fake speechSynthesis: happy-dom has
// none, which is also the fallback path a bare WebView can hit.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_TTS_RATE,
  MAX_PENDING,
  NO_SPEECH_TEXT,
  TTS_LANG,
  TTS_SAMPLE,
  clampTtsRate,
  hasKoreanVoice,
  isSpeaking,
  koreanVoice,
  speak,
  speechAvailable,
  stopSpeaking,
  testSpeak,
} from '../src/tts'

class FakeUtterance {
  lang = ''
  rate = 1
  voice: { name: string; lang: string } | null = null
  onend: (() => void) | null = null
  onerror: (() => void) | null = null
  constructor(readonly text: string) {}
}

interface FakeVoice {
  name: string
  lang: string
}

class FakeSynth {
  spoken: FakeUtterance[] = []
  cancelled = 0
  voices: FakeVoice[] = [
    { name: 'Samsung Korean', lang: 'ko-KR' },
    { name: 'English', lang: 'en-US' },
  ]
  getVoices(): FakeVoice[] {
    return this.voices
  }
  speak(u: FakeUtterance) {
    this.spoken.push(u)
  }
  cancel() {
    this.cancelled++
  }
  /** Ends the line that is playing, the way a real engine would. */
  finish() {
    this.spoken[this.spoken.length - 1]?.onend?.()
  }
}

let synth: FakeSynth

beforeEach(() => {
  synth = new FakeSynth()
  ;(window as unknown as { speechSynthesis: FakeSynth }).speechSynthesis = synth
  ;(globalThis as unknown as { SpeechSynthesisUtterance: typeof FakeUtterance })
    .SpeechSynthesisUtterance = FakeUtterance
  stopSpeaking()
})

afterEach(() => {
  stopSpeaking()
  delete (window as unknown as { speechSynthesis?: FakeSynth }).speechSynthesis
  vi.useRealTimers()
})

describe('availability', () => {
  it('reports speech as usable when the phone has it', () => {
    expect(speechAvailable()).toBe(true)
  })

  it('finds the Korean voice and ignores the others', () => {
    expect(koreanVoice()?.name).toBe('Samsung Korean')
    expect(hasKoreanVoice()).toBe(true)
  })

  it('reports no speech when the WebView has none', () => {
    delete (window as unknown as { speechSynthesis?: FakeSynth }).speechSynthesis
    expect(speechAvailable()).toBe(false)
    expect(speak('안녕')).toBe(false)
  })
})

describe('speak', () => {
  it('reads Korean at the requested rate', () => {
    expect(speak('모나리자는 1503년에 그려졌습니다.', 1.2)).toBe(true)
    const utt = synth.spoken[0]
    expect(utt.text).toContain('모나리자')
    expect(utt.lang).toBe(TTS_LANG)
    expect(utt.rate).toBe(1.2)
    expect(utt.voice).toBe(synth.voices[0])
    expect(isSpeaking()).toBe(true)
  })

  it('clamps a rate outside the slider', () => {
    speak('천천히', 9)
    expect(synth.spoken[0].rate).toBeLessThanOrEqual(1.4)
  })

  it('ignores an empty narration', () => {
    expect(speak('   ')).toBe(false)
    expect(synth.spoken).toHaveLength(0)
  })

  it('keeps only the newest line waiting while one is being read', () => {
    speak('첫 번째')
    speak('두 번째')
    speak('세 번째')
    expect(synth.spoken).toHaveLength(1)
    synth.finish()
    // Two lines requested while busy: only the last one survives.
    expect(synth.spoken).toHaveLength(2)
    expect(synth.spoken[1].text).toBe('세 번째')
    expect(MAX_PENDING).toBe(1)
  })

  it('moves on to the waiting line when the current one ends', () => {
    speak('하나')
    speak('둘')
    synth.finish()
    expect(synth.spoken.map((u) => u.text)).toEqual(['하나', '둘'])
  })

  it('keeps the queue alive when an error ends a line', () => {
    speak('하나')
    speak('둘')
    synth.spoken[0].onerror?.()
    expect(synth.spoken.map((u) => u.text)).toEqual(['하나', '둘'])
  })

  it('finishes a line whose end event never arrives', () => {
    vi.useFakeTimers()
    speak('이 문장은 끝 이벤트가 오지 않습니다')
    speak('다음 문장')
    // The watchdog is generous; nothing should have moved yet.
    expect(synth.spoken).toHaveLength(1)
    vi.advanceTimersByTime(120000)
    expect(synth.spoken).toHaveLength(2)
  })

  it('never throws when speak itself fails', () => {
    synth.speak = () => {
      throw new Error('audio device busy')
    }
    expect(speak('안녕')).toBe(false)
    expect(isSpeaking()).toBe(false)
  })
})

describe('stopSpeaking', () => {
  it('cancels the current line and drops what was waiting', () => {
    speak('하나')
    speak('둘')
    stopSpeaking()
    expect(synth.cancelled).toBeGreaterThan(0)
    expect(isSpeaking()).toBe(false)
    synth.finish()
    expect(synth.spoken).toHaveLength(1)
  })

  it('is safe when nothing is being read', () => {
    expect(() => stopSpeaking()).not.toThrow()
  })
})

describe('testSpeak', () => {
  it('reads the Korean sample and names the voice', () => {
    const r = testSpeak(1)
    expect(r.ok).toBe(true)
    expect(r.message).toContain('Samsung Korean')
    expect(synth.spoken[0].text).toBe(TTS_SAMPLE)
  })

  it('says a voice is missing but still reads', () => {
    synth.voices = [{ name: 'English', lang: 'en-US' }]
    const r = testSpeak(1)
    expect(r.ok).toBe(true)
    expect(r.message).toContain('기본 음성')
  })

  it('explains when the screen has no speech at all', () => {
    delete (window as unknown as { speechSynthesis?: FakeSynth }).speechSynthesis
    const r = testSpeak(1)
    expect(r.ok).toBe(false)
    expect(r.message).toBe(NO_SPEECH_TEXT)
  })
})

describe('clampTtsRate', () => {
  it('keeps the slider range', () => {
    expect(clampTtsRate(DEFAULT_TTS_RATE)).toBe(DEFAULT_TTS_RATE)
    expect(clampTtsRate(2)).toBe(1.4)
    expect(clampTtsRate(0.1)).toBe(0.6)
    expect(clampTtsRate(Number.NaN)).toBe(DEFAULT_TTS_RATE)
  })
})

// 1.0.4: in the Even app's WebView this module has no engine at all, so the
// line has to leave the phone through the MacroDroid webhook (relay.ts
// sendSpeechWebhook). Nothing here may claim to have read it.
describe('a screen with no speech engine', () => {
  it('reports the hand-off instead of pretending to read', () => {
    delete (window as unknown as { speechSynthesis?: FakeSynth }).speechSynthesis
    expect(speak('모나리자입니다.')).toBe(false)
    expect(isSpeaking()).toBe(false)
    // Stopping is still safe to call: the app sends __STOP__ to MacroDroid
    // instead of cancelling an engine that is not there.
    expect(() => stopSpeaking()).not.toThrow()
  })
})
