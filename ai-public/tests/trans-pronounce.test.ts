// 1.5.2: the 한글 발음 guide — Korean-script reading built from the translated
// sentence with no extra paid API. Vietnamese is read straight from the text (six
// tones as arrows), Japanese kana → Hangul with `-` and ㅅ/ㄴ batchim, and
// Chinese pinyin → Hangul with the four tone arrows.

import { describe, expect, it } from 'vitest'
import {
  PRON_PREFIX,
  cleanAid,
  formatPronLine,
  isKanaOnly,
  japaneseKanaToHangul,
  lensSafePron,
  parseRichReply,
  pinyinToHangul,
  pronunciationFor,
  vietnameseSyllable,
  vietnameseToHangul,
} from '../src/trans/pronounce'

describe('Vietnamese 한글 발음 with tone arrows', () => {
  it('reads each syllable in Hangul and marks its tone', () => {
    expect(vietnameseSyllable('chào')).toBe('짜오↘') // huyền
    expect(vietnameseSyllable('xin')).toBe('신') // ngang
    expect(vietnameseSyllable('cảm')).toBe('깜↓↗') // hỏi
    expect(vietnameseSyllable('nước')).toBe('느억↗') // sắc
    expect(vietnameseSyllable('nặng')).toBe('낭↓') // nặng
    expect(vietnameseSyllable('ngã')).toBe('아↗↘') // ngã
  })

  it('turns “Xin chào” into the line the wearer reads out loud', () => {
    expect(vietnameseToHangul('Xin chào')).toBe('신 짜오↘')
    expect(vietnameseToHangul('Cảm ơn')).toBe('깜↓↗ 언')
    expect(vietnameseToHangul('Đà Nẵng')).toBe('다↘ 낭↗↘')
    expect(vietnameseToHangul('Bao nhiêu tiền?')).toBe('바오 니에우 띠엔↘?')
  })

  it('keeps punctuation and leaves words with no Vietnamese reading alone', () => {
    expect(vietnameseToHangul('Xin chào!')).toBe('신 짜오↘!')
    expect(vietnameseToHangul('Hello')).toBe('Hello')
  })
})

describe('Japanese kana → Hangul', () => {
  it('reads ordinary kana, long vowels as -, and っ as a ㅅ batchim', () => {
    expect(japaneseKanaToHangul('ありがとう')).toBe('아리가토-')
    expect(japaneseKanaToHangul('がっこう')).toBe('갓코-')
    expect(japaneseKanaToHangul('コーヒー')).toBe('코-히-')
    expect(japaneseKanaToHangul('せんせい')).toBe('센세-')
    expect(japaneseKanaToHangul('こんにちは')).toBe('콘니치하')
    expect(japaneseKanaToHangul('すみません')).toBe('스미마센')
  })

  it('knows kana-only text from text that needs a kanji reading', () => {
    expect(isKanaOnly('ありがとうございます')).toBe(true)
    expect(isKanaOnly('東京タワー')).toBe(false)
    // Kanji alone cannot be read here; the AI translator supplies the kana.
    expect(japaneseKanaToHangul('東京')).toBe('')
    expect(pronunciationFor('東京タワー', 'ja', 'とうきょうたわー')).toBe('토-쿄-타와-')
  })
})

describe('Chinese pinyin → Hangul with tone arrows', () => {
  it('puts the four tones in arrows after each syllable', () => {
    expect(pinyinToHangul('nǐ hǎo')).toBe('니↓ 하오↓')
    expect(pinyinToHangul('zhōng guó')).toBe('종→ 구오↗')
    expect(pinyinToHangul('xiè xie')).toBe('시에↘ 시에')
    expect(pinyinToHangul('Běijīng')).toBe('베이↓ 징→')
  })

  it('reads joined syllables and j/q/x ü syllables', () => {
    expect(pinyinToHangul('zhōngguó')).toBe('종→ 구오↗')
    expect(pinyinToHangul('qu')).toBe('취')
    expect(pinyinToHangul('xuéxí')).toBe('쉬에↗ 시↗')
  })

  it('refuses pinyin it cannot read instead of printing raw letters', () => {
    expect(pinyinToHangul('qqq')).toBe('')
  })
})

describe('choosing and formatting the reading', () => {
  it('uses the rule that fits the language', () => {
    expect(pronunciationFor('Xin chào', 'vi')).toBe('신 짜오↘')
    expect(pronunciationFor('ありがとう', 'ja')).toBe('아리가토-')
    expect(pronunciationFor('你好', 'zh', 'nǐ hǎo')).toBe('니↓ 하오↓')
    expect(pronunciationFor('你好', 'zh')).toBe('')
    expect(pronunciationFor('Good morning', 'en', '굿 모닝')).toBe('굿 모닝')
  })

  it('formats the line with the ▶ marker once, and keeps it lens-safe', () => {
    expect(formatPronLine('신 짜오↘')).toBe(`${PRON_PREFIX}신 짜오↘`)
    expect(formatPronLine('▶ 신 짜오↘')).toBe('▶ 신 짜오↘')
    expect(cleanAid('발음: ▶ 신 짜오↘')).toBe('신 짜오↘')
    expect(lensSafePron('신 짜오↘')).toBe(true)
    expect(lensSafePron('니↓ 하오↓')).toBe(true)
  })
})

describe('reading the AI’s two-part answer', () => {
  it('splits translation and reading aid on |||', () => {
    expect(parseRichReply('Xin chào ||| 신 짜오↘')).toEqual({ translation: 'Xin chào', aid: '신 짜오↘' })
    expect(parseRichReply('東京タワー ||| とうきょうたわー')).toEqual({
      translation: '東京タワー',
      aid: 'とうきょうたわー',
    })
  })

  it('reads JSON and two-line answers too', () => {
    expect(parseRichReply('{"translation":"你好","pinyin":"nǐ hǎo"}')).toEqual({ translation: '你好', aid: 'nǐ hǎo' })
    expect(parseRichReply('Cảm ơn\n▶ 깜 언')).toEqual({ translation: 'Cảm ơn', aid: '깜 언' })
    expect(parseRichReply('Xin chào')).toEqual({ translation: 'Xin chào', aid: '' })
    expect(parseRichReply('')).toEqual({ translation: '', aid: '' })
  })
})
