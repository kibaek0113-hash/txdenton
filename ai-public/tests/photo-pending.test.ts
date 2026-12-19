// 📷 사진 대기의 기억 (1.2.4): what is written down when the room is armed, what
// is read back after Android has killed the WebView, and when a look at the
// relay room is allowed at all.

import { describe, expect, it } from 'vitest'
import {
  PHOTO_QUESTION_KEY,
  PHOTO_QUESTION_TTL_MS,
  PENDING_PHOTO_BLOCKED,
  PENDING_PHOTO_MIN_GAP_MS,
  canCheckPendingPhoto,
  isPendingPhotoQuestionFresh,
  parsePendingPhotoQuestion,
  pendingPhotoCheckWaitMs,
  serializePendingPhotoQuestion,
  type PendingPhotoCheckState,
} from '../src/photopending'

const T0 = Date.UTC(2026, 11, 15, 2, 0, 0)
const MIN = 60 * 1000

function state(over: Partial<PendingPhotoCheckState> = {}): PendingPhotoCheckState {
  return {
    configured: true,
    busy: false,
    phase: 'idle',
    inFlight: false,
    watching: false,
    lastStartedAt: 0,
    now: T0,
    ...over,
  }
}

describe('the question a waiting photo was armed for', () => {
  it('is written with the time it was asked, and read back unchanged', () => {
    const raw = serializePendingPhotoQuestion('  이게 뭐야  ', T0)
    expect(JSON.parse(raw)).toEqual({ question: '이게 뭐야', askedAt: T0 })
    expect(parsePendingPhotoQuestion(raw, T0 + MIN)).toEqual({ question: '이게 뭐야', askedAt: T0 })
  })

  it('is never written for an empty question or a missing time', () => {
    expect(serializePendingPhotoQuestion('', T0)).toBe('')
    expect(serializePendingPhotoQuestion('   ', T0)).toBe('')
    expect(serializePendingPhotoQuestion('이게 뭐야', 0)).toBe('')
    expect(serializePendingPhotoQuestion('이게 뭐야', Number.NaN)).toBe('')
  })

  it('is dropped after ten minutes, so an old question is not answered', () => {
    expect(PHOTO_QUESTION_TTL_MS).toBe(10 * MIN)
    expect(isPendingPhotoQuestionFresh(T0, T0 + 9 * MIN)).toBe(true)
    expect(isPendingPhotoQuestionFresh(T0, T0 + 10 * MIN)).toBe(false)
    const raw = serializePendingPhotoQuestion('이게 뭐야', T0)
    expect(parsePendingPhotoQuestion(raw, T0 + 10 * MIN)).toBeNull()
  })

  it('survives a clock that stepped back a few seconds, but not a big jump', () => {
    const raw = serializePendingPhotoQuestion('이게 뭐야', T0)
    expect(parsePendingPhotoQuestion(raw, T0 - 5 * 1000)).toEqual({ question: '이게 뭐야', askedAt: T0 })
    expect(parsePendingPhotoQuestion(raw, T0 - 30 * MIN)).toBeNull()
    expect(isPendingPhotoQuestionFresh(T0, T0 - 30 * MIN)).toBe(false)
  })

  it('refuses anything that is not a question this build wrote', () => {
    expect(parsePendingPhotoQuestion('', T0)).toBeNull()
    expect(parsePendingPhotoQuestion('이게 뭐야', T0)).toBeNull()
    expect(parsePendingPhotoQuestion('{', T0)).toBeNull()
    expect(parsePendingPhotoQuestion('[]', T0)).toBeNull()
    expect(parsePendingPhotoQuestion('null', T0)).toBeNull()
    expect(parsePendingPhotoQuestion(JSON.stringify({ question: '', askedAt: T0 }), T0)).toBeNull()
    expect(parsePendingPhotoQuestion(JSON.stringify({ question: '이게 뭐야' }), T0)).toBeNull()
    expect(parsePendingPhotoQuestion(JSON.stringify({ question: '이게 뭐야', askedAt: 'yesterday' }), T0)).toBeNull()
  })

  it('names one storage key of its own, apart from the conversation', () => {
    expect(PHOTO_QUESTION_KEY).toBe('even_ai_voice_photo_question_v1')
  })
})

describe('when the app may look at the relay room on its own', () => {
  it('looks on startup, when nothing has looked yet', () => {
    expect(canCheckPendingPhoto(state())).toBe(true)
  })

  it('does nothing without a relay address and photo token', () => {
    expect(canCheckPendingPhoto(state({ configured: false }))).toBe(false)
  })

  it('stays out of the way while an answer, a recording or a look is running', () => {
    expect(canCheckPendingPhoto(state({ busy: true }))).toBe(false)
    expect(canCheckPendingPhoto(state({ phase: 'thinking' }))).toBe(false)
    expect(canCheckPendingPhoto(state({ phase: 'listening' }))).toBe(false)
    expect(canCheckPendingPhoto(state({ phase: 'answer' }))).toBe(false)
    expect(canCheckPendingPhoto(state({ inFlight: true }))).toBe(false)
  })

  it('leaves the room to the timer that is already watching it', () => {
    // pollPhotoOnce() owns the room while photoTimer is alive, so a second look
    // would race it for the same photo.
    expect(canCheckPendingPhoto(state({ watching: true }))).toBe(false)
  })

  it('turns a burst of focus or visibility events into one look', () => {
    const looked = state({ lastStartedAt: T0 })
    expect(canCheckPendingPhoto(looked)).toBe(false)
    expect(canCheckPendingPhoto({ ...looked, now: T0 + PENDING_PHOTO_MIN_GAP_MS - 1 })).toBe(false)
    expect(canCheckPendingPhoto({ ...looked, now: T0 + PENDING_PHOTO_MIN_GAP_MS })).toBe(true)
  })

  it('can be forced, which is what asking for a photo does', () => {
    // "이거 뭐야" is a person waiting: one request now, whatever the throttle says.
    const looked = state({ lastStartedAt: T0 })
    expect(canCheckPendingPhoto(looked, { force: true })).toBe(true)
    // …but a force does not override a busy app or a room already being watched.
    expect(canCheckPendingPhoto({ ...looked, busy: true }, { force: true })).toBe(false)
    expect(canCheckPendingPhoto({ ...looked, watching: true }, { force: true })).toBe(false)
  })

  it('says how long a throttled look has to wait, so it is not simply lost', () => {
    // A return to the screen can come 300 ms after the startup look: that look
    // happens at the end of the throttle instead of never.
    const looked = state({ lastStartedAt: T0, now: T0 + 300 })
    expect(pendingPhotoCheckWaitMs(looked)).toBe(PENDING_PHOTO_MIN_GAP_MS - 300)
    expect(pendingPhotoCheckWaitMs({ ...looked, now: T0 + PENDING_PHOTO_MIN_GAP_MS })).toBe(0)
    // A blocked look is not one to wait for — no timer is worth setting.
    expect(pendingPhotoCheckWaitMs({ ...looked, watching: true })).toBe(PENDING_PHOTO_BLOCKED)
    expect(pendingPhotoCheckWaitMs({ ...looked, busy: true })).toBe(PENDING_PHOTO_BLOCKED)
    expect(pendingPhotoCheckWaitMs({ ...looked, phase: 'thinking' })).toBe(PENDING_PHOTO_BLOCKED)
    expect(pendingPhotoCheckWaitMs({ ...looked, configured: false })).toBe(PENDING_PHOTO_BLOCKED)
    expect(pendingPhotoCheckWaitMs({ ...looked, inFlight: true })).toBe(PENDING_PHOTO_BLOCKED)
  })
})
