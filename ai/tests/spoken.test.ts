// 1.4.1: the ear gets a different text from the eye.
//
// The lens and the answer card keep their markdown, links and emoji; the
// earphones get one clean run of words, and a long answer is cut at a sentence
// before it becomes a minute of walking with the phone talking.

import { describe, expect, it } from 'vitest'
import { SPEECH_MAX_CHARS, SPEECH_MIN_CUT, speechText } from '../src/spoken'

describe('speechText', () => {
  it('leaves a plain answer exactly as it is', () => {
    const line = '다낭은 지금 27도예요. 저녁에는 22도까지 내려가요.'
    expect(speechText(line)).toBe(line)
    // The sentence-ending period is what the voice pauses on: it stays.
    expect(speechText('얇은 긴팔을 챙기세요.')).toBe('얇은 긴팔을 챙기세요.')
  })

  it('drops the markdown a model likes to write in', () => {
    const answer = [
      '## 다낭 날씨',
      '',
      '**오늘**은 맑아요.',
      '- 낮: 27도',
      '- 밤: 22도',
      '',
      '> 우산은 필요 없어요.',
      '',
      '```',
      '습도 70%',
      '```',
    ].join('\n')
    const spoken = speechText(answer)
    expect(spoken).not.toContain('##')
    expect(spoken).not.toContain('**')
    expect(spoken).not.toContain('- ')
    expect(spoken).not.toContain('>')
    expect(spoken).not.toContain('`')
    expect(spoken).not.toContain('습도')
    expect(spoken).toContain('다낭 날씨')
    expect(spoken).toContain('오늘은 맑아요.')
    expect(spoken).toContain('낮: 27도 밤: 22도')
  })

  it('keeps the words of a link and drops the address', () => {
    const spoken = speechText('자세히는 [구글 지도](https://maps.google.com/?q=danang)에서 보세요.')
    expect(spoken).toBe('자세히는 구글 지도에서 보세요.')
    expect(speechText('여기 https://example.com/a/b?c=1 참고해요.')).toBe('여기 참고해요.')
    expect(speechText('www.example.com 봐요')).toBe('봐요')
  })

  it('takes the emoji out and turns a stock arrow into a word', () => {
    expect(speechText('🎵 음악 재생 ⏸')).toBe('음악 재생')
    expect(speechText('삼성전자 ▲ 2.1%')).toBe('삼성전자 상승 2.1%')
    expect(speechText('HLB ▼ 1.2%')).toBe('HLB 하락 1.2%')
    expect(speechText('삼성전자·HLB·엔비디아')).toBe('삼성전자, HLB, 엔비디아')
  })

  it('collapses the gaps and stray punctuation a table leaves behind', () => {
    expect(speechText('| 종목 | 값 |\n| --- | --- |\n| 삼성 | 7만 |')).toBe('종목 값 삼성 7만')
    expect(speechText('  여러   칸 \n\n 사이  ')).toBe('여러 칸 사이')
    expect(speechText('정말... 좋아요!!')).toBe('정말. 좋아요!')
  })

  it('returns nothing when the answer is only symbols', () => {
    expect(speechText('')).toBe('')
    expect(speechText('   ')).toBe('')
    expect(speechText('🎵🎵')).toBe('')
    expect(speechText(undefined as unknown as string)).toBe('')
  })

  it('cuts a long answer at a sentence, not in the middle of a word', () => {
    const sentence = '다낭 미케비치는 아침에 걷기 좋아요. '
    const long = sentence.repeat(12)
    const spoken = speechText(long)
    expect(spoken.length).toBeLessThanOrEqual(SPEECH_MAX_CHARS)
    expect(long.startsWith(spoken)).toBe(true)
    // The cut lands after a finished sentence (a period, not a syllable).
    expect(spoken.endsWith('.')).toBe(true)
    expect(spoken.length).toBeGreaterThanOrEqual(SPEECH_MIN_CUT)
  })

  it('cuts at a word when no sentence ends inside the limit', () => {
    const long = '아주 긴 한 문장이 계속 이어지면서 끝이 보이지 않는 답변입니다 '.repeat(8)
    const spoken = speechText(long)
    expect(spoken.length).toBeLessThanOrEqual(SPEECH_MAX_CHARS)
    expect(long.startsWith(spoken)).toBe(true)
    expect(spoken.endsWith(' ')).toBe(false)
    expect(spoken.endsWith('답변입니다')).toBe(true)
  })

  it('takes a limit as an argument but never makes a stump of the first line', () => {
    const answer = '첫 문장은 이렇고요. 두 번째 문장은 조금 더 길어요. 세 번째 문장도 있어요.'
    const short = speechText(answer, 30)
    expect(short.startsWith('첫 문장은 이렇고요.')).toBe(true)
    // A 30-character budget cannot hold a sentence: the first whole word is kept.
    expect(short.length).toBeLessThanOrEqual(30)
    expect(short.length).toBeGreaterThan(0)
  })
})
