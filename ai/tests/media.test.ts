// 1.4.1: the player and the camera are controlled by the wearer's own voice.
//
// "음악 틀어줘" said on a street corner must not become a question for a model:
// it is one of four signals posted to the same MacroDroid trigger that reads the
// answers, and the camera's "open" signal is posted when the 📷 room is armed.
// This file pins the words that are read as a command — and, just as important,
// the words that are not: a question about a song stays a question.

import { describe, expect, it } from 'vitest'
import {
  CAMERA_BODY,
  MEDIA_BODIES,
  MEDIA_LABELS,
  MEDIA_LENS_BODY,
  MEDIA_NEEDS_WEBHOOK,
  isMediaCommand,
  mediaCommand,
} from '../src/media'
import { STT_PROMPT } from '../src/stt'

describe('mediaCommand', () => {
  it('hears play', () => {
    for (const q of [
      '음악 틀어줘',
      '음악 좀 틀어줘',
      '노래 틀어줘',
      '노래 재생',
      '음악 재생해줘',
      '음악 켜줘',
      '노래 돌려줘',
      '재생',
      '플레이',
      'play music',
    ]) {
      expect(mediaCommand(q), q).toBe('play')
    }
  })

  it('hears pause', () => {
    for (const q of ['음악 멈춰', '음악 멈춰줘', '노래 멈춰', '음악 일시정지', '일시정지', '음악 꺼줘', 'pause']) {
      expect(mediaCommand(q), q).toBe('pause')
    }
  })

  it('hears next and previous before play', () => {
    expect(mediaCommand('다음 곡')).toBe('next')
    expect(mediaCommand('다음 노래 틀어줘')).toBe('next')
    expect(mediaCommand('노래 넘겨줘')).toBe('next')
    expect(mediaCommand('이전 곡')).toBe('prev')
    expect(mediaCommand('앞 곡으로')).toBe('prev')
    expect(mediaCommand('노래 뒤로')).toBe('prev')
  })

  it('leaves an ordinary question alone', () => {
    for (const q of [
      '지금 나오는 노래 뭐야',
      '무슨 음악이야',
      '이 노래 제목 알려줘',
      '노래 가사가 뭐라고 해',
      '다낭 날씨 어때',
      '삼성전자 주가 어때',
      '소리 좀 줄여',
      '고마워',
      '',
    ]) {
      expect(mediaCommand(q), q).toBeNull()
    }
  })

  it('does not take a bare tab word from the 🎵 소리 tab', () => {
    // "음악" on its own still opens the sound tab (a mode command), and the tab's
    // own question ("지금 나오는 노래 뭐야") still runs the six-second listen.
    expect(mediaCommand('음악')).toBeNull()
    expect(mediaCommand('노래')).toBeNull()
    expect(mediaCommand('소리')).toBeNull()
    expect(mediaCommand('소리 틀어줘')).toBeNull()
    expect(isMediaCommand('음악 좋아해')).toBe(false)
    expect(isMediaCommand('음악 틀어줘')).toBe(true)
  })
})

describe('the signals MacroDroid compares against', () => {
  it('has one body per action, spelled the way the settings say', () => {
    expect(MEDIA_BODIES).toEqual({
      play: '__MEDIA_PLAY__',
      pause: '__MEDIA_PAUSE__',
      next: '__MEDIA_NEXT__',
      prev: '__MEDIA_PREV__',
    })
    expect(CAMERA_BODY).toBe('__CAMERA__')
    // The stop signal is not a media body; it stays its own thing in webhook.ts.
    expect(Object.values(MEDIA_BODIES)).not.toContain('__STOP__')
  })

  it('says on the phone and on the lens which signal went out', () => {
    expect(MEDIA_LABELS).toEqual({
      play: '🎵 음악 재생',
      pause: '⏸ 음악 일시정지',
      next: '⏭ 다음 곡',
      prev: '⏮ 이전 곡',
    })
    for (const body of Object.values(MEDIA_LENS_BODY)) expect(body.length).toBeLessThan(120)
    expect(MEDIA_NEEDS_WEBHOOK).toContain('MacroDroid')
    expect(MEDIA_NEEDS_WEBHOOK).toContain('웹훅')
  })

  it('tells Whisper the player words, without losing the tab words', () => {
    for (const word of ['음악', '노래', '재생', '멈춰']) expect(STT_PROMPT).toContain(word)
    // 1.4.3: everyday Korean instead of the trip's names — the tab words stay.
    for (const word of ['날씨', '뉴스', '버스', '주식', '환율', '통역', '번역', '사진', '소리', '비서']) {
      expect(STT_PROMPT).toContain(word)
    }
    // Short stays the point: a long hint is what Whisper echoes on a quiet clip.
    expect([...STT_PROMPT].length).toBeLessThanOrEqual(70)
  })
})
