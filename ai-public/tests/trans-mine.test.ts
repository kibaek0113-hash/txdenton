// 1.5.2: 말하기 mode's free pipeline — Groq Whisper hears the Korean, one Groq
// chat call returns the other language (plus kana / pinyin for the 한글 발음
// rule), and the keyless public translator answers when Groq comes back empty.

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { buildChatRequest, chatSystem, translateInstruction } from '../src/trans/groq'
import { DEFAULT_SETTINGS, type Settings } from '../src/settings'
import { transSettings } from '../src/trans/settings'
import {
  canSpeakKorean,
  readingAidFor,
  translateKoreanSpeech,
  translateKoreanText,
} from '../src/trans/mine'
import { resetModelCache } from '../src/trans/groq'
import { buildMineRequest, mineSystem, readingAidSystem } from '../src/trans/groq'

function app(patch: Partial<Settings> = {}): Settings {
  return { ...DEFAULT_SETTINGS, groqKey: 'gsk_test', geminiKey: '', ...patch }
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

const pcm = new Int16Array(8000)

beforeEach(() => {
  resetModelCache()
  vi.restoreAllMocks()
})

describe('Korean → the other language + 한글 발음', () => {
  it('reads the ||| answer from Groq for Vietnamese and builds the reading from the text', async () => {
    const fetchFn = vi.fn(async () =>
      json({ choices: [{ message: { content: 'Xin chào ||| 신 짜오↘' } }] }),
    ) as unknown as typeof fetch
    const r = await translateKoreanText('안녕하세요', transSettings(app()), fetchFn)
    expect(r.translation).toBe('Xin chào')
    expect(r.pronunciation).toBe('신 짜오↘')
  })

  it('uses the kana reading for Japanese and pinyin for Chinese', async () => {
    const ja = vi.fn(async () =>
      json({ choices: [{ message: { content: 'ありがとうございます ||| ありがとうございます' } }] }),
    ) as unknown as typeof fetch
    const j = await translateKoreanText('감사합니다', transSettings(app({ transLang: 'ja' })), ja)
    expect(j.translation).toBe('ありがとうございます')
    expect(j.pronunciation).toBe('아리가토-고자이마스')

    const zh = vi.fn(async () =>
      json({ choices: [{ message: { content: '你好 ||| nǐ hǎo' } }] }),
    ) as unknown as typeof fetch
    const z = await translateKoreanText('안녕하세요', transSettings(app({ transLang: 'zh' })), zh)
    expect(z.translation).toBe('你好')
    expect(z.pronunciation).toBe('니↓ 하오↓')
  })

  it('asks Groq for the translation and the reading aid in one request', () => {
    expect(mineSystem('ja')).toContain('hiragana')
    expect(mineSystem('zh')).toContain('Hanyu Pinyin')
    expect(mineSystem('vi')).toContain('Vietnamese')
    expect(mineSystem('vi')).not.toContain('|||')
    const body = buildMineRequest('안녕하세요', 'zh', 'model-x') as {
      model: string
      messages: { role: string; content: string }[]
    }
    expect(body.messages[0].content).toContain('|||')
    expect(body.messages[1].content).toContain('안녕하세요')
  })

  it('falls back to the keyless translator when Groq answers nothing, and still reads Vietnamese', async () => {
    const fetchFn = vi.fn(async (input: string | URL | Request) => {
      const url = String(input)
      if (url.includes('api.groq.com/chat/completions')) return json({ choices: [{ message: { content: '' } }] })
      if (url.includes('api.groq.com/models')) return json({ data: [] })
      if (url.includes('translate.googleapis.com')) {
        return json([[['Cảm ơn bạn', 'Thanks', null, null]], null, 'ko'])
      }
      return json({}, 404)
    }) as unknown as typeof fetch
    const r = await translateKoreanText('고마워요', transSettings(app()), fetchFn)
    expect(r.translation).toBe('Cảm ơn bạn')
    expect(r.pronunciation).toBe('깜↓↗ 언 반↓')
  })
})

describe('말하기 mode speech', () => {
  it('hears the Korean, translates it and returns the reading in one flow', async () => {
    const calls: string[] = []
    const fetchFn = vi.fn(async (input: string | URL | Request) => {
      const url = String(input)
      calls.push(url)
      if (url.includes('/audio/transcriptions')) return json({ text: '감사합니다' })
      if (url.includes('/chat/completions')) return json({ choices: [{ message: { content: 'ありがとう' } }] })
      return json({}, 404)
    }) as unknown as typeof fetch
    const r = await translateKoreanSpeech(pcm, transSettings(app({ transLang: 'ja' })), fetchFn)
    expect(r.korean).toBe('감사합니다')
    expect(r.translation).toBe('ありがとう')
    expect(r.pronunciation).toBe('아리가토-')
    expect(calls.some((u) => u.includes('/audio/transcriptions'))).toBe(true)
    expect(calls.some((u) => u.includes('/chat/completions'))).toBe(true)
  })

  it('says which key is needed when neither Groq nor Gemini is saved', async () => {
    expect(canSpeakKorean(transSettings(app()))).toBe(true)
    expect(canSpeakKorean(transSettings(app({ groqKey: '', geminiKey: '' })))).toBe(false)
    await expect(translateKoreanSpeech(pcm, transSettings(app({ groqKey: '', geminiKey: '' })))).rejects.toThrow('Groq')
  })

  it('uses Gemini audio translation with only a Gemini key, and asks it for pinyin on Chinese', async () => {
    const fetchFn = vi.fn(async (input: string | URL | Request) => {
      const url = String(input)
      if (url.includes(':generateContent')) {
        return json({
          candidates: [
            { content: { parts: [{ text: '{"language":"ko","original":"안녕하세요","translation":"你好"}' }] } },
          ],
        })
      }
      return json({}, 404)
    })
    // 1) audio translate call, 2) text reading-aid call.
    let n = 0
    const routed = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      n++
      if (n === 1) return (fetchFn as unknown as (i: string | URL | Request) => Promise<Response>)(input)
      const body = String(init?.body ?? '')
      if (body.includes('Hanyu Pinyin')) {
        return json({ candidates: [{ content: { parts: [{ text: 'nǐ hǎo' }] } }] })
      }
      return json({}, 404)
    }) as unknown as typeof fetch
    const r = await translateKoreanSpeech(pcm, transSettings(app({ groqKey: '', geminiKey: 'AIza_x', transLang: 'zh' })), routed)
    expect(r.korean).toBe('안녕하세요')
    expect(r.translation).toBe('你好')
    expect(r.pronunciation).toBe('니↓ 하오↓')
  })
})

describe('reading aid and prompt compatibility', () => {
  it('asks for kana, pinyin and Hangul respectively', () => {
    expect(readingAidSystem('ja')).toContain('hiragana')
    expect(readingAidSystem('zh')).toContain('Pinyin')
    expect(readingAidSystem('en')).toContain('Hangul')
  })

  it('keeps the older translation prompt untouched (1.3.0 contract)', () => {
    expect(chatSystem('vi')).toContain('Korean')
    expect(translateInstruction('ko', 'vi')).toBe('Translate to Vietnamese:')
    expect(buildChatRequest('안녕', 'ko', 'm', false, false, false, 'vi')).toBeTruthy()
  })

  it('returns a reading aid from Groq when one is asked for an already translated line', async () => {
    const fetchFn = vi.fn(async () => json({ choices: [{ message: { content: 'とうきょう' } }] })) as unknown as typeof fetch
    expect(await readingAidFor('東京', transSettings(app({ transLang: 'ja' })), fetchFn)).toBe('とうきょう')
  })
})
