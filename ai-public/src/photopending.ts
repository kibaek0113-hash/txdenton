// 📷 사진 대기의 기억 (1.2.4): the Android Camera app is enough to have the Even
// app's WebView killed, and the timer that watched the relay room dies with it.
// The photo then sits in the room (`hasPhoto`) while the app comes back looking
// idle — the wearer pointed the camera, and nothing ever answers.
//
// Two things therefore have to outlive the process: the question the room was
// armed for, and a way for the restarted app to look at the room once and take
// the photo that arrived while nobody was watching.
//
// The question is written with the time it was asked and is only worth using
// for ten minutes. A photo taken for "이게 뭐야" an hour ago is not that question
// any more, and answering it silently would be worse than asking again.

export const PHOTO_QUESTION_KEY = 'even_ai_voice_photo_question_v1'
/** A written question older than this is dropped instead of answered. */
export const PHOTO_QUESTION_TTL_MS = 10 * 60 * 1000
/** Focus and visible arrive in bursts; one look at the room per this is enough. */
export const PENDING_PHOTO_MIN_GAP_MS = 2000
/** A clock that stepped back a few seconds must not throw the question away. */
const CLOCK_BACK_MS = 60 * 1000

export interface PendingPhotoQuestion {
  /** What the waiting photo should be explained for. */
  question: string
  /** When the room was opened for it (ms since epoch). */
  askedAt: number
}

/** What storage holds for a waiting question; '' means there is none. */
export function serializePendingPhotoQuestion(question: string, askedAt: number): string {
  const q = String(question ?? '').trim()
  if (!q) return ''
  const at = Number.isFinite(askedAt) && askedAt > 0 ? Math.round(askedAt) : 0
  if (!at) return ''
  return JSON.stringify({ question: q, askedAt: at })
}

/** Whether a question asked at `askedAt` is still worth a photo. */
export function isPendingPhotoQuestionFresh(
  askedAt: number,
  now: number,
  ttlMs = PHOTO_QUESTION_TTL_MS,
): boolean {
  if (!Number.isFinite(askedAt) || !Number.isFinite(now) || askedAt <= 0) return false
  const age = now - askedAt
  if (age < -CLOCK_BACK_MS) return false
  return age < ttlMs
}

/**
 * Reads a written question back, or `null` when there is none: an older build's
 * value, a half-written one, or one that has waited past its ten minutes.
 */
export function parsePendingPhotoQuestion(
  raw: string | null | undefined,
  now: number,
  ttlMs = PHOTO_QUESTION_TTL_MS,
): PendingPhotoQuestion | null {
  if (!raw) return null
  let value: unknown
  try {
    value = JSON.parse(String(raw))
  } catch {
    return null
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const obj = value as { question?: unknown; askedAt?: unknown }
  const question = typeof obj.question === 'string' ? obj.question.trim() : ''
  if (!question) return null
  const askedAt = Number(obj.askedAt)
  if (!isPendingPhotoQuestionFresh(askedAt, now, ttlMs)) return null
  return { question, askedAt }
}

/** Everything one look at the room has to know before it may start. */
export interface PendingPhotoCheckState {
  /** The relay address and a usable photo token are both there. */
  configured: boolean
  /** An answer or a recording is already using the app. */
  busy: boolean
  /** The screen's phase; only a still screen may look at the room. */
  phase: string
  /** An earlier look is still talking to the relay. */
  inFlight: boolean
  /** `photoTimer` is watching the room already (`pollPhotoOnce` owns it). */
  watching: boolean
  /** When the last look started (ms since epoch), 0 when there has been none. */
  lastStartedAt: number
  now: number
}

/**
 * Whether the app may look at the relay room now. The room is watched by
 * `pollPhotoOnce` while a wait is open, so a second look only exists to cover
 * the times nothing is watching — startup and coming back to the screen — and
 * it yields to anything that is already busy.
 */
export function canCheckPendingPhoto(
  state: PendingPhotoCheckState,
  opts: { force?: boolean; minGapMs?: number } = {},
): boolean {
  return pendingPhotoCheckWaitMs(state, opts) === 0
}

/** `pendingPhotoCheckWaitMs` says “not now, and not later either”. */
export const PENDING_PHOTO_BLOCKED = -1

/**
 * 0 when a look may start now, `PENDING_PHOTO_BLOCKED` when it must not, and
 * otherwise how many milliseconds are left of the throttle.
 *
 * The remaining time matters because a return to the screen can arrive moments
 * after the startup look: dropping that request outright would leave the photo
 * in the room until some other event happened to come along.
 */
export function pendingPhotoCheckWaitMs(
  state: PendingPhotoCheckState,
  opts: { force?: boolean; minGapMs?: number } = {},
): number {
  if (!state.configured) return PENDING_PHOTO_BLOCKED
  if (state.busy) return PENDING_PHOTO_BLOCKED
  if (state.phase !== 'idle') return PENDING_PHOTO_BLOCKED
  if (state.inFlight) return PENDING_PHOTO_BLOCKED
  if (state.watching) return PENDING_PHOTO_BLOCKED
  if (opts.force) return 0
  if (!(state.lastStartedAt > 0)) return 0
  const gap = opts.minGapMs ?? PENDING_PHOTO_MIN_GAP_MS
  const left = gap - (state.now - state.lastStartedAt)
  return left > 0 ? left : 0
}
