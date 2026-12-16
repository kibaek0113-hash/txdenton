// ── 🔁 연속 대화 (1.4.4) ─────────────────────────────────────────────────────
// “안경다리 계속 눌러야하는게 귀찮네” — with 연속 대화 on, the app opens the
// microphone again by itself after each answer, so a conversation goes on without
// a tap for every turn.
//
// This file holds the decision only, kept out of main.ts so every state change
// can be tested without a microphone or a timer: may the mic open again, or has
// the wearer ended the loop (two taps, 정지, leaving the screen) or walked away
// (two silent turns in a row)?

/** The pause after the answer's voice stops before the microphone reopens. */
export const FOLLOWUP_SETTLE_MS = 1300

/** How often the settle wait looks at the voice and at what the wearer is doing. */
export const FOLLOWUP_POLL_MS = 150

/** Silent turns in a row that end the loop: nobody is talking, and the mic is battery. */
export const CONTINUOUS_SILENT_LIMIT = 2

/** Said when the loop ends because the microphone kept hearing nothing. */
export const CONTINUOUS_STOP_NOTE = '무음이 이어져 듣기를 멈췄어요. 톡으로 다시 시작하세요.'

/** Said when the wearer themselves ended the loop. */
export const CONTINUOUS_STOPPED_NOTE = '연속 대화를 멈췄어요. 톡으로 다시 시작하세요.'

/** The lens status line while a continuous listen is open. */
export const CONTINUOUS_LENS_STATUS = '연속 대화 중'

/** The lens status line's second part: how to end it. */
export const CONTINUOUS_LENS_HINT = '두 번 톡: 멈춤'

/** What the lens says under that while the mic waits for speech. */
export const CONTINUOUS_LENS_BODY = '말씀하세요…\n답이 끝나면 알아서 다시 들어요.'

/** The phone's hint while a continuous listen is open (ordinary route). */
export const CONTINUOUS_HINT =
  '계속 말해도 돼요. 답이 끝나면 알아서 다시 들어요 · 두 번 톡: 연속 대화 멈춤 · 톡: 말 끝내기'

/** The phone's hint while a continuous listen is open (Gemini 4 Live). */
export const CONTINUOUS_LIVE_HINT =
  '말하면 바로 답해요 · 답이 끝나면 또 들어요 · 두 번 톡: 연속 대화 멈춤'

/** The phone's hint under an answer that the loop will follow (1.4.4). */
export const CONTINUOUS_ANSWER_HINT =
  '연속 대화 중 — 답이 끝나면 알아서 다시 들어요 · 지금 멈추려면 두 번 톡'

export interface FollowUpChoice {
  /** Open the microphone again after the settle wait. */
  reopen: boolean
  /** What the phone says when the loop ends here ('' while it goes on). */
  note: string
}

const ENDED: FollowUpChoice = { reopen: false, note: '' }

/**
 * One continuous-conversation run. It starts when the wearer asks a question and
 * ends on their command, on too much silence, or by itself when they never asked
 * anything (a stray tap must not open the mic on its own).
 */
export class FollowUpState {
  private running = false
  private silentTurns = 0

  constructor(private readonly silentLimit = CONTINUOUS_SILENT_LIMIT) {}

  /** True while the loop may keep going. */
  get active(): boolean {
    return this.running
  }

  /** Silent turns in a row so far. */
  get silent(): number {
    return this.silentTurns
  }

  /** The wearer asked a question: the loop (re)starts with a clean silence count. */
  begin(): void {
    this.running = true
    this.silentTurns = 0
  }

  /** The wearer ended the loop themselves (two taps, 정지, leaving the screen). */
  stop(): void {
    this.running = false
    this.silentTurns = 0
  }

  /** An answer is done: the loop goes on, and the silence count starts over. */
  answered(): FollowUpChoice {
    if (!this.running) return ENDED
    this.silentTurns = 0
    return { reopen: true, note: '' }
  }

  /**
   * A listen heard nothing. The first one is worth another try (a cough, a
   * passer-by, the microphone still opening); the second in a row means the
   * wearer is no longer talking to the glasses, so the loop ends with a note
   * instead of looping forever on the battery.
   */
  heardNothing(): FollowUpChoice {
    if (!this.running) return ENDED
    this.silentTurns += 1
    if (this.silentTurns >= Math.max(1, this.silentLimit)) {
      this.running = false
      return { reopen: false, note: CONTINUOUS_STOP_NOTE }
    }
    return { reopen: true, note: '' }
  }
}
