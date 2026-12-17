// 1.1.4: the Gemini Live route. The socket is a fake one, so the handshake,
// the setup message, the audio stream and the transcripts are all checked here
// without a microphone, a network or a real key.

import { describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_LIVE_VOICE,
  LIVE_ERROR_GRACE_MS,
  LIVE_INPUT_MIME,
  LIVE_MODEL,
  LIVE_VOICES,
  LIVE_WS,
  LiveError,
  LiveSession,
  base64ToPcm,
  buildLiveSetup,
  createLivePlayer,
  describeLiveError,
  historyBlock,
  isLiveVoice,
  joinTranscript,
  liveAvailable,
  liveFailureNote,
  liveMode,
  liveUrl,
  liveVoiceLabel,
  parseLiveMessage,
  pcm16ToFloat,
  pcmMs,
  pcmToBase64,
  shortReason,
  type LiveSocket,
} from '../src/live'
import { DEFAULT_SETTINGS, engineLabel, parseSettings } from '../src/settings'
import type { Turn } from '../src/conversation'

class FakeSocket implements LiveSocket {
  sent: string[] = []
  closedWith: { code?: number; reason?: string } | null = null
  onopen: (() => void) | null = null
  onmessage: ((ev: { data: unknown }) => void) | null = null
  onclose: ((ev: { code?: number; reason?: string }) => void) | null = null
  onerror: ((ev: unknown) => void) | null = null

  url: string

  constructor(url: string) {
    this.url = url
  }

  send(data: string) {
    this.sent.push(data)
  }

  close(code?: number, reason?: string) {
    this.closedWith = { code, reason }
    this.onclose?.({ code: code ?? 1000, reason })
  }

  /** The handshake finished. */
  open() {
    this.onopen?.()
  }

  /** One server frame. */
  push(body: unknown) {
    this.onmessage?.({ data: typeof body === 'string' ? body : JSON.stringify(body) })
  }

  /** The messages the session sent, parsed. */
  get json(): Record<string, unknown>[] {
    return this.sent.map((s) => JSON.parse(s) as Record<string, unknown>)
  }
}

function harness(extra: Partial<ConstructorParameters<typeof LiveSession>[0]> = {}) {
  const socket = new FakeSocket('')
  const session = new LiveSession({
    apiKey: 'AIza_test',
    socket: (url) => {
      socket.url = url
      return socket
    },
    ...extra,
  })
  return { socket, session }
}

const pcm = (n: number, value = 1000) => {
  const bytes = new Uint8Array(n * 2)
  for (let i = 0; i < n; i++) {
    bytes[i * 2] = value & 0xff
    bytes[i * 2 + 1] = (value >> 8) & 0xff
  }
  return bytes
}

describe('the live endpoint and setup message (gemini-live-1)', () => {
  it('opens the BidiGenerateContent socket with the key in the query', () => {
    expect(liveUrl(' AIza x ')).toBe(`${LIVE_WS}?key=AIza%20x`)
    expect(LIVE_WS).toContain('google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent')
  })

  it('asks for gemini-live-1 in audio, with the Google Search tool (1.4.9)', () => {
    const setup = buildLiveSetup() as { setup: Record<string, unknown> }
    expect(LIVE_MODEL).toBe('gemini-live-1')
    expect(setup.setup.model).toBe('models/gemini-live-1')
    expect(setup.setup.model).toBe(`models/${LIVE_MODEL}`)
    expect(setup.setup.generationConfig).toMatchObject({ responseModalities: ['AUDIO'] })
    expect(setup.setup.tools).toEqual([{ googleSearch: {} }])
  })

  it('respects the gemini-live-1 limits on BidiGenerateContent (1.4.9)', () => {
    const turns: Turn[] = [
      { role: 'user', text: '다낭 맛집 두 곳 알려줘', at: 1 },
      { role: 'assistant', text: '미케비치 쌀국수집이 좋아요.', at: 2 },
    ]
    const message = buildLiveSetup({ turns }) as { setup: Record<string, unknown> } & Record<string, unknown>
    // gemini-live-1 over BidiGenerateContent rejects setup.historyConfig and
    // role:"model" turns in clientContent, so the recent turns stay in the
    // system instruction and the first message is only `setup`.
    expect(Object.keys(message)).toEqual(['setup'])
    expect(message.setup.historyConfig).toBeUndefined()
    const prompt = (message.setup.systemInstruction as { parts: { text: string }[] }).parts[0].text
    expect(prompt).toContain('wearer: 다낭 맛집 두 곳 알려줘')
    // thinkingLevel is omitted on purpose: gemini-live-1 then runs its fast
    // default (minimal). The text route's thinking budget is not a Live field.
    const generationConfig = message.setup.generationConfig as Record<string, unknown>
    expect(generationConfig.thinkingConfig).toBeUndefined()
    expect(generationConfig.thinking_level).toBeUndefined()
  })

  it('puts the voice inside generationConfig, where the setup schema has it (1.4.8)', () => {
    const setup = buildLiveSetup({ voice: 'Puck' }) as {
      setup: Record<string, unknown> & {
        generationConfig: {
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: string } }; languageCode: string }
        }
      }
    }
    // The bug: `speechConfig` at the top of `setup` is not a field of
    // `BidiGenerateContentSetup`, so the API refused the whole message (1007).
    expect(setup.setup.speechConfig).toBeUndefined()
    expect(setup.setup.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName).toBe('Puck')
    expect(setup.setup.generationConfig.speechConfig.languageCode).toBe('ko-KR')
  })

  it('keeps only fields the live setup schema knows', () => {
    const setup = buildLiveSetup() as { setup: Record<string, unknown> }
    // Everything the first message carries, from ai.google.dev/api/live
    // (BidiGenerateContentSetup) plus the two configs it nests.
    for (const key of Object.keys(setup.setup)) {
      expect([
        'model',
        'generationConfig',
        'systemInstruction',
        'tools',
        'inputAudioTranscription',
        'outputAudioTranscription',
        'realtimeInputConfig',
      ]).toContain(key)
    }
    const generationConfig = setup.setup.generationConfig as Record<string, unknown>
    for (const key of Object.keys(generationConfig)) {
      expect(['responseModalities', 'temperature', 'speechConfig']).toContain(key)
    }
  })

  it('turns on both transcriptions, in Korean and with the day’s words', () => {
    const setup = buildLiveSetup({ voice: 'Puck' }) as {
      setup: {
        model: string
        inputAudioTranscription: { languageCodes: string[]; customVocabulary: string[] }
        outputAudioTranscription: Record<string, unknown>
        realtimeInputConfig: { automaticActivityDetection: { silenceDurationMs: number } }
      }
    }
    expect(setup.setup.inputAudioTranscription.languageCodes).toEqual(['ko-KR'])
    // 1.4.3: the default vocabulary is everyday Korean; the wearer's own place is
    // appended per session instead of the trip's names being fixed here.
    expect(setup.setup.inputAudioTranscription.customVocabulary).toContain('날씨')
    expect(setup.setup.inputAudioTranscription.customVocabulary).not.toContain('다낭')
    expect(setup.setup.outputAudioTranscription).toEqual({})
    expect(setup.setup.realtimeInputConfig.automaticActivityDetection.silenceDurationMs).toBeGreaterThan(0)
  })

  it('uses the saved voice, else the default one', () => {
    const voiceOf = (opts: { voice?: string }) => {
      const setup = buildLiveSetup(opts) as {
        setup: { generationConfig: { speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: string } } } } }
      }
      return setup.setup.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName
    }
    expect(voiceOf({})).toBe(DEFAULT_LIVE_VOICE)
    expect(voiceOf({ voice: 'Aoede' })).toBe('Aoede')
  })

  it('leaves the search tool out when the wearer turned live data off', () => {
    const setup = buildLiveSetup({ search: false }) as { setup: Record<string, unknown> }
    expect(setup.setup.tools).toBeUndefined()
    const prompt = (setup.setup.systemInstruction as { parts: { text: string }[] }).parts[0].text
    expect(prompt).toContain('no internet')
  })

  it('keeps the friendly 해요 voice and the typo rule, but asks for speech not blocks', () => {
    const setup = buildLiveSetup() as { setup: { systemInstruction: { parts: { text: string }[] } } }
    const prompt = setup.setup.systemInstruction.parts[0].text
    expect(prompt).toContain('해요체')
    expect(prompt).toMatch(/sound-alike typo/)
    expect(prompt).toContain('speaking this aloud')
    expect(prompt).not.toContain('[요약]')
  })

  it('hands the recent turns over, so a follow-up makes sense', () => {
    const turns: Turn[] = [
      { role: 'user', text: '다낭 맛집 두 곳 알려줘', at: 1 },
      { role: 'assistant', text: '미케비치 쌀국수집이 좋아요. 둘째는 반미집이에요.', at: 2 },
    ]
    const block = historyBlock(turns)
    expect(block).toContain('wearer: 다낭 맛집 두 곳 알려줘')
    expect(block).toContain('you: 미케비치')
    const setup = buildLiveSetup({ turns }) as { setup: { systemInstruction: { parts: { text: string }[] } } }
    expect(setup.setup.systemInstruction.parts[0].text).toContain('wearer: 다낭 맛집 두 곳 알려줘')
  })

  it('has nothing to hand over before the first question', () => {
    expect(historyBlock([])).toBe('')
    // An answer with no question before it (a cleared context) is not context.
    expect(historyBlock([{ role: 'assistant', text: '지난 답', at: 1 }])).toBe('')
  })
})

describe('reading the server messages', () => {
  it('reads setupComplete', () => {
    expect(parseLiveMessage('{"setupComplete":{}}')?.setupComplete).toBe(true)
  })

  it('reads a 24 kHz audio chunk out of modelTurn', () => {
    const data = pcmToBase64(pcm(4, 500))
    const update = parseLiveMessage({
      serverContent: {
        modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data } }] },
      },
    })
    expect(update?.audio?.length).toBe(8)
    expect(update?.audio?.[0]).toBe(500 & 0xff)
  })

  it('joins several parts of one event, and ignores non-audio ones', () => {
    const one = pcmToBase64(pcm(2, 1))
    const two = pcmToBase64(pcm(3, 2))
    const update = parseLiveMessage({
      serverContent: {
        modelTurn: {
          parts: [
            { inlineData: { mimeType: 'audio/pcm;rate=24000', data: one } },
            { text: '생각 중' },
            { inlineData: { mimeType: 'audio/pcm;rate=24000', data: two } },
          ],
        },
      },
    })
    expect(update?.audio?.length).toBe(10)
  })

  it('reads both transcripts, the turn end and an interruption', () => {
    const update = parseLiveMessage({
      serverContent: {
        inputTranscription: { text: '다낭 날씨' },
        outputTranscription: { text: '지금 28도예요.' },
        turnComplete: true,
        interrupted: true,
        interactionStatus: 'IDLE',
      },
    })
    expect(update?.inputText).toBe('다낭 날씨')
    expect(update?.outputText).toBe('지금 28도예요.')
    expect(update?.turnComplete).toBe(true)
    expect(update?.interrupted).toBe(true)
  })

  it('reads an interim input transcription', () => {
    const update = parseLiveMessage({ serverContent: { interimInputTranscription: { text: '다낭' } } })
    expect(update?.inputText).toBe('다낭')
  })

  it('reads an in-band error', () => {
    const update = parseLiveMessage({ error: { code: 429, message: 'Resource has been exhausted' } })
    expect(update?.error).toEqual({ code: 429, message: 'Resource has been exhausted' })
  })

  it('decodes a binary frame too', () => {
    const bytes = new TextEncoder().encode('{"setupComplete":{}}')
    expect(parseLiveMessage(bytes)?.setupComplete).toBe(true)
  })

  it('ignores a frame that is not a live message', () => {
    expect(parseLiveMessage('not json')).toBe(null)
    expect(parseLiveMessage('[]')).toBe(null)
    expect(parseLiveMessage(null)).toBe(null)
  })
})

describe('transcripts and bytes', () => {
  it('joins fragments with a space only where one is missing', () => {
    expect(joinTranscript(['다낭은', '지금 28도예요.'])).toBe('다낭은 지금 28도예요.')
    expect(joinTranscript(['다낭은 ', '지금', ' 28도예요.'])).toBe('다낭은 지금 28도예요.')
    expect(joinTranscript([])).toBe('')
  })

  it('round-trips PCM through base64', () => {
    const bytes = pcm(16, 12345)
    expect([...base64ToPcm(pcmToBase64(bytes))]).toEqual([...bytes])
  })

  it('converts int16 PCM to float samples', () => {
    const bytes = new Uint8Array([0x00, 0x00, 0x00, 0x40, 0x00, 0xc0])
    expect([...pcm16ToFloat(bytes)]).toEqual([0, 0.5, -0.5])
  })

  it('counts the milliseconds of a chunk', () => {
    expect(pcmMs(pcm(24000))).toBe(1000)
    expect(pcmMs(pcm(2400))).toBe(100)
  })
})

describe('what a failure means', () => {
  it('names the free-tier limit, the region block, a bad key and a rejected request', () => {
    expect(describeLiveError(429, 'RESOURCE_EXHAUSTED').rateLimited).toBe(true)
    expect(describeLiveError(0, 'User location is not supported').message).toContain('베트남')
    expect(describeLiveError(403, 'API key not valid').fatal).toBe(true)
    expect(describeLiveError(1008, '').message).toContain('거절')
    expect(describeLiveError(1011, '').message).toContain('서버')
    expect(describeLiveError(0, '').message).toContain('연결하지 못했어요')
  })

  it('shows the reason the server gave for a refused setup (1.4.8)', () => {
    const refused = describeLiveError(
      1007,
      'Invalid JSON payload received. Unknown name "speechConfig" at \'setup\': Cannot find field.',
    )
    expect(refused.message).toContain('거절')
    // The reason names the field that was wrong, so the next fix is visible.
    expect(refused.message).toContain('speechConfig')
    expect(refused.fatal).toBe(false)
    // One lens line: a long reason is trimmed, and a newline never reaches it.
    expect(shortReason(' a\n b ')).toBe('a b')
    expect(shortReason('x'.repeat(300)).length).toBe(90)
    expect(describeLiveError(1008, 'y'.repeat(300)).message.length).toBeLessThan(200)
    // A refused setup whose reason happens to say "not supported" is still a
    // refused setup, not a model the key cannot use.
    expect(describeLiveError(1007, 'thinking_level is not supported').fatal).toBe(false)
    expect(describeLiveError(1007, 'thinking_level is not supported').message).toContain('not supported')
  })

  it('tells the wearer the ordinary route is taking over', () => {
    expect(liveFailureNote(new LiveError('Gemini Live 무료 사용량 한도에 걸렸어요.', true))).toContain(
      'Groq·Gemini',
    )
  })
})

describe('one live session', () => {
  it('sends the setup once the socket opens and waits for setupComplete', async () => {
    const { socket, session } = harness()
    const opened = session.open()
    socket.open()
    expect(socket.json[0]).toHaveProperty('setup')
    expect(session.isReady).toBe(false)
    socket.push({ setupComplete: {} })
    await opened
    expect(session.isReady).toBe(true)
  })

  it('sends nothing until the setup is accepted', async () => {
    const { socket, session } = harness()
    const opened = session.open()
    socket.open()
    session.sendAudio(pcm(320))
    expect(socket.json.some((m) => 'realtimeInput' in m)).toBe(false)
    socket.push({ setupComplete: {} })
    await opened
    session.sendAudio(pcm(320))
    const sent = socket.json.filter((m) => 'realtimeInput' in m)
    expect(sent).toHaveLength(1)
    const audio = (sent[0].realtimeInput as { audio: { data: string; mimeType: string } }).audio
    expect(audio.mimeType).toBe(LIVE_INPUT_MIME)
    expect(base64ToPcm(audio.data).length).toBe(640)
  })

  it('ends the question with audioStreamEnd and resolves on turnComplete', async () => {
    const { socket, session } = harness()
    const opened = session.open()
    socket.open()
    socket.push({ setupComplete: {} })
    await opened
    const turn = session.endTurn()
    expect(socket.json.at(-1)).toMatchObject({ realtimeInput: { audioStreamEnd: true } })
    socket.push({ serverContent: { inputTranscription: { text: '다낭 날씨 어때' } } })
    socket.push({ serverContent: { outputTranscription: { text: '지금 28도예요. ' } } })
    socket.push({
      serverContent: {
        modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: pcmToBase64(pcm(24000)) } }] },
      },
    })
    socket.push({ serverContent: { outputTranscription: { text: '바람은 약해요.' } } })
    socket.push({ serverContent: { turnComplete: true } })
    const done = await turn
    expect(done.heard).toBe('다낭 날씨 어때')
    expect(done.said).toBe('지금 28도예요. 바람은 약해요.')
    expect(done.audioMs).toBe(1000)
  })

  it('turns the transcript into a lens answer', async () => {
    const { socket, session } = harness()
    const opened = session.open()
    socket.open()
    socket.push({ setupComplete: {} })
    await opened
    socket.push({
      serverContent: {
        inputTranscription: { text: '다낭 날씨' },
        outputTranscription: { text: '지금 28도인데 바람이 약해요. 비는 30% 정도 와요. 우산을 챙기세요.' },
        turnComplete: true,
      },
    })
    const answer = session.answer()
    expect(answer.headline).toContain('28도')
    expect(answer.lines.length).toBeGreaterThan(0)
    expect(answer.detail).toContain('우산')
  })

  it('reports the wearer’s words while they are still speaking', async () => {
    const onHeard = vi.fn()
    const { socket, session } = harness({ onHeard })
    const opened = session.open()
    socket.open()
    socket.push({ setupComplete: {} })
    await opened
    socket.push({ serverContent: { inputTranscription: { text: '다낭' } } })
    socket.push({ serverContent: { inputTranscription: { text: ' 맛집' } } })
    expect(onHeard).toHaveBeenLastCalledWith('다낭 맛집', false)
  })

  it('plays each audio chunk through the player callback', async () => {
    const onAudio = vi.fn()
    const { socket, session } = harness({ onAudio })
    const opened = session.open()
    socket.open()
    socket.push({ setupComplete: {} })
    await opened
    socket.push({
      serverContent: {
        modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: pcmToBase64(pcm(2400)) } }] },
      },
    })
    expect(onAudio).toHaveBeenCalledTimes(1)
    expect(session.audioLengthMs).toBe(100)
  })

  it('rejects a handshake that hits the free-tier limit', async () => {
    const { socket, session } = harness()
    const opened = session.open()
    socket.open()
    socket.push({ error: { code: 429, message: 'Resource has been exhausted (e.g. check quota).' } })
    await expect(opened).rejects.toMatchObject({ rateLimited: true })
    expect(session.partial.said).toBe('')
  })

  it('rejects when the socket closes with a server error before setup', async () => {
    const { socket, session } = harness()
    const opened = session.open()
    socket.open()
    socket.onclose?.({ code: 1011, reason: 'internal error' })
    await expect(opened).rejects.toBeInstanceOf(LiveError)
  })

  it('keeps the close code and reason when the error event comes first (1.4.8)', async () => {
    vi.useFakeTimers()
    try {
      const { socket, session } = harness()
      const opened = session.open()
      socket.open()
      // The browser fires `error`, then `close` with what the server said.
      socket.onerror?.({})
      socket.onclose?.({ code: 1007, reason: 'Unknown name "speechConfig" at \'setup\'' })
      await expect(opened).rejects.toThrow(/speechConfig/)
    } finally {
      vi.useRealTimers()
    }
  })

  it('falls back to the generic message when no close follows the error', async () => {
    vi.useFakeTimers()
    try {
      const { socket, session } = harness()
      const opened = session.open()
      socket.open()
      socket.onerror?.({})
      const assertion = expect(opened).rejects.toThrow(/인터넷과 키/)
      await vi.advanceTimersByTimeAsync(LIVE_ERROR_GRACE_MS + 100)
      await assertion
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not fail a setup that finished while the error grace was running', async () => {
    vi.useFakeTimers()
    try {
      const { socket, session } = harness()
      const opened = session.open()
      socket.open()
      socket.onerror?.({})
      socket.push({ setupComplete: {} })
      await opened
      await vi.advanceTimersByTimeAsync(LIVE_ERROR_GRACE_MS + 100)
      expect(session.isReady).toBe(true)
      expect(session.partial.said).toBe('')
    } finally {
      vi.useRealTimers()
    }
  })

  it('hands back the words heard so far when the answer fails', async () => {
    const { socket, session } = harness()
    const opened = session.open()
    socket.open()
    socket.push({ setupComplete: {} })
    await opened
    const turn = session.endTurn()
    socket.push({ serverContent: { inputTranscription: { text: '근처 약국 어디야' } } })
    socket.push({ error: { code: 429, message: 'quota' } })
    await expect(turn).rejects.toMatchObject({ rateLimited: true })
    expect(session.partial.heard).toBe('근처 약국 어디야')
  })

  it('fails at once when the tap comes before the setup was accepted', async () => {
    const { socket, session } = harness()
    const opened = session.open()
    socket.open()
    await expect(session.endTurn()).rejects.toBeInstanceOf(LiveError)
    socket.push({ setupComplete: {} })
    await opened
  })

  it('stops on a double tap: the socket closes and the wait ends', async () => {
    const { socket, session } = harness()
    const opened = session.open()
    socket.open()
    socket.push({ setupComplete: {} })
    await opened
    const turn = session.endTurn()
    session.cancel()
    expect(socket.closedWith).toMatchObject({ code: 1000 })
    await expect(turn).rejects.toBeInstanceOf(LiveError)
  })
})

describe('the mode helpers', () => {
  it('knows when the live route can be tried', () => {
    const live = parseSettings(JSON.stringify({ llm: 'live', geminiKey: 'AIza' }))
    expect(liveMode(live)).toBe(true)
    expect(liveAvailable(live)).toBe(true)
    expect(liveAvailable(live, Date.now() + 60_000)).toBe(false)
    const noKey = parseSettings(JSON.stringify({ llm: 'live' }))
    expect(liveAvailable(noKey)).toBe(false)
    expect(liveMode(DEFAULT_SETTINGS)).toBe(false)
  })

  it('names the engine on the phone', () => {
    expect(engineLabel(parseSettings(JSON.stringify({ llm: 'live', geminiKey: 'k' })))).toBe(
      'Gemini Live',
    )
  })

  it('keeps a saved voice and falls back to the default one', () => {
    expect(parseSettings(JSON.stringify({ liveVoice: 'Aoede' })).liveVoice).toBe('Aoede')
    expect(parseSettings(JSON.stringify({ liveVoice: '  ' })).liveVoice).toBe(DEFAULT_LIVE_VOICE)
    expect(parseSettings(JSON.stringify({ llm: 'nonsense' })).llm).toBe('auto')
    expect(parseSettings(JSON.stringify({ llm: 'live' })).llm).toBe('live')
  })

  it('offers the Live voices with Korean descriptions, women and men (1.4.7)', () => {
    const ids = LIVE_VOICES.map((v) => v.id)
    expect(ids).toEqual(['Kore', 'Aoede', 'Charon', 'Puck', 'Fenrir', 'Orus'])
    expect(LIVE_VOICES[0].label).toContain('여성')
    expect(LIVE_VOICES.find((v) => v.id === 'Charon')?.label).toContain('남성')
    expect(LIVE_VOICES.every((v) => v.label.includes(v.id) && /[가-힣]/.test(v.label))).toBe(true)
    expect(isLiveVoice('Puck')).toBe(true)
    expect(isLiveVoice('NotAVoice')).toBe(false)
    expect(liveVoiceLabel('Kore')).toContain('여성')
    // A name typed by an older install is still shown as itself.
    expect(liveVoiceLabel('Custom')).toBe('Custom')
    // The chosen voice reaches the setup message.
    const setup = buildLiveSetup({ voice: 'Charon' }) as {
      setup: { generationConfig: { speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: string } } } } }
    }
    expect(setup.setup.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName).toBe('Charon')
  })
})

describe('the player', () => {
  it('is null where the WebView has no AudioContext, so the caller reads instead', () => {
    // The node test environment has no window at all.
    expect(createLivePlayer()).toBe(null)
  })
})
