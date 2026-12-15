// The translation engines as they were brought into the one app (1.3.0).
//
// The stand-alone app's own suite is not carried over, so these pin what the
// merged code must still do: the request it builds, the words it refuses to
// translate, and the sentence it puts on the lens.

import { describe, expect, it } from 'vitest'
import {
  BROADCAST_MIN_CONFIDENCE,
  MIN_CONFIDENCE,
  authProtocols,
  buildListenUrl,
  listenConfig,
  minConfidenceFor,
  parseDeepgramMessage,
} from '../src/trans/deepgram'
import { classify, langOf, scriptOf, usableTranscript } from '../src/trans/classify'
import {
  buildLiveSetup,
  buildLiveUrl,
  bytesToInt16,
  friendlyCloseReason,
  liveModelName,
  mergeTranscript,
  parseLiveMessage,
} from '../src/trans/gemini-live'
import { buildChatRequest, chatSystem, cleanAnswer, freePair, parseChat, translateInstruction } from '../src/trans/groq'
import { buildPrompt, parseResponse } from '../src/trans/gemini'
import {
  DEFAULT_TARGET_LANG,
  LANGUAGE_GROUPS,
  isLanguageCode,
  koreanTarget,
  languageName,
  latinLensSafe,
  translatorCode,
} from '../src/trans/languages'
import { annotateKrw, findPrices, formatWon, parseRates } from '../src/trans/currency'
import { renderLens } from '../src/trans/lens'
import type { Utterance } from '../src/trans/transcript'

describe('which language was heard (classify)', () => {
  it('reads Vietnamese with its diacritics, and Hangul as the wearer', () => {
    expect(langOf('Cái này bao nhiêu tiền?')).toBe('vi')
    expect(langOf('이거 얼마예요')).toBe('ko')
  })

  it('keeps English out of the Vietnamese lens', () => {
    // Whisper answers whatever it hears; plain English is not the language the
    // wearer asked for.
    expect(langOf('How much is this?')).toBe('other')
  })

  it('names a script it can see, and refuses scriptless noise', () => {
    expect(scriptOf('こんにちは')).toBe('ja')
    expect(scriptOf('你好')).toBe('zh')
    expect(scriptOf('Привет')).toBe('cyrillic')
    expect(langOf('こんにちは', 'ja')).toBe('ja')
    expect(langOf('こんにちは', 'vi')).toBe('other')
    expect(classify('', undefined, undefined, 'vi')).toBe('other')
    // Whisper's own "no speech" score above the cutoff is never speech.
    expect(classify('Cái này', 'vi', 0.95, 'vi')).toBe('other')
  })

  it('drops filler and repeated-token garbage before any translation', () => {
    expect(usableTranscript('Thank you.', 0.9, MIN_CONFIDENCE, 'en')).toBe(false)
    expect(usableTranscript('a', 0.9, MIN_CONFIDENCE, 'vi')).toBe(false)
    expect(usableTranscript('Cái này bao nhiêu tiền?', 0.2, MIN_CONFIDENCE, 'vi')).toBe(false)
    // A TV across the room scores low but is real speech in broadcast mode.
    expect(usableTranscript('Cái này bao nhiêu tiền?', 0.3, minConfidenceFor('broadcast'), 'vi')).toBe(true)
    expect(BROADCAST_MIN_CONFIDENCE).toBeLessThan(MIN_CONFIDENCE)
  })
})

describe('the language catalog', () => {
  it('defaults to Vietnamese, and answers to every code the phone offers', () => {
    expect(DEFAULT_TARGET_LANG).toBe('vi')
    expect(isLanguageCode('vi')).toBe(true)
    expect(isLanguageCode('xx')).toBe(false)
    for (const group of LANGUAGE_GROUPS) {
      for (const code of group.codes) expect(isLanguageCode(code)).toBe(true)
    }
    expect(languageName('vi')).toBe('베트남어')
  })

  it('knows which scripts the lens can draw, and what Korean becomes', () => {
    expect(latinLensSafe('vi')).toBe(true)
    expect(latinLensSafe('ja')).toBe(false)
    expect(latinLensSafe('ru')).toBe(false)
    expect(koreanTarget('vi')).toBe('vi')
    expect(koreanTarget('auto')).toBe('en')
    expect(translatorCode('zh')).toBe('zh-CN')
  })
})

describe('Deepgram live recognition', () => {
  it('asks for raw 16 kHz PCM with interim results', () => {
    const url = buildListenUrl()
    expect(url).toContain('model=nova-3')
    expect(url).toContain('language=vi')
    expect(url).toContain('encoding=linear16')
    expect(url).toContain('sample_rate=16000')
    expect(url).toContain('interim_results=true')
    expect(url).toContain('endpointing=350')
  })

  it('puts the key in a subprotocol, because a WebView cannot set headers', () => {
    expect(authProtocols('dg_key')).toEqual(['token', 'dg_key'])
    expect(buildListenUrl().startsWith('wss://api.deepgram.com/v1/listen')).toBe(true)
  })

  it('asks for the multilingual model only when it must', () => {
    expect(listenConfig('vnOnly', 'nova-3', false, 'vi')).toEqual({ model: 'nova-3', language: 'vi', languageHint: [] })
    expect(listenConfig('vnOnly', 'nova-3', true, 'vi').language).toBe('multi')
    expect(listenConfig('vnOnly', 'nova-3', false, 'auto').language).toBe('multi')
  })

  it('reads a results frame, an error and metadata', () => {
    const results = parseDeepgramMessage(
      JSON.stringify({
        type: 'Results',
        is_final: true,
        speech_final: true,
        channel: { alternatives: [{ transcript: 'Xin chào', confidence: 0.9 }] },
      }),
    )
    expect(results).toMatchObject({ kind: 'results', text: 'Xin chào', confidence: 0.9, isFinal: true })
    expect(parseDeepgramMessage(JSON.stringify({ type: 'Metadata' }))).toEqual({ kind: 'metadata' })
    expect(parseDeepgramMessage(JSON.stringify({ type: 'Error', message: 'bad' }))).toEqual({
      kind: 'error',
      message: 'bad',
    })
    expect(parseDeepgramMessage('not json')).toBeNull()
  })
})

describe('Gemini 4 Live translate', () => {
  it('builds the setup the documented live-translate model wants', () => {
    const setup = buildLiveSetup({ model: 'gemini-4-live-translate' }) as {
      setup: Record<string, unknown> & { generationConfig: Record<string, unknown> }
    }
    expect(setup.setup.model).toBe('models/gemini-4-live-translate')
    expect(setup.setup.inputAudioTranscription).toEqual({})
    expect(setup.setup.outputAudioTranscription).toEqual({})
    expect(setup.setup.generationConfig).toMatchObject({
      responseModalities: ['AUDIO'],
      translationConfig: { targetLanguageCode: 'ko', echoTargetLanguage: false },
    })
    expect(liveModelName('')).toBe('models/gemini-4-live-translate')
    expect(buildLiveUrl(' AIza_x ')).toContain('key=AIza_x')
  })

  it('joins a growing transcript without repeating it', () => {
    expect(mergeTranscript('Xin chào', 'Xin chào bạn')).toBe('Xin chào bạn')
    expect(mergeTranscript('Xin chào', 'bạn')).toBe('Xin chào bạn')
    expect(mergeTranscript('Xin chào', 'Xin')).toBe('Xin chào')
    expect(mergeTranscript('', '  ')).toBe('')
  })

  it('reads a subtitled turn, its audio and its end', () => {
    const frame = JSON.stringify({
      serverContent: {
        inputTranscription: { text: 'Cái này bao nhiêu tiền?' },
        outputTranscription: { text: '이거 얼마예요?' },
        modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: 'AAE=' } }] },
        turnComplete: true,
      },
    })
    const ev = parseLiveMessage(frame)!
    expect(ev.kind).toBe('server')
    expect(ev.inputFinal?.text).toBe('Cái này bao nhiêu tiền?')
    expect(ev.output?.text).toBe('이거 얼마예요?')
    expect(ev.turnComplete).toBe(true)
    expect(Array.from(bytesToInt16(ev.audio!))).toEqual([256])
  })

  it('says a refused setup and a quota in Korean', () => {
    expect(friendlyCloseReason(1007, 'Unknown name "translation_config"')).toContain('설정을 거부')
    expect(friendlyCloseReason(1013)).toContain('잠시')
    expect(friendlyCloseReason(1000)).toContain('연결이 끊겼')
    expect(friendlyCloseReason(1011)).toContain('서버 오류')
  })
})

describe('the Groq translation half', () => {
  it('asks for one short Korean sentence, whichever way the speech went', () => {
    expect(chatSystem('vi')).toContain('Korean')
    expect(chatSystem('vi')).toContain('Vietnamese')
    expect(translateInstruction('vi')).toBe('Translate to Korean (해요체):')
    expect(translateInstruction('ko', 'vi')).toBe('Translate to Vietnamese:')
    const body = buildChatRequest('Xin chào', 'vi', 'openai/gpt-oss-120b', false, false, false, 'vi') as {
      messages: { role: string; content: string }[]
      max_tokens: number
    }
    expect(body.messages[1].content).toContain('Xin chào')
    // A reasoning model spends tokens in its thinking block.
    expect(body.max_tokens).toBeGreaterThanOrEqual(1024)
    // Nothing asks for JSON: Groq's own validator rejects that answer.
    expect(body).not.toHaveProperty('response_format')
  })

  it('cleans a model answer down to the sentence', () => {
    expect(cleanAnswer('  "이거 얼마예요?"  ')).toBe('이거 얼마예요?')
    expect(cleanAnswer('```\n이거 얼마예요?\n```')).toBe('이거 얼마예요?')
    expect(cleanAnswer('translation: 이거 얼마예요?')).toBe('이거 얼마예요?')
    expect(cleanAnswer('{"translation": "이거 얼마예요?"}')).toBe('이거 얼마예요?')
    expect(cleanAnswer('<think>hmm</think>이거 얼마예요?')).toBe('이거 얼마예요?')
    expect(parseChat({ choices: [{ message: { content: '이거 얼마예요?' } }] })).toBe('이거 얼마예요?')
    expect(parseChat({})).toBe('')
  })

  it('maps the keyless translators both ways', () => {
    expect(freePair('vi', 'vi')).toEqual({ sl: 'vi', tl: 'ko' })
    expect(freePair('ko', 'vi')).toEqual({ sl: 'ko', tl: 'vi' })
    expect(freePair('ko', 'auto')).toEqual({ sl: 'ko', tl: 'en' })
  })
})

describe('the Gemini one-shot translation', () => {
  it('asks for JSON with the three fields it reads', () => {
    const prompt = buildPrompt('vi')
    expect(prompt).toContain('Korean traveler')
    expect(prompt).toContain('"vi"')
    expect(prompt).toContain('"ko"')
    expect(parseResponse({ candidates: [{ content: { parts: [{ text: '{"language":"vi","original":"Xin chào","translation":"안녕하세요"}' }] } }] })).toEqual({
      language: 'vi',
      original: 'Xin chào',
      translation: '안녕하세요',
    })
    // A foreign line with no translation is a mislabel, and stays off the lens.
    expect(
      parseResponse({ candidates: [{ content: { parts: [{ text: '{"language":"vi","original":"Xin chào","translation":""}' }] } }] }),
    ).toEqual({ language: 'other', original: 'Xin chào', translation: '' })
  })
})

describe('local money in won', () => {
  it('finds the prices a traveler reads, and says them in 만 원', () => {
    const prices = findPrices('한 그릇 35만 동, 커피 $2')
    expect(prices.map((p) => p.currency)).toEqual(['VND', 'USD'])
    expect(formatWon(18000)).toBe('1.8만 원')
    expect(formatWon(950)).toBe('950원')
    expect(formatWon(150000000)).toBe('1.5억 원')
  })

  it('annotates once, never twice', () => {
    const once = annotateKrw('35만 동이에요')
    expect(once).toContain('(약 1.8만 원)')
    expect(annotateKrw(once)).toBe(once)
  })

  it('reads a live rate payload, and refuses a partial one', () => {
    const ok = parseRates({
      result: 'success',
      rates: { VND: 19.8, USD: 0.0007, JPY: 0.106, EUR: 0.00066, THB: 0.024, CNY: 0.005 },
    })
    expect(ok).not.toBeNull()
    expect(ok!.rates.VND).toBeGreaterThan(0)
    expect(parseRates({ result: 'success', rates: { VND: 19.8 } })).toBeNull()
    expect(parseRates(null)).toBeNull()
  })
})

describe('the subtitle on the lens', () => {
  const geo = { maxWidth: 560, maxLines: 4, measure: (t: string) => t.length * 8 }

  const utterance = (lang: string, original: string, translation: string, live = false): Utterance => ({
    id: 1,
    lang,
    original,
    translation,
    at: 0,
    live,
  })

  it('shows the original above its Korean by default', () => {
    const body = renderLens([utterance('vi', 'Xin chào', '안녕하세요')], {
      ...geo,
      showMine: false,
      bilingual: true,
      order: 'vi-ko',
      targetLang: 'vi',
    })
    expect(body.split('\n')).toEqual(['Xin chào', '안녕하세요'])
  })

  it('shows only the Korean when the wearer turned the original off', () => {
    const body = renderLens([utterance('vi', 'Xin chào', '안녕하세요')], {
      ...geo,
      showMine: false,
      bilingual: false,
      targetLang: 'vi',
    })
    expect(body).toBe('안녕하세요')
  })

  it('keeps a script the lens cannot draw off the glass, and the Korean on it', () => {
    const body = renderLens([utterance('ru', 'Привет', '안녕하세요')], {
      ...geo,
      showMine: false,
      bilingual: true,
      targetLang: 'ru',
    })
    expect(body).toBe('안녕하세요')
  })

  it('marks a sentence still being spoken, and drops pure noise', () => {
    const body = renderLens(
      [utterance('vi', 'Xin chào', '안녕하세요', true), utterance('other', '♪', '')],
      { ...geo, showMine: false, bilingual: false, targetLang: 'vi' },
    )
    expect(body).toContain('안녕하세요 …')
    expect(body).not.toContain('♪')
  })

  it('keeps the newest lines inside the window the wearer chose', () => {
    const many = Array.from({ length: 8 }, (_, i) => ({
      id: i,
      lang: 'vi',
      original: `line ${i}`,
      translation: `줄 ${i}`,
      at: i,
    }))
    const body = renderLens(many, { ...geo, showMine: false, bilingual: false, maxLines: 4, targetLang: 'vi' })
    expect(body.split('\n')).toEqual(['줄 4', '줄 5', '줄 6', '줄 7'])
  })
})
