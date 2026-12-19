// @vitest-environment happy-dom
// The voice-reading wrapper, driven by a fake speechSynthesis: happy-dom has
// none, which is also the fallback path a bare WebView can hit.

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  DEFAULT_TTS_RATE,
  MAX_PENDING,
  NO_TTS_TEXT,
  TTS_SAMPLE,
  clampTtsRate,
  hasKoreanVoice,
  isSpeaking,
  speak,
  speechAvailable,
  stopSpeaking,
  testSpeak,
  voiceFor,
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
  speaking = false
  cancelled = 0
  voices: FakeVoice[] = [
    { name: 'Korean phone voice', lang: 'ko-KR' },
    { name: 'English phone voice', lang: 'en-US' },
  ]
  getVoices(): FakeVoice[] {
    return this.voices
  }
  speak(u: FakeUtterance) {
    this.spoken.push(u)
    this.speaking = true
  }
  cancel() {
    this.cancelled++
    this.speaking = false
  }
  finishLast() {
    this.spoken[this.spoken.length - 1]?.onend?.()
  }
}

let synth: FakeSynth
const g = globalThis as { SpeechSynthesisUtterance?: unknown }

function installSpeech() {
  synth = new FakeSynth()
  Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true, writable: true })
  g.SpeechSynthesisUtterance = FakeUtterance
}

function removeSpeech() {
  delete g.SpeechSynthesisUtterance
  delete (window as { speechSynthesis?: unknown }).speechSynthesis
}

beforeEach(() => {
  installSpeech()
})

afterEach(() => {
  stopSpeaking()
  removeSpeech()
})

describe('voice reading', () => {
  it('reads Korean with the Korean voice at the chosen rate', () => {
    expect(speechAvailable()).toBe(true)
    expect(speak('다낭은 지금 선선해요.')).toBe(true)
    const utt = synth.spoken[0]
    expect(utt.text).toBe('다낭은 지금 선선해요.')
    expect(utt.lang).toBe('ko-KR')
    expect(utt.rate).toBe(DEFAULT_TTS_RATE)
    expect(utt.voice?.name).toBe('Korean phone voice')
  })

  it('picks the exact ko-KR voice first, then any Korean voice', () => {
    synth.voices = [
      { name: 'generic ko', lang: 'ko' },
      { name: 'Korean KR', lang: 'ko-KR' },
    ]
    expect(voiceFor()?.name).toBe('Korean KR')
    expect(hasKoreanVoice()).toBe(true)
    synth.voices = []
    expect(voiceFor()).toBeUndefined()
    // No Korean voice: still speaks with the system default rather than silence.
    expect(speak('안녕하세요')).toBe(true)
    expect(synth.spoken[0].voice).toBeNull()
  })

  it('never builds a backlog: the newest answer replaces the waiting one', () => {
    speak('첫 번째 답')
    speak('두 번째 답')
    speak('세 번째 답')
    expect(synth.spoken).toHaveLength(1)
    expect(MAX_PENDING).toBe(1)
    synth.finishLast()
    expect(synth.spoken).toHaveLength(2)
    expect(synth.spoken[1].text).toBe('세 번째 답')
    expect(isSpeaking()).toBe(true)
    synth.finishLast()
    expect(isSpeaking()).toBe(false)
  })

  it('stops the answer and drops what was waiting', () => {
    speak('첫 번째 답')
    speak('두 번째 답')
    stopSpeaking()
    expect(isSpeaking()).toBe(false)
    expect(synth.cancelled).toBeGreaterThan(0)
    // A late onend from the cancelled utterance must not start the queue.
    synth.spoken[0].onend?.()
    expect(synth.spoken).toHaveLength(1)
  })

  it('ignores empty text and rates outside the usable range', () => {
    expect(speak('   ')).toBe(false)
    expect(speak('')).toBe(false)
    expect(synth.spoken).toHaveLength(0)
    expect(clampTtsRate(9)).toBe(1.5)
    expect(clampTtsRate(0.1)).toBe(0.6)
    expect(clampTtsRate(Number.NaN)).toBe(DEFAULT_TTS_RATE)
  })

  it('reports a missing speech engine instead of throwing', () => {
    stopSpeaking()
    removeSpeech()
    expect(speechAvailable()).toBe(false)
    expect(speak('안녕하세요')).toBe(false)
    const r = testSpeak()
    expect(r.ok).toBe(false)
    expect(r.message).toBe(NO_TTS_TEXT)
    expect(r.message).toContain('안경과 화면 글자로')
    expect(r.message).not.toContain('Even 앱에서 열어')
    expect(() => stopSpeaking()).not.toThrow()
  })

  it('speaks a sample from the test button so the wearer can check the earphones', () => {
    const r = testSpeak(1.1)
    expect(r.ok).toBe(true)
    expect(r.message).toContain('Korean phone voice')
    expect(synth.spoken[0].text).toBe(TTS_SAMPLE)
    expect(synth.spoken[0].rate).toBe(1.1)
  })

  it('warns about a missing Korean voice instead of pretending', () => {
    synth.voices = [{ name: 'English only', lang: 'en-US' }]
    const r = testSpeak()
    expect(r.ok).toBe(true)
    expect(r.message).toContain('기본 음성')
  })

  it('reads the answer as speech, and a translation whole', () => {
    // 1.4.1: markup is not read out, and an answer stops at a couple of sentences.
    speak('## 다낭 **날씨**\n- 낮 27도')
    expect(synth.spoken[0].text).toBe('다낭 날씨 낮 27도')
    stopSpeaking()
    const long = '상대가 아주 길게 말한 한 문장을 통역한 결과입니다. '.repeat(10)
    speak(long, 1, Number.POSITIVE_INFINITY)
    expect(synth.spoken[synth.spoken.length - 1].text).toBe(long.trim())
    stopSpeaking()
    speak(long)
    expect(synth.spoken[synth.spoken.length - 1].text.length).toBeLessThanOrEqual(180)
  })
})
