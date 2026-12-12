// The list of things the wearer has already looked at, kept in memory for this
// session. Photos stay as small thumbnails so a walk around a museum can hold a
// dozen entries without filling the phone's storage.

import { modeInfo, type GuideMode } from './modes'
import type { GuideProvider } from './vision'

export interface GuideEntry {
  id: string
  /** When the explanation arrived (ms since epoch). */
  at: number
  mode: GuideMode
  title: string
  summary: string[]
  detail: string
  narration: string
  /** JPEG data URL of the shot, already downscaled. */
  photo: string
  provider: GuideProvider
}

/** Old entries fall off the end; the lens still shows the newest. */
export const MAX_ENTRIES = 12

let counter = 0

export function newEntryId(now = Date.now()): string {
  counter += 1
  return `${now.toString(36)}-${counter}`
}

export class GuideHistory {
  private entries: GuideEntry[] = []

  /** Newest first. A new entry with the same id replaces the old one. */
  add(entry: GuideEntry): GuideEntry {
    this.entries = [entry, ...this.entries.filter((e) => e.id !== entry.id)].slice(0, MAX_ENTRIES)
    return entry
  }

  list(): GuideEntry[] {
    return [...this.entries]
  }

  latest(): GuideEntry | undefined {
    return this.entries[0]
  }

  get(id: string): GuideEntry | undefined {
    return this.entries.find((e) => e.id === id)
  }

  clear(): void {
    this.entries = []
  }

  get size(): number {
    return this.entries.length
  }
}

/** The name shown in the history list and on the notification strip. */
export function entryTitle(entry: Pick<GuideEntry, 'title' | 'summary'>): string {
  return entry.title.trim() || entry.summary[0]?.trim() || '해설'
}

/** "미술관 · 24분 전" style label, in the wearer's own clock. */
export function entryTime(at: number, now = Date.now()): string {
  const diff = Math.max(0, now - at)
  const min = Math.floor(diff / 60000)
  if (min < 1) return '방금'
  if (min < 60) return `${min}분 전`
  const d = new Date(at)
  return d.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })
}

export function entryModeLabel(entry: Pick<GuideEntry, 'mode'>): string {
  return modeInfo(entry.mode).tag
}
