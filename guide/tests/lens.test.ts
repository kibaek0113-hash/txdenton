import { describe, expect, it } from 'vitest'
import { getTextWidth } from '@evenrealities/pretext'
import { bodyGeometry } from '../src/glasses'
import {
  EMPTY_LENS,
  HANG,
  LENS_TEXT_MAX,
  MAX_TITLE_LINES,
  bulletLines,
  buildFullLensText,
  buildLensDoc,
  clampLensText,
  lensPages,
  lensStatus,
  pageTag,
  pageText,
  sanitizeLensText,
  wrap,
} from '../src/lens'

// Fake font: every character is 10 px wide.
const measure = (s: string) => [...s].length * 10
const geo = { maxWidth: 100, maxLines: 4, measure }
const real = () => {
  const g = bodyGeometry()
  return { maxWidth: g.maxWidth, maxLines: g.maxLines, measure: getTextWidth }
}

describe('bodyGeometry', () => {
  it('leaves room for nine lens lines under the status bar', () => {
    const g = bodyGeometry()
    expect(g.maxLines).toBe(9)
    expect(g.maxWidth).toBe(560)
    expect(g.y).toBe(34)
  })
})

describe('wrap', () => {
  it('wraps on spaces', () => {
    expect(wrap('aaa bbb ccc ddd', 70, measure)).toEqual(['aaa bbb', 'ccc ddd'])
  })

  it('breaks a word wider than the line', () => {
    expect(wrap('abcdefghij', 40, measure)).toEqual(['abcd', 'efgh', 'ij'])
  })

  it('keeps every Korean line inside the real lens width', () => {
    const { maxWidth } = real()
    const text = '레오나르도 다 빈치가 1503년에 그리기 시작해 1519년에 마무리한 초상화입니다.'
    const lines = wrap(text, maxWidth, getTextWidth)
    expect(lines.length).toBeGreaterThan(1)
    for (const line of lines) expect(getTextWidth(line)).toBeLessThanOrEqual(maxWidth)
    expect(lines.join(' ')).toBe(text)
  })
})

describe('sanitizeLensText', () => {
  it('drops the characters the firmware font cannot draw', () => {
    expect(sanitizeLensText('모나리자 🎨 名画')).toBe('모나리자')
  })

  it('keeps Hangul, digits, ASCII and the punctuation the lens knows', () => {
    expect(sanitizeLensText('높이 330m · 1889년 (파리)')).toBe('높이 330m · 1889년 (파리)')
  })

  it('collapses whitespace so a line does not waste width', () => {
    expect(sanitizeLensText('  두   칸  ')).toBe('두 칸')
  })

  it('writes symbols the font lacks the way Korean reads them', () => {
    expect(sanitizeLensText('77×53cm')).toBe('77x53cm')
    expect(sanitizeLensText('180℃')).toBe('180도')
    expect(sanitizeLensText('25°C')).toBe('25도')
    expect(sanitizeLensText('5㎏ · 3㎝ · 200㎖')).toBe('5kg · 3cm · 200ml')
    expect(sanitizeLensText('120㎉')).toBe('120kcal')
  })
})

describe('bulletLines', () => {
  it('adds the lens bullet to a plain fact', () => {
    expect(bulletLines('1889년 파리 박람회', { maxWidth: 200, measure })).toEqual(['· 1889년 파리 박람회'])
  })

  it('keeps a step number or an answer marker instead of adding a bullet', () => {
    expect(bulletLines('1. 양변을 2로 나눈다', { maxWidth: 200, measure })[0]).toBe('1. 양변을 2로 나눈다')
    expect(bulletLines('답: x = 4', { maxWidth: 200, measure })[0]).toBe('답: x = 4')
  })

  it('wraps a long fact and indents the continuation under the text', () => {
    const lines = bulletLines('가나다라마바사 아자차카타파하', { maxWidth: 100, measure })
    expect(lines.length).toBeGreaterThan(1)
    expect(lines[0].startsWith('· ')).toBe(true)
    expect(lines[1].startsWith(HANG)).toBe(true)
    for (const line of lines) expect(measure(line)).toBeLessThanOrEqual(100)
  })

  it('cuts a fact that would eat the whole lens', () => {
    const long = '아주 긴 설명 '.repeat(30)
    const lines = bulletLines(long, { maxWidth: 100, measure })
    expect(lines).toHaveLength(3)
    expect(lines[2].endsWith('…')).toBe(true)
  })

  it('returns nothing for an empty line', () => {
    expect(bulletLines('   ', geo)).toEqual([])
  })

  it('breaks a single long word that is wider than the lens', () => {
    const lines = bulletLines('가나다라마바사아자차카타파하가나다라마바사', { maxWidth: 50, measure })
    for (const line of lines) expect(measure(line)).toBeLessThanOrEqual(50)
  })
})

describe('buildLensDoc', () => {
  it('keeps the title and the summary lines', () => {
    const doc = buildLensDoc({ title: '모나리자', summary: ['1503년작', '루브르 소장'] })
    expect(doc.title).toBe('모나리자')
    expect(doc.lines).toEqual(['1503년작', '루브르 소장'])
  })

  it('strips bullets the model added, because the lens adds its own', () => {
    const doc = buildLensDoc({ title: '- 에펠탑', summary: ['· 철탑', '• 330m'] })
    expect(doc.title).toBe('에펠탑')
    expect(doc.lines).toEqual(['철탑', '330m'])
  })

  it('falls back to the explanation when a model sent no lines', () => {
    const doc = buildLensDoc({
      title: '자판기',
      summary: [],
      detail: '커피와 음료를 파는 기계입니다. 동전과 카드를 받습니다.\n\n가격은 2천동부터입니다.',
    })
    expect(doc.lines.length).toBeGreaterThan(1)
    expect(doc.lines[0]).toBe('커피와 음료를 파는 기계입니다.')
  })

  it('drops emoji before they reach the lens', () => {
    const doc = buildLensDoc({ title: '🍜 쌀국수', summary: ['🇻🇳 베트남 국수'] })
    expect(doc.title).toBe('쌀국수')
    expect(doc.lines[0]).toBe('베트남 국수')
  })

  it('keeps the explanation behind the lines so the lens can scroll it (1.0.5)', () => {
    const doc = buildLensDoc({
      title: '모나리자',
      summary: ['1503~1519년 작품'],
      detail: '레오나르도 다 빈치가 그린 초상화입니다.\n\n배경의 공기 원근법이 유명합니다.',
    })
    expect(doc.lines).toEqual(['1503~1519년 작품'])
    expect(doc.detail).toContain('공기 원근법')
  })
})

describe('buildFullLensText (1.0.5)', () => {
  it('sends the title, every fact and the explanation as one body', () => {
    const doc = buildLensDoc({
      title: '모나리자 · 레오나르도 다 빈치',
      summary: ['1503~1519년 작품', '루브르 박물관 소장'],
      detail: '레오나르도 다 빈치가 그린 초상화입니다.\n\n배경의 공기 원근법이 유명합니다.',
    })
    const text = buildFullLensText(doc, real())
    expect(text.split('\n')[0]).toBe('모나리자 · 레오나르도 다 빈치')
    expect(text).toContain('· 1503~1519년 작품')
    expect(text).toContain('· 루브르 박물관 소장')
    expect(text).toContain('공기 원근법')
    // The short facts come before the explanation.
    expect(text.indexOf('· 루브르')).toBeLessThan(text.indexOf('공기 원근법'))
    // Every line fits the lens that 560 px leaves inside the padding.
    for (const line of text.split('\n')) expect(getTextWidth(line)).toBeLessThanOrEqual(560)
  })

  it('keeps a long explanation whole enough to overflow the lens', () => {
    const doc = buildLensDoc({
      title: '에펠탑',
      summary: Array.from({ length: 12 }, (_, i) => `${i + 1}번째 이야기입니다`),
    })
    const text = buildFullLensText(doc, real())
    expect(text.split('\n').length).toBeGreaterThan(9)
    expect(text).toContain('· 12번째 이야기입니다')
    expect(text.length).toBeLessThanOrEqual(LENS_TEXT_MAX)
  })

  it('does not cut a long fact at three lens lines like a page does', () => {
    const long = '가'.repeat(200) + ' 끝'
    expect(bulletLines(long, real()).length).toBeLessThanOrEqual(3)
    const text = buildFullLensText({ title: '', lines: [long] }, real())
    expect(text).toContain('끝')
    expect(text.split('\n').length).toBeGreaterThan(3)
  })

  it('stays under 950 characters, keeping whole lines and marking the cut', () => {
    const doc = buildLensDoc({
      title: '아주 긴 해설',
      summary: Array.from({ length: 40 }, (_, i) => `아주 긴 줄 ${i + 1}번입니다`),
      detail: '설명도 아주 깁니다. '.repeat(40),
    })
    const text = buildFullLensText(doc, real())
    expect(text.length).toBeLessThanOrEqual(LENS_TEXT_MAX)
    expect(LENS_TEXT_MAX).toBeLessThanOrEqual(950)
    expect(text.endsWith('…')).toBe(true)
    for (const line of text.split('\n')) expect(getTextWidth(line)).toBeLessThanOrEqual(560)
  })

  it('repeats no explanation when the model sent no summary lines', () => {
    const doc = buildLensDoc({
      title: '자판기',
      summary: [],
      detail: '커피와 음료를 파는 기계입니다. 동전과 카드를 받습니다.',
    })
    const text = buildFullLensText(doc, real())
    expect(text.match(/커피와 음료를 파는 기계입니다/g)).toHaveLength(1)
  })

  it('is empty for an empty document, and clamps without a line break', () => {
    expect(buildFullLensText({ title: '', lines: [] }, real())).toBe('')
    const one = clampLensText('가'.repeat(1200), 100)
    expect(one.length).toBe(100)
    expect(one.endsWith('…')).toBe(true)
  })
})

describe('lensPages', () => {
  const doc = {
    title: '모나리자 · 레오나르도 다 빈치',
    lines: ['1503~1519년 작품', '루브르 박물관 소장', '희미한 미소', '공기 원근법 배경'],
  }

  it('puts the title on the first page, above the facts', () => {
    const pages = lensPages(doc, { maxWidth: 300, maxLines: 9, measure })
    expect(pages).toHaveLength(1)
    expect(pages[0].split('\n')[0]).toBe('모나리자 · 레오나르도 다 빈치')
    expect(pages[0]).toContain('· 1503~1519년 작품')
  })

  it('splits into pages when the facts do not fit', () => {
    const pages = lensPages(doc, geo)
    expect(pages.length).toBeGreaterThan(1)
    for (const p of pages) expect(p.split('\n').length).toBeLessThanOrEqual(geo.maxLines)
  })

  it('keeps one fact whole on a page instead of splitting it', () => {
    const pages = lensPages(
      { title: 'T', lines: ['첫째', '둘째', '셋째'] },
      { maxWidth: 100, maxLines: 2, measure },
    )
    // Title page holds the title and one fact; the rest go to page two.
    expect(pages[0]).toBe('T\n· 첫째')
    expect(pages[1]).toBe('· 둘째\n· 셋째')
  })

  it('never drops a fact, however many pages it takes', () => {
    const lines = Array.from({ length: 12 }, (_, i) => `사실 ${i + 1}`)
    const pages = lensPages({ title: 'T', lines }, { maxWidth: 400, maxLines: 4, measure })
    const all = pages.join('\n')
    for (const l of lines) expect(all).toContain(`· ${l}`)
  })

  it('cuts a title that would push the facts off the first page', () => {
    const longTitle = '아주 긴 제목 '.repeat(6)
    const pages = lensPages({ title: longTitle, lines: ['사실'] }, { maxWidth: 60, maxLines: 4, measure })
    const titleLines = pages[0].split('\n')
    expect(titleLines.length).toBeGreaterThanOrEqual(MAX_TITLE_LINES)
    expect(pages[0]).toContain('사실')
  })

  it('returns one empty page when there is nothing to show', () => {
    expect(lensPages({ title: '', lines: [] }, geo)).toEqual([''])
  })
})

describe('pageText and pageTag', () => {
  it('wraps the index so a tap on the last page starts again', () => {
    const pages = ['a', 'b', 'c']
    expect(pageText(pages, 0)).toBe('a')
    expect(pageText(pages, 2)).toBe('c')
    expect(pageText(pages, 3)).toBe('a')
    expect(pageText(pages, -1)).toBe('c')
    expect(pageText([], 0)).toBe('')
  })

  it('shows a page number only when there is more than one page', () => {
    expect(pageTag(0, 1)).toBe('')
    expect(pageTag(0, 3)).toBe('1/3')
    expect(pageTag(4, 3)).toBe('2/3')
  })
})

describe('lensStatus', () => {
  it('joins the parts with a middle dot', () => {
    expect(lensStatus(['도슨트', '2/3'])).toBe('도슨트 · 2/3')
  })

  it('skips empty parts and cleans the text', () => {
    expect(lensStatus(['만능', '', undefined, '  '])).toBe('만능')
    expect(lensStatus(['상품 🛒'])).toBe('상품')
  })

  it('keeps the default lens text short enough for the body', () => {
    expect(EMPTY_LENS.split('\n').length).toBeLessThanOrEqual(bodyGeometry().maxLines)
  })
})
