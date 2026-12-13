// How long an answer stays on the green lens after it arrives.
//
// The lens is glanced at while walking; an answer left there for minutes is
// just glare in the eye. This timer only empties the lens — `lastAnswer`, the
// phone's answer card and the conversation are never touched — and a double tap
// on the temple puts the same answer back on the lens.

/** The choices the wearer sees, in seconds (0 = never clear on its own). */
export const AUTO_CLEAR_CHOICES = [0, 15, 30, 60] as const
export const DEFAULT_AUTO_CLEAR_SEC = 30

/** Only the offered values survive; anything else picks the nearest one. */
export function clampAutoClearSec(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(n) || n <= 0) return 0
  let best: number = AUTO_CLEAR_CHOICES[1]
  for (const choice of AUTO_CLEAR_CHOICES) {
    if (choice === 0) continue
    if (Math.abs(choice - n) < Math.abs(best - n)) best = choice
  }
  return best
}

/** The label in the picker and in a note: 끄기 · 15초 · 30초 · 1분 */
export function autoClearLabel(sec: number): string {
  const s = clampAutoClearSec(sec)
  if (s === 0) return '끄기'
  if (s < 60) return `${s}초`
  return `${s / 60}분`
}

/**
 * One countdown. `start` both arms and restarts it (a new answer, another page,
 * a swipe), `cancel` stops it. When it fires it calls back once and goes quiet.
 */
export class AutoClearTimer {
  private handle: ReturnType<typeof setTimeout> | null = null
  private lastSeconds = 0
  private readonly onFire: () => void

  constructor(onFire: () => void) {
    this.onFire = onFire
  }

  get active(): boolean {
    return this.handle !== null
  }

  /** The value it is counting down, 0 when off. */
  get seconds(): number {
    return this.lastSeconds
  }

  start(sec: number): void {
    this.cancel()
    const seconds = clampAutoClearSec(sec)
    this.lastSeconds = seconds
    if (seconds <= 0) return
    this.handle = setTimeout(() => {
      this.handle = null
      this.onFire()
    }, seconds * 1000)
  }

  /** Arms again with the same value (a page turn, a swipe, 다시 보기). */
  restart(): void {
    if (this.lastSeconds > 0) this.start(this.lastSeconds)
  }

  cancel(): void {
    if (this.handle !== null) {
      clearTimeout(this.handle)
      this.handle = null
    }
  }
}
