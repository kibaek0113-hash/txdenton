import { describe, expect, it } from 'vitest'
import {
  DEEPGRAM_STT_MODEL,
  GROQ_STT_MODEL,
  NO_SPEECH_MESSAGE,
  SttError,
  buildGroqForm,
  checkDeepgramKey,
  deepgramUrl,
  describeDeepgramError,
  describeGroqSttError,
  parseDeepgramTranscript,
  parseGroqTranscript,
  pcmSeconds,
  rankSttModels,
  toWav,
  transcribeDeepgram,
  transcribeGroq,
  usableTranscript,
} from '../src/stt'
import { SAMPLE_RATE } from '../src/recorder'

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

function makeFetch(handler: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  const calls: { url: string; init?: RequestInit }[] = []
  const fn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    calls.push({ url, init })
    return handler(url, init)
  }) as typeof fetch
  return { fn, calls }
}

const PCM = new Int16Array([0, 1000, -1000, 32767, -32768])

describe('WAV', () => {
  it('wraps PCM in a 16 kHz mono WAV header', () => {
    const wav = toWav(PCM)
    const view = new DataView(wav.buffer)
    const ascii = (off: number, len: number) =>
      String.fromCharCode(...Array.from({ length: len }, (_, i) => view.getUint8(off + i)))
    expect(ascii(0, 4)).toBe('RIFF')
    expect(ascii(8, 4)).toBe('WAVE')
    expect(ascii(12, 4)).toBe('fmt ')
    expect(view.getUint16(20, true)).toBe(1)
    expect(view.getUint16(22, true)).toBe(1)
    expect(view.getUint32(24, true)).toBe(SAMPLE_RATE)
    expect(view.getUint16(34, true)).toBe(16)
    expect(view.getUint32(40, true)).toBe(PCM.length * 2)
    expect(wav.byteLength).toBe(44 + PCM.length * 2)
    expect(Array.from(new Int16Array(wav.buffer, 44))).toEqual(Array.from(PCM))
  })

  it('counts seconds for the too-short check', () => {
    expect(pcmSeconds(new Int16Array(SAMPLE_RATE))).toBe(1)
    expect(pcmSeconds(new Int16Array(0))).toBe(0)
  })
})

describe('Groq Whisper', () => {
  it('builds a WAV form with the chosen model and lets Whisper detect the language', () => {
    const form = buildGroqForm(toWav(PCM), 'whisper-large-v3')
    expect(form.get('model')).toBe('whisper-large-v3')
    // Korean or English: no forced hint, so Whisper does not hear English as Korean.
    expect(form.get('language')).toBeNull()
    expect(form.get('response_format')).toBe('json')
    expect(form.get('temperature')).toBe('0')
    expect(form.get('file')).toBeInstanceOf(Blob)
  })

  it('ranks the turbo model first and skips English-only models', () => {
    expect(rankSttModels(['whisper-large-v3', 'whisper-large-v3-turbo', 'distil-whisper-large-v3-en'])).toEqual([
      GROQ_STT_MODEL,
      'whisper-large-v3',
    ])
    expect(rankSttModels(['openai/gpt-oss-120b', 'whisper-large-v3-turbo'])).toEqual(['whisper-large-v3-turbo'])
  })

  it('posts the recording and reads the text', async () => {
    const { fn, calls } = makeFetch(() => json({ text: ' 다낭 날씨 어때? ' }))
    const text = await transcribeGroq(toWav(PCM), 'gsk_test', GROQ_STT_MODEL, fn)
    expect(text).toBe('다낭 날씨 어때?')
    expect(parseGroqTranscript({ text: '  응  ' })).toBe('응')
    expect(parseGroqTranscript({})).toBe('')
    expect(calls[0].url).toBe('https://api.groq.com/openai/v1/audio/transcriptions')
    const headers = calls[0].init?.headers as Record<string, string>
    expect(headers.Authorization).toBe('Bearer gsk_test')
    expect(calls[0].init?.body).toBeInstanceOf(FormData)
  })

  it('switches to a Whisper model the account offers when the saved name is refused', async () => {
    let audio = 0
    const { fn, calls } = makeFetch((url) => {
      if (url.endsWith('/models')) return json({ data: [{ id: 'whisper-large-v3' }] })
      audio++
      if (audio === 1) return json({ error: { message: 'model_not_found' } }, 404)
      return json({ text: '다시 시도했어요' })
    })
    const text = await transcribeGroq(toWav(PCM), 'gsk', GROQ_STT_MODEL, fn)
    expect(text).toBe('다시 시도했어요')
    expect(calls.some((c) => c.url.endsWith('/models'))).toBe(true)
  })

  it('explains a bad key, a long recording and a rate limit in Korean', () => {
    expect(describeGroqSttError(401, 'Invalid API Key').fatal).toBe(true)
    expect(describeGroqSttError(413, '').message).toMatch(/짧게/)
    expect(describeGroqSttError(429, '').message).toMatch(/한도/)
    expect(describeGroqSttError(404, 'model_not_found').modelMissing).toBe(true)
  })

  it('throws a typed error when the request fails', async () => {
    const { fn } = makeFetch(() => json({ error: { message: 'Invalid API Key' } }, 401))
    await expect(transcribeGroq(toWav(PCM), 'bad', GROQ_STT_MODEL, fn)).rejects.toBeInstanceOf(SttError)
  })
})

describe('Deepgram', () => {
  it('asks for Korean, punctuated, smart-formatted text', () => {
    const url = deepgramUrl()
    expect(url).toContain('/v1/listen?')
    expect(url).toContain(`model=${DEEPGRAM_STT_MODEL}`)
    expect(url).toContain('language=ko')
    expect(url).toContain('smart_format=true')
    expect(url).toContain('punctuate=true')
  })

  it('reads the first transcript', () => {
    expect(
      parseDeepgramTranscript({
        results: { channels: [{ alternatives: [{ transcript: ' 오늘 날씨 어때? ' }] }] },
      }),
    ).toBe('오늘 날씨 어때?')
    expect(parseDeepgramTranscript({})).toBe('')
  })

  it('posts the WAV with a Token header', async () => {
    const { fn, calls } = makeFetch(() =>
      json({ results: { channels: [{ alternatives: [{ transcript: '다낭은 선선해요' }] }] } }),
    )
    const text = await transcribeDeepgram(toWav(PCM), 'dg_key', DEEPGRAM_STT_MODEL, fn)
    expect(text).toBe('다낭은 선선해요')
    const headers = calls[0].init?.headers as Record<string, string>
    expect(headers.Authorization).toBe('Token dg_key')
    expect(headers['Content-Type']).toBe('audio/wav')
  })

  it('checks a key against the project list', async () => {
    const { fn, calls } = makeFetch(() => json({ projects: [{ project_id: '1' }] }))
    const message = await checkDeepgramKey('dg', fn)
    expect(message).toContain('정상')
    expect((calls[0].init?.headers as Record<string, string>).Authorization).toBe('Token dg')
  })

  it('explains a refused key', () => {
    expect(describeDeepgramError(401, '').fatal).toBe(true)
    expect(describeDeepgramError(429, '').message).toMatch(/한도/)
  })
})

describe('usableTranscript', () => {
  it('trims a normal question and its punctuation', () => {
    expect(usableTranscript('  다낭 날씨 어때?  ')).toBe('다낭 날씨 어때')
    expect(usableTranscript('...안녕하세요...')).toBe('안녕하세요')
  })

  it('treats silence, sound tags and Whisper’s sign-off as nothing heard', () => {
    expect(usableTranscript('')).toBe('')
    expect(usableTranscript('[BLANK_AUDIO]')).toBe('')
    expect(usableTranscript('(음악)')).toBe('')
    expect(usableTranscript('시청해 주셔서 감사합니다')).toBe('')
    expect(NO_SPEECH_MESSAGE).toContain('다시')
  })
})
