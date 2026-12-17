// 1.2.0: the question is read before any service is called. This is the table
// that decides whether the camera, the ear, the relay's news or a model answers,
// and whether the answer is looked up rather than remembered.

import { describe, expect, it } from 'vitest'
import { classifyIntent, looksLikePhoto, looksLikeSound, wantsLookup, wantsSearch } from '../src/ask'
import { catFromText, looksLikeNews } from '../src/news'

describe('a question only the camera can answer', () => {
  it('catches the ways a wearer asks about what is in front of them', () => {
    for (const q of [
      '이거 뭐야',
      '이게 뭐지?',
      '저거 뭐야',
      '이 메뉴판 봐줘',
      '간판 읽어 줘',
      '번역해줘',
      '이 영수증 봐 줘',
      '사진 찍을게',
      '몇 층이야?',
      '이 사람 누구야',
    ]) {
      expect(looksLikePhoto(q), q).toBe(true)
    }
  })

  it('leaves an ordinary question alone', () => {
    for (const q of ['다낭 날씨 어때', '지금 환율 얼마야?', '근처 쌀국수 맛집', '이거 어떻게 해', '고마워']) {
      expect(looksLikePhoto(q), q).toBe(false)
    }
  })
})

describe('a question about something heard', () => {
  it('catches the song and the foreign voice', () => {
    for (const q of [
      '지금 나오는 노래 뭐야',
      '무슨 음악이야?',
      '이 노래 가수 누구야',
      '무슨 말이야?',
      '무슨 언어야',
      '저 소리 뭐야',
      '가사가 뭐라고 해',
    ]) {
      expect(looksLikeSound(q), q).toBe(true)
    }
  })

  it('does not turn every mention of 소리 into a recording', () => {
    for (const q of ['소리 좀 줄여', '다낭 날씨 어때', '이거 뭐야']) {
      expect(looksLikeSound(q), q).toBe(false)
    }
  })
})

describe('the news', () => {
  it('knows a news question from another question', () => {
    expect(looksLikeNews('경제 뉴스 읽어 줘')).toBe(true)
    expect(looksLikeNews('오늘 속보 있어?')).toBe(true)
    expect(looksLikeNews('헤드라인 보여 줘')).toBe(true)
    expect(looksLikeNews('다낭 날씨 어때')).toBe(false)
  })

  it('reads the category out of the sentence', () => {
    expect(catFromText('경제 뉴스 읽어 줘')).toBe('economy')
    expect(catFromText('증시 뉴스')).toBe('economy')
    expect(catFromText('IT 뉴스 보여 줘')).toBe('tech')
    expect(catFromText('AI 관련 뉴스')).toBe('tech')
    expect(catFromText('사회 뉴스')).toBe('society')
    expect(catFromText('뉴스 틀어 줘')).toBe('top')
    expect(catFromText('')).toBe('top')
  })
})

describe('intent and the search route', () => {
  it('names the kind of question in the order the routes care about', () => {
    expect(classifyIntent('다낭 날씨 어때')).toBe('weather')
    expect(classifyIntent('오늘 비 와?')).toBe('weather')
    expect(classifyIntent('지금 환율 얼마야')).toBe('fx')
    expect(classifyIntent('삼성전자 주가 어때')).toBe('stock')
    expect(classifyIntent('경제 뉴스 읽어 줘')).toBe('news')
    expect(classifyIntent('근처 쌀국수 맛집')).toBe('place')
    expect(classifyIntent('내일 개장 시간')).toBe('realtime')
    expect(classifyIntent('모나리자 누가 그렸어')).toBe('lookup')
    expect(classifyIntent('재밌는 얘기 하나 해 줘')).toBe('chat')
  })

  it('looks up anything that is not plain chat', () => {
    expect(wantsSearch('오늘 환율')).toBe(true)
    expect(wantsSearch('이 약 성분 좀 알려 줘')).toBe(true)
    expect(wantsSearch('고마워')).toBe(false)
    expect(wantsLookup('모나리자 누가 그렸어')).toBe(true)
    expect(wantsLookup('안녕')).toBe(false)
  })

  it('searches a school or schedule question instead of guessing (1.5.1)', () => {
    // A date the model cannot know from memory: the answer is today's calendar.
    expect(classifyIntent('방학')).toBe('realtime')
    for (const q of ['언제 방학해', '방학', '개학 언제야', '수강신청 일정', '학사일정 알려 줘', '일정']) {
      expect(wantsSearch(q), q).toBe(true)
    }
    // An ordinary question still stays on plain chat.
    expect(classifyIntent('고마워')).toBe('chat')
  })
})
