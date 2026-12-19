// 🎵 Six seconds of the room, answered by Gemini's own audio input or — when
// that is blocked or has no key — by Whisper plus a Groq text model.

import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '../src/settings'
import {
  NO_SOUND_KEY,
  SOUND_MIN_SECONDS,
  SOUND_SECONDS,
  buildGeminiAudioRequest,
  bytesToBase64,
  recognizeSound,
  soundPrompt,
  transcriptQuestion,
} from '../src/hear'

const GOOD = `[요약] 베트남어로 "얼마예요?"라고 해요
[핵심]
지금 들리는 말은 베트남어예요
"바오 뉘에우 띠엔"은 얼마냐는 뜻이에요
[본문] 옆 테이블에서 가격을 물어보는 소리예요. 시장에서 그대로 써도 돼요.`

const WAV = new Uint8Array([82, 73, 70, 70, 0, 0, 0, 0])

function geminiOk(text = GOOD): Response {
  return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
}

function groqChat(text = GOOD): Response {
  return new Response(JSON.stringify({ choices: [{ message: { content: text } }] }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
}

function groqTranscript(text: string): Response {
  return new Response(JSON.stringify({ text }), { status: 200, headers: { 'Content-Type': 'application/json' } })
}

function err(message: string, status: number): Response {
  return new Response(JSON.stringify({ error: { message } }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

const bothKeys = { ...DEFAULT_SETTINGS, groqKey: 'gsk', geminiKey: 'AIza' }

describe('one listen', () => {
  it('lasts long enough to know and short enough to wait for', () => {
    expect(SOUND_SECONDS).toBe(6)
    expect(SOUND_MIN_SECONDS).toBeLessThan(SOUND_SECONDS)
  })

  it('carries the wearer’s question into the prompt', () => {
    const p = soundPrompt('무슨 말이야?')
    expect(p).toContain('무슨 말이야?')
    expect(p).toContain('[요약]')
    // 1.4.3: no country is assumed; the place comes from the phone when it has one.
    expect(p).not.toContain('Vietnam')
    expect(soundPrompt('무슨 말이야?', '광주광역시 치평동')).toContain('The wearer is in 광주 right now')
    // A title is never invented: the prompt says so in words the model follows.
    expect(p).toContain('Never invent a title')
  })

  it('builds the question Whisper’s transcript is handed to', () => {
    const q = transcriptQuestion('cho tôi một ly cà phê', '무슨 말이야')
    expect(q).toContain('cho tôi một ly cà phê')
    expect(q).toContain('무슨 말이야')
  })
})

describe('the audio request', () => {
  it('encodes the whole WAV as base64, exactly', () => {
    const bytes = new Uint8Array(2048).map((_, i) => i % 251)
    expect(bytesToBase64(bytes)).toBe(Buffer.from(bytes).toString('base64'))
    // The long-clip path (bigger than one String.fromCharCode chunk) is the same.
    const big = new Uint8Array(100000).map((_, i) => i % 253)
    expect(bytesToBase64(big)).toBe(Buffer.from(big).toString('base64'))
  })

  it('sends it to Gemini as inline audio/wav', () => {
    const body = buildGeminiAudioRequest('AAAA', 'prompt') as {
      contents: { parts: ({ inlineData?: { mimeType: string; data: string } } | { text?: string })[] }[]
    }
    const inline = body.contents[0].parts.find((p) => 'inlineData' in p) as {
      inlineData: { mimeType: string; data: string }
    }
    expect(inline.inlineData).toEqual({ mimeType: 'audio/wav', data: 'AAAA' })
  })
})

describe('recognising a sound', () => {
  it('sends the audio to Gemini first, and answers', async () => {
    const calls: string[] = []
    const r = await recognizeSound(WAV, bothKeys, '지금 나오는 노래 뭐야', async (url) => {
      calls.push(String(url))
      return geminiOk()
    })
    expect(calls[0]).toContain('generativelanguage')
    expect(r.provider).toBe('gemini')
    expect(r.headline).toContain('베트남어')
    expect(r.lines.length).toBeGreaterThanOrEqual(2)
  })

  it('falls back to Whisper and a text model when Gemini refuses', async () => {
    const calls: { url: string; body?: unknown }[] = []
    const r = await recognizeSound(WAV, bothKeys, '무슨 말이야', async (url, init) => {
      calls.push({ url: String(url), body: init?.body })
      const u = String(url)
      if (u.includes('generativelanguage')) return err('User location is not supported', 400)
      if (u.includes('/audio/transcriptions')) return groqTranscript('cho tôi một ly cà phê')
      return groqChat()
    })
    expect(r.provider).toBe('groq')
    expect(r.heard).toBe('cho tôi một ly cà phê')
    const chat = calls.find((c) => c.url.includes('/chat/completions'))
    expect(String(chat?.body)).toContain('cho tôi một ly cà phê')
  })

  it('does not pin Korean on a sound it is meant to identify', async () => {
    // The question route pins ko so Whisper stops drifting; this route must not,
    // or a Vietnamese sentence comes back as Korean nonsense.
    let form: FormData | undefined
    await recognizeSound(WAV, { ...DEFAULT_SETTINGS, groqKey: 'gsk' }, '', async (url, init) => {
      if (String(url).includes('/audio/transcriptions')) {
        form = init?.body as FormData
        return groqTranscript('xin chào')
      }
      return groqChat()
    })
    expect(form?.get('language')).toBeNull()
    expect(form?.get('prompt')).toBeNull()
  })

  it('says which key is missing, and refuses an empty recording', async () => {
    await expect(recognizeSound(WAV, DEFAULT_SETTINGS, '', async () => geminiOk())).rejects.toThrow(NO_SOUND_KEY)
    await expect(recognizeSound(new Uint8Array(), bothKeys, '', async () => geminiOk())).rejects.toThrow(/비어/)
  })

  it('reports a listen that heard nothing instead of making something up', async () => {
    await expect(
      recognizeSound(WAV, { ...DEFAULT_SETTINGS, groqKey: 'gsk' }, '', async (url) => {
        if (String(url).includes('/audio/transcriptions')) return groqTranscript('   ')
        return groqChat()
      }),
    ).rejects.toThrow(/들린 말이 없어요/)
  })
})
