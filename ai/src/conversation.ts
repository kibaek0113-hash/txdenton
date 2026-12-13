// The recent conversation the assistant remembers.
//
// A follow-up question ("그럼 2번은?", "그건 얼마야?") only works if the last few
// turns go back to the model with the new question, so this keeps them in
// memory for the session and hands the newest ones to the answer engine.
// 1.0.7 adds `serializeTurns` / `parseTurns` and `restore`, so the turns can be
// written to the phone's storage and read back after the app is switched away
// and its WebView reloaded (which used to empty this memory).
// Pure logic: no storage and no clock of its own, so it is unit tested.

export type Role = 'user' | 'assistant'

export interface Turn {
  role: Role
  text: string
  at: number
  /** Provider and model that wrote an answer, for the phone's small print. */
  meta?: string
}

/** How many turns the phone screen keeps (a long chat is still scrollable). */
export const MAX_KEPT = 40
/** How many turns travel back to the model: four exchanges. */
export const MAX_CONTEXT_TURNS = 8
/** A single turn longer than this is cut before it is sent back. */
export const MAX_CONTEXT_CHARS = 1500

export class Conversation {
  private turns: Turn[] = []

  /** Loads turns read back from storage; anything malformed is left out. */
  restore(turns: unknown): void {
    this.turns = sanitizeTurns(turns)
  }

  addUser(text: string, at = Date.now()): Turn | null {
    const clean = text.trim()
    if (!clean) return null
    const turn: Turn = { role: 'user', text: clean, at }
    this.turns.push(turn)
    this.trim()
    return turn
  }

  addAssistant(text: string, at = Date.now(), meta?: string): Turn | null {
    const clean = text.trim()
    if (!clean) return null
    const turn: Turn = { role: 'assistant', text: clean, at, meta }
    this.turns.push(turn)
    this.trim()
    return turn
  }

  /** Every kept turn, oldest first. */
  all(): readonly Turn[] {
    return this.turns
  }

  /** The newest turns, oldest first, ready to send as context. */
  recent(n = MAX_CONTEXT_TURNS): Turn[] {
    if (n <= 0) return []
    return this.turns.slice(-n)
  }

  lastAssistant(): Turn | undefined {
    for (let i = this.turns.length - 1; i >= 0; i--) {
      if (this.turns[i].role === 'assistant') return this.turns[i]
    }
    return undefined
  }

  lastUser(): Turn | undefined {
    for (let i = this.turns.length - 1; i >= 0; i--) {
      if (this.turns[i].role === 'user') return this.turns[i]
    }
    return undefined
  }

  clear(): void {
    this.turns = []
  }

  get size(): number {
    return this.turns.length
  }

  get isEmpty(): boolean {
    return this.turns.length === 0
  }

  private trim(): void {
    if (this.turns.length > MAX_KEPT) this.turns = this.turns.slice(-MAX_KEPT)
  }
}

// ── Saving and reading the conversation back ────────────────────────────────
// The Even app rebuilds its WebView when the wearer switches apps, so the
// conversation has to survive in storage, not only in RAM. Nothing read back is
// trusted: a stored value can be from an older build, half-written, or edited,
// and a bad turn must never break the log or the next question.

/**
 * True when `value` carries what a turn cannot do without: a role, some text and
 * a time. `meta` is normalised separately (`sanitizeTurns`), so a stray value
 * there does not throw away the text the wearer said.
 */
export function isTurn(value: unknown): value is Turn {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const t = value as Partial<Turn>
  if (t.role !== 'user' && t.role !== 'assistant') return false
  if (typeof t.text !== 'string' || !t.text.trim()) return false
  if (typeof t.at !== 'number' || !Number.isFinite(t.at)) return false
  return true
}

/** Only the valid turns, cleaned, newest `MAX_KEPT` last. */
export function sanitizeTurns(list: unknown): Turn[] {
  if (!Array.isArray(list)) return []
  const out: Turn[] = []
  for (const item of list) {
    if (!isTurn(item)) continue
    const meta = typeof item.meta === 'string' ? item.meta.trim() : ''
    out.push({
      role: item.role,
      text: item.text.trim(),
      at: item.at,
      ...(meta ? { meta } : {}),
    })
  }
  return out.slice(-MAX_KEPT)
}

/** The conversation as a JSON string for storage. */
export function serializeTurns(turns: readonly Turn[]): string {
  return JSON.stringify(sanitizeTurns(turns))
}

/** Reads saved history back; unreadable storage means "no history", not a crash. */
export function parseTurns(raw: string | null | undefined): Turn[] {
  if (!raw) return []
  try {
    return sanitizeTurns(JSON.parse(raw))
  } catch {
    return []
  }
}

export function clampTurn(text: string): string {
  const chars = [...text.trim()]
  return chars.length <= MAX_CONTEXT_CHARS ? chars.join('') : `${chars.slice(0, MAX_CONTEXT_CHARS).join('')}…`
}

/**
 * Turns the recent turns into chat messages. The first one is dropped when it
 * is an answer with no question before it (the start of a cleared context).
 */
export function contextMessages(
  turns: readonly Turn[],
  limit = MAX_CONTEXT_TURNS,
): { role: Role; content: string }[] {
  const recent = turns.slice(-Math.max(0, limit))
  while (recent.length && recent[0].role !== 'user') recent.shift()
  return recent.map((t) => ({ role: t.role, content: clampTurn(t.text) }))
}
