// 🌐 통역 session (1.3.0): the engine is faked, so what is under test is the
// session itself — what reaches the lens, what reaches the phone, and above all
// what is left behind when the tab is left (no socket, no microphone, no timer).

import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, parseSettings, type Settings } from '../src/settings'
import { setLensMeasure, startTransSession, transEngineLabel, transReady } from '../src/trans/session'
import { transSettings, type Settings as TransSettings } from '../src/trans/settings'
import type { StreamHandlers, TranslationStream } from '../src/trans/stream'
import type { KoreanSpeechResult } from '../src/trans/mine'

setLensMeasure((text) => text.length * 8)

function app(patch: Partial<Settings> = {}): Settings {
  return { ...DEFAULT_SETTINGS, groqKey: 'gsk_test', ...patch }
}

interface Fake {
  handlers: StreamHandlers
  sent: number
  closed: number
  paused: boolean[]
  stopAudio: number
}

function fakeStream(): { make: (h: StreamHandlers) => TranslationStream; state: Fake } {
  const state: Fake = { handlers: null as unknown as StreamHandlers, sent: 0, closed: 0, paused: [], stopAudio: 0 }
  const make = (h: StreamHandlers): TranslationStream => {
    state.handlers = h
    return {
      sendPcm() {
        state.sent++
      },
      setPaused(p: boolean) {
        state.paused.push(p)
      },
      setLivePreview() {},
      close() {
        state.closed++
      },
      handlesOwnVoice: false,
      stopAudio() {
        state.stopAudio++
      },
    }
  }
  return { make, state }
}

function session(
  patch: Partial<Settings> = {},
  extra: {
    translateSpeech?: (pcm: Int16Array, s: TransSettings) => Promise<KoreanSpeechResult>
    readingAid?: (text: string, s: TransSettings) => Promise<string>
  } = {},
) {
  const stream = fakeStream()
  const lens: { body: string; status: string }[] = []
  const status: { kind: string; text: string }[] = []
  const lists: unknown[][] = []
  const spoken: string[] = []
  const stopped = { calls: 0 }
  const mic = { stopped: 0 }
  const s = startTransSession({
    app: app(patch),
    glasses: {
      async setText() {},
      async stopMic() {
        mic.stopped++
      },
    },
    onLens: (body, line) => lens.push({ body, status: line }),
    onStatus: (kind, text) => status.push({ kind, text }),
    onList: (lines) => lists.push([...lines]),
    onSpeak: (text) => spoken.push(text),
    onStopCommand: () => {
      stopped.calls++
    },
    makeStream: (h: StreamHandlers) => stream.make(h),
    translateSpeech: extra.translateSpeech,
    readingAid: extra.readingAid,
  })
  return { s, stream: stream.state, lens, status, lists, spoken, stopped, mic }
}

/** A chunk of loud 16 kHz PCM (a spoken syllable) the segmenter hears as speech. */
function loudChunk(ms = 300): Uint8Array {
  const samples = Math.round(16000 * (ms / 1000))
  const out = new Uint8Array(samples * 2)
  const view = new DataView(out.buffer)
  for (let i = 0; i < samples; i++) view.setInt16(i * 2, 9000, true)
  return out
}

/** A chunk of silence that ends the utterance. */
function quietChunk(ms = 900): Uint8Array {
  const samples = Math.round(16000 * (ms / 1000))
  return new Uint8Array(samples * 2)
}

const pcm = new Uint8Array([1, 0, 2, 0])

describe('a 통역 session', () => {
  it('feeds every microphone chunk to the engine', () => {
    const t = session()
    t.s.pushPcm(pcm)
    t.s.pushPcm(pcm)
    expect(t.stream.sent).toBe(2)
  })

  it('puts the original and its Korean on the lens, newest first', () => {
    const t = session()
    t.stream.handlers.onFinal({ language: 'vi', original: 'Cái này bao nhiêu tiền?', translation: '이거 얼마예요?' }, 'u1')
    const last = t.lens[t.lens.length - 1]
    expect(last.body).toContain('Cái này bao nhiêu tiền?')
    expect(last.body).toContain('이거 얼마예요?')
    expect(last.status).toContain('듣는 중')
  })

  it('keeps the Korean line only when the wearer turned the original off', () => {
    const t = session({ transBilingual: false })
    t.stream.handlers.onFinal({ language: 'vi', original: 'Xin chào', translation: '안녕하세요' }, 'u1')
    const body = t.lens[t.lens.length - 1].body
    expect(body).toContain('안녕하세요')
    expect(body).not.toContain('Xin chào')
  })

  it('turns a local price into won on the phone, and leaves it alone when off', () => {
    const on = session()
    on.stream.handlers.onFinal({ language: 'vi', original: '350.000 đồng', translation: '35만 동이에요' }, 'u1')
    const line = (on.lists[on.lists.length - 1] ?? [])[0] as { krw: string }
    expect(line.krw).toContain('약')
    expect(line.krw).toContain('원')

    const off = session({ transKrw: false })
    off.stream.handlers.onFinal({ language: 'vi', original: '350.000 đồng', translation: '35만 동이에요' }, 'u1')
    const plain = (off.lists[off.lists.length - 1] ?? [])[0] as { krw: string }
    expect(plain.krw).toBe('35만 동이에요')
  })

  it('reads a finished Korean line aloud only when the 통역 switch is on', () => {
    const quiet = session()
    quiet.stream.handlers.onFinal({ language: 'vi', original: 'Xin chào', translation: '안녕하세요' }, 'u1')
    expect(quiet.spoken).toEqual([])

    const loud = session({ transTts: true })
    loud.stream.handlers.onFinal({ language: 'vi', original: 'Xin chào', translation: '안녕하세요' }, 'u1')
    expect(loud.spoken).toEqual(['안녕하세요'])
  })

  it('phone pause and resume still work through togglePause', () => {
    const t = session()
    expect(t.s.togglePause()).toBe(true)
    expect(t.stream.paused).toEqual([true])
    expect(t.lens[t.lens.length - 1].status).toContain('일시정지')
    expect(t.s.togglePause()).toBe(false)
    expect(t.stream.paused).toEqual([true, false])
  })

  it('one temple tap switches the top line to 말하세요 and the engine keeps its socket', async () => {
    const t = session()
    expect(t.lens[t.lens.length - 1].status).toContain('듣는 중')
    expect(t.lens[t.lens.length - 1].status).toContain('톡: 말하기')
    t.s.tap()
    expect(t.s.state).toBe('speaking')
    const line = t.lens[t.lens.length - 1].status
    expect(line).toBe('● 말하세요 · 톡: 끝')
    // Not a pause: the engine socket is kept alive, and the microphone chunks
    // are diverted to the wearer's Korean capture instead of the engine.
    expect(t.stream.paused).toEqual([])
    const before = t.stream.sent
    t.s.pushPcm(pcm)
    expect(t.stream.sent).toBe(before)
    // Tapping again with nothing said goes straight back to listening.
    t.s.tap()
    expect(t.s.state).toBe('listening')
    await vi.waitFor(() => expect(t.lens[t.lens.length - 1].status).toBe('듣는 중 · 톡: 말하기'))
    t.s.pushPcm(pcm)
    expect(t.stream.sent).toBe(before + 1)
  })

  it('speaking Korean sends it when the sentence stops, and shows ▶ 한글 발음 under it', async () => {
    let got = 0
    const t = session(
      {},
      {
        translateSpeech: async () => {
          got++
          return { korean: '안녕하세요', translation: 'Xin chào', pronunciation: '신 짜오↘' }
        },
      },
    )
    t.s.tap()
    t.s.pushPcm(loudChunk(300))
    t.s.pushPcm(quietChunk(900)) // the silence ends the utterance and sends it
    await vi.waitFor(() => expect(got).toBe(1))
    await vi.waitFor(() => expect(t.s.lines()).toHaveLength(1))
    const line = t.s.lines()[0]
    expect(line.lang).toBe('ko')
    expect(line.original).toBe('안녕하세요')
    expect(line.translation).toBe('Xin chào')
    expect(line.pronunciation).toBe('신 짜오↘')
    // The lens carries the translation and, right under it, ▶ 한글 발음 — no label.
    await vi.waitFor(() => expect(t.lens[t.lens.length - 1].body).toContain('▶ 신 짜오↘'))
    const body = t.lens[t.lens.length - 1].body
    expect(body.split('\n')).toEqual(['Xin chào', '▶ 신 짜오↘'])
    // And the window is listening again.
    await vi.waitFor(() => expect(t.s.state).toBe('listening'))
    expect(t.lens[t.lens.length - 1].status).toBe('듣는 중 · 톡: 말하기')
  })

  it('a second tap sends what was said before the pause, and shows 변환 중… while it waits', async () => {
    let resolveSpeech: (r: KoreanSpeechResult) => void = () => {}
    const t = session(
      {},
      {
        translateSpeech: () =>
          new Promise<KoreanSpeechResult>((r) => {
            resolveSpeech = r
          }),
      },
    )
    t.s.tap()
    t.s.pushPcm(loudChunk(300))
    t.s.tap() // the second tap flushes the utterance
    expect(t.s.state).toBe('translating')
    await vi.waitFor(() => expect(t.lens[t.lens.length - 1].status).toBe('변환 중…'))
    resolveSpeech({ korean: '감사합니다', translation: 'Cảm ơn', pronunciation: '깜 언' })
    await vi.waitFor(() => expect(t.s.lines()).toHaveLength(1))
    await vi.waitFor(() => expect(t.lens[t.lens.length - 1].body).toContain('▶ 깜 언'))
  })

  it('keeps the target script off the lens when it has no glyph, and shows the Hangul reading alone', async () => {
    const t = session(
      { transLang: 'zh' },
      {
        translateSpeech: async () => ({ korean: '안녕하세요', translation: '你好', pronunciation: '니↓ 하오↓' }),
      },
    )
    t.s.tap()
    t.s.pushPcm(loudChunk(300))
    t.s.tap()
    await vi.waitFor(() => expect(t.s.lines()).toHaveLength(1))
    await vi.waitFor(() => expect(t.lens[t.lens.length - 1].body).toBe('▶ 니↓ 하오↓'))
  })

  it('adds the Hangul reading when the engine itself translated the wearer’s Korean', async () => {
    const t = session(
      { transLang: 'ja', transBoth: true },
      { readingAid: async () => 'ありがとう' },
    )
    t.stream.handlers.onFinal({ language: 'ko', original: '고마워요', translation: 'ありがとう' }, 'u1')
    await vi.waitFor(() => expect(t.s.lines()[0]?.pronunciation).toBe('아리가토-'))
    await vi.waitFor(() => expect(t.lens[t.lens.length - 1].body).toBe('▶ 아리가토-'))
  })

  it('stops the engine and the microphone, and stays stopped', () => {
    const t = session()
    t.s.stop()
    expect(t.stream.closed).toBe(1)
    expect(t.mic.stopped).toBe(1)
    // Anything still arriving from a closing microphone goes nowhere.
    t.s.pushPcm(pcm)
    expect(t.stream.sent).toBe(0)
    // A second stop is harmless (a tab switch after a voice exit).
    t.s.stop()
    expect(t.stream.closed).toBe(1)
  })

  it('hears the wearer ask it to stop, and ends the tab', () => {
    const t = session()
    t.stream.handlers.onFinal({ language: 'ko', original: '그만', translation: '' }, 'u1')
    expect(t.stopped.calls).toBe(1)
    // The wearer's own Korean never becomes a subtitle.
    const line = (t.lists[t.lists.length - 1] ?? [])[0] as { translation: string }
    expect(line.translation).toBe('')
  })

  it('leaves the counterpart’s sentence alone, even when it sounds like an order', () => {
    const t = session()
    t.stream.handlers.onFinal({ language: 'vi', original: 'Dừng lại', translation: '그만해요' }, 'u1')
    expect(t.stopped.calls).toBe(0)
  })

  it('says a rate limit in one line on the lens', () => {
    const t = session()
    t.stream.handlers.onStatus('error', 'Groq 무료 사용량 한도에 걸렸습니다. 잠시 뒤 자동으로 다시 됩니다.')
    expect(t.lens[t.lens.length - 1].status).toBe('한도 초과 · 잠시 후 재시도 · 톡: 다시')
    // The phone keeps the engine's own sentence.
    expect(t.status[t.status.length - 1]).toEqual({
      kind: 'error',
      text: 'Groq 무료 사용량 한도에 걸렸습니다. 잠시 뒤 자동으로 다시 됩니다.',
    })
  })

  it('empties the conversation on 🧹 without ending the session', () => {
    const t = session()
    t.stream.handlers.onFinal({ language: 'vi', original: 'Xin chào', translation: '안녕하세요' }, 'u1')
    expect(t.s.lines()).toHaveLength(1)
    t.s.clear()
    expect(t.s.lines()).toHaveLength(0)
    expect(t.stream.closed).toBe(0)
  })

  it('keeps the provisional translation of a sentence still being spoken', () => {
    const t = session()
    t.stream.handlers.onInterim?.({ language: 'vi', original: 'Tôi muốn', translation: '저는 원해요…' }, 'u1')
    expect(t.lens[t.lens.length - 1].body).toContain('저는 원해요…')
    t.stream.handlers.onFinal({ language: 'vi', original: 'Tôi muốn mua cái này', translation: '이거 사고 싶어요' }, 'u1')
    expect(t.s.lines()).toHaveLength(1)
    expect(t.s.lines()[0].translation).toBe('이거 사고 싶어요')
  })
})

describe('the 통역 settings bridge', () => {
  it('passes the one settings record through, keys and all', () => {
    const s = transSettings(app({ transEngine: 'deepgram', transLang: 'en', geminiKey: 'AIza_x', deepgramKey: 'dg_x' }))
    expect(s.engine).toBe('deepgram')
    expect(s.targetLang).toBe('en')
    expect(s.groqKey).toBe('gsk_test')
    expect(s.geminiKey).toBe('AIza_x')
    expect(s.deepgramKey).toBe('dg_x')
    expect(s.bilingualLens).toBe(true)
    expect(s.showKrw).toBe(true)
    expect(s.ttsKo).toBe(false)
    expect(s.mode).toBe('vnOnly')
  })

  it('reads the both-ways switch as the translation mode', () => {
    expect(transSettings(app({ transBoth: true })).mode).toBe('both')
    expect(transSettings(app({ transBoth: true })).showMineOnLens).toBe(true)
  })

  it('names the engine the phone shows', () => {
    expect(transEngineLabel(app({ transEngine: 'groq' }))).toBe('Groq')
    expect(transEngineLabel(app({ transEngine: 'deepgram' }))).toBe('Deepgram')
    expect(transEngineLabel(app({ transEngine: 'gemini-live' }))).toBe('Gemini 4 Live')
  })

  it('knows which engine has the key it needs', () => {
    expect(transReady(app())).toBe(true)
    expect(transReady(app({ transEngine: 'deepgram' }))).toBe(false)
    expect(transReady(app({ transEngine: 'deepgram', deepgramKey: 'dg_x' }))).toBe(true)
    expect(transReady(app({ transEngine: 'gemini-live', geminiKey: '' }))).toBe(false)
    expect(transReady(app({ groqKey: '', geminiKey: 'AIza_x' }))).toBe(false)
  })

  it('starts as Vietnamese on the free Groq key, and survives a round trip', () => {
    const saved = parseSettings(JSON.stringify({ transEngine: 'deepgram', transLang: 'ja', transScene: 'broadcast' }))
    expect(saved.transEngine).toBe('deepgram')
    expect(saved.transLang).toBe('ja')
    expect(saved.transScene).toBe('broadcast')
    // A 1.2.4 install has none of these fields and gets the working defaults.
    const old = parseSettings(JSON.stringify({ groqKey: 'gsk' }))
    expect(old.transEngine).toBe('groq')
    expect(old.transLang).toBe('vi')
    expect(old.transScene).toBe('conversation')
    expect(old.transBilingual).toBe(true)
    expect(old.transKrw).toBe(true)
    expect(old.transTts).toBe(false)
    // A value this build does not know is never trusted.
    expect(parseSettings(JSON.stringify({ transLang: 'xx' })).transLang).toBe('vi')
    expect(parseSettings(JSON.stringify({ transEngine: 'gpt' })).transEngine).toBe('groq')
  })

  it('keeps the 통역 earphone switch apart from the answer one', () => {
    // The wearer may want the assistant read aloud and the interpreter silent.
    const saved = parseSettings(JSON.stringify({ ttsOn: true, transTts: false }))
    expect(saved.ttsOn).toBe(true)
    expect(saved.transTts).toBe(false)
    const other = parseSettings(JSON.stringify({ ttsOn: false, transTts: true }))
    expect(other.ttsOn).toBe(false)
    expect(other.transTts).toBe(true)
  })
})

describe('lens measurement', () => {
  it('wraps with the width function the app installs', () => {
    const t = session()
    t.stream.handlers.onFinal(
      { language: 'vi', original: 'Một hai ba bốn năm sáu bảy tám chín mười', translation: '하나 둘 셋 넷 다섯 여섯 일곱 여덟' },
      'u1',
    )
    const body = t.lens[t.lens.length - 1].body
    // 8 px a character at the test's measure: no line may run past the lens.
    for (const line of body.split('\n')) expect(line.length * 8).toBeLessThanOrEqual(560)
    expect(vi.isMockFunction(setLensMeasure)).toBe(false)
  })
})
