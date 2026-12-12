import { describe, expect, it } from 'vitest'
import {
  ANSWER_CONTRACT,
  GUIDE_PERSONA,
  MODES,
  isGuideMode,
  modeInfo,
  promptFor,
} from '../src/modes'

const ALL = MODES.map((m) => m.id)

describe('modes', () => {
  it('offers the four modes the wearer asked for', () => {
    expect(ALL).toEqual(['auto', 'art', 'product', 'doc'])
    expect(new Set(ALL).size).toBe(4)
  })

  it('gives every mode a phone label, a hint and a lens tag', () => {
    for (const m of MODES) {
      expect(m.label.length).toBeGreaterThan(0)
      expect(m.hint.length).toBeGreaterThan(0)
      // The tag sits in the one-line status bar; anything long would be cut.
      expect([...m.tag].length).toBeLessThanOrEqual(6)
    }
  })

  it('accepts only known mode ids', () => {
    expect(isGuideMode('auto')).toBe(true)
    expect(isGuideMode('art')).toBe(true)
    expect(isGuideMode('product')).toBe(true)
    expect(isGuideMode('doc')).toBe(true)
    expect(isGuideMode('AUTO')).toBe(false)
    expect(isGuideMode(undefined)).toBe(false)
    expect(isGuideMode(3)).toBe(false)
  })

  it('falls back to 만능 해설 for an unknown mode', () => {
    expect(modeInfo('nope' as never).id).toBe('auto')
    expect(modeInfo('doc').id).toBe('doc')
  })
})

describe('prompts', () => {
  it('states who is answering and what the answer must look like', () => {
    for (const m of MODES) {
      const p = promptFor(m.id)
      expect(p).toContain(GUIDE_PERSONA)
      expect(p).toContain(ANSWER_CONTRACT)
      expect(p).toContain('"summary"')
      expect(p).toContain('"narration"')
      expect(p).toContain('Korean')
    }
  })

  it('keeps the JSON contract at the end, where models follow it best', () => {
    for (const m of MODES) {
      const p = promptFor(m.id)
      expect(p.trimEnd().endsWith(ANSWER_CONTRACT.trimEnd())).toBe(true)
    }
  })

  it('gives each mode its own instruction', () => {
    const prompts = MODES.map((m) => promptFor(m.id))
    expect(new Set(prompts).size).toBe(4)
    expect(promptFor('auto')).toContain('First decide what the photo shows')
    expect(promptFor('art')).toContain('artist, architect')
    expect(promptFor('product')).toContain('ingredients')
    expect(promptFor('doc')).toContain('답:')
  })

  it('tells every mode not to invent facts', () => {
    for (const m of MODES) expect(promptFor(m.id)).toContain('instead of inventing')
  })

  it('keeps the prompt small enough to send with every photo', () => {
    for (const m of MODES) expect(promptFor(m.id).length).toBeLessThan(3000)
  })

  it('asks for the answer in Korean and forbids markdown noise', () => {
    const contract = ANSWER_CONTRACT
    expect(contract).toMatch(/natural Korean/)
    expect(contract).toMatch(/nothing else/)
    expect(contract).toMatch(/speech synthesizer/)
  })
})
