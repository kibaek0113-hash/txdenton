import { describe, expect, it } from 'vitest'
import {
  GuideHistory,
  MAX_ENTRIES,
  entryModeLabel,
  entryTime,
  entryTitle,
  newEntryId,
  type GuideEntry,
} from '../src/history'

function entry(patch: Partial<GuideEntry> = {}): GuideEntry {
  return {
    id: patch.id ?? newEntryId(),
    at: patch.at ?? 1_700_000_000_000,
    mode: patch.mode ?? 'auto',
    title: patch.title ?? '모나리자',
    summary: patch.summary ?? ['1503년작', '루브르 소장'],
    detail: patch.detail ?? '자세한 해설',
    narration: patch.narration ?? '이 작품은 …',
    photo: patch.photo ?? 'data:image/jpeg;base64,AAAA',
    provider: patch.provider ?? 'groq',
  }
}

describe('GuideHistory', () => {
  it('keeps the newest explanation first', () => {
    const h = new GuideHistory()
    h.add(entry({ title: '첫째' }))
    h.add(entry({ title: '둘째' }))
    expect(h.list().map((e) => e.title)).toEqual(['둘째', '첫째'])
    expect(h.latest()?.title).toBe('둘째')
  })

  it('starts empty and clears again', () => {
    const h = new GuideHistory()
    expect(h.list()).toEqual([])
    expect(h.latest()).toBeUndefined()
    h.add(entry())
    h.clear()
    expect(h.size).toBe(0)
  })

  it('falls off the end after the limit, so a museum day stays light', () => {
    const h = new GuideHistory()
    for (let i = 0; i < MAX_ENTRIES + 5; i++) h.add(entry({ title: `작품 ${i}` }))
    expect(h.size).toBe(MAX_ENTRIES)
    expect(h.list()[0].title).toBe(`작품 ${MAX_ENTRIES + 4}`)
    expect(h.list().some((e) => e.title === '작품 0')).toBe(false)
  })

  it('replaces an entry with the same id instead of duplicating it', () => {
    const h = new GuideHistory()
    const e = entry({ id: 'same', title: '처음' })
    h.add(e)
    h.add({ ...e, title: '고침' })
    expect(h.size).toBe(1)
    expect(h.latest()?.title).toBe('고침')
  })

  it('finds an entry by id', () => {
    const h = new GuideHistory()
    const e = entry({ id: 'find-me' })
    h.add(e)
    expect(h.get('find-me')).toBe(e)
    expect(h.get('nope')).toBeUndefined()
  })

  it('hands out a copy, so a caller cannot reorder the list', () => {
    const h = new GuideHistory()
    h.add(entry({ title: '하나' }))
    const list = h.list()
    list.pop()
    expect(h.size).toBe(1)
  })

  it('gives every entry its own id', () => {
    const ids = new Set(Array.from({ length: 50 }, () => newEntryId()))
    expect(ids.size).toBe(50)
  })
})

describe('labels', () => {
  it('uses the title, then the first line, then a fallback', () => {
    expect(entryTitle({ title: '에펠탑', summary: ['철탑'] })).toBe('에펠탑')
    expect(entryTitle({ title: '   ', summary: ['철탑'] })).toBe('철탑')
    expect(entryTitle({ title: '', summary: [] })).toBe('해설')
  })

  it('says 방금 for a fresh explanation and 분 전 for the last hour', () => {
    const now = 1_700_000_000_000
    expect(entryTime(now - 5_000, now)).toBe('방금')
    expect(entryTime(now - 24 * 60_000, now)).toBe('24분 전')
    expect(entryTime(now - 90 * 60_000, now)).toMatch(/\d{1,2}:\d{2}/)
  })

  it('never shows a negative age for a clock that moved back', () => {
    const now = 1_700_000_000_000
    expect(entryTime(now + 60_000, now)).toBe('방금')
  })

  it('labels the mode with its short lens tag', () => {
    expect(entryModeLabel({ mode: 'art' })).toBe('도슨트')
    expect(entryModeLabel({ mode: 'doc' })).toBe('풀이')
  })
})
