import { describe, expect, it } from 'vitest'
import { getTextWidth } from '@evenrealities/pretext'
import { bodyGeometry } from '../src/glasses'
import {
  EMPTY_LENS,
  HANG,
  LENS_PAGE_MAX_LINES,
  LENS_TEXT_MAX,
  MAX_TITLE_LINES,
  bulletLines,
  buildAnswerDoc,
  buildFullLensText,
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
    const text = '다낭에서 선크림은 빅C나 롯데마트에서 사는 게 편의점보다 훨씬 싸고 종류도 많습니다.'
    const lines = wrap(text, maxWidth, getTextWidth)
    expect(lines.length).toBeGreaterThan(1)
    for (const line of lines) expect(getTextWidth(line)).toBeLessThanOrEqual(maxWidth)
    expect(lines.join(' ')).toBe(text)
  })
})

describe('sanitizeLensText', () => {
  it('drops characters the firmware font cannot draw', () => {
    expect(sanitizeLensText('오늘 27도 🎙 名画')).toBe('오늘 27도')
  })

  it('keeps Hangul, digits, ASCII and the punctuation the lens knows', () => {
    expect(sanitizeLensText('높이 330m · 1889년 (파리)')).toBe('높이 330m · 1889년 (파리)')
  })

  it('writes symbols the lens lacks the way Korean reads them', () => {
    expect(sanitizeLensText('77×53cm · 25°C · 500ml')).toBe('77x53cm · 25도 · 500ml')
  })
})

describe('bulletLines', () => {
  it('adds a dot and hangs a wrapped line under the text', () => {
    const lines = bulletLines('가나다라마바사 아자차카타파하', { maxWidth: 60, measure })
    expect(lines[0].startsWith('· ')).toBe(true)
    expect(lines[1].startsWith(HANG)).toBe(true)
    for (const line of lines) expect(measure(line)).toBeLessThanOrEqual(60)
  })

  it('keeps a step number instead of replacing it with a dot', () => {
    expect(bulletLines('1. 지하철 2호선을 타요', { maxWidth: 300, measure })[0]).toBe('1. 지하철 2호선을 타요')
    expect(bulletLines('· 이미 점이 있어요', { maxWidth: 300, measure })[0]).toBe('· 이미 점이 있어요')
  })

  it('cuts a line that would fill the lens alone', () => {
    const long = '가'.repeat(200)
    const lines = bulletLines(long, { maxWidth: 100, measure })
    expect(lines.length).toBe(3)
    expect(lines[2].endsWith('…')).toBe(true)
  })
})

describe('buildAnswerDoc', () => {
  it('uses the headline and the short lines as they are', () => {
    const doc = buildAnswerDoc({
      headline: '다낭은 지금 선선해요',
      lines: ['낮에는 27도까지 올라가요', '저녁엔 22도로 떨어져요'],
      detail: '얇은 긴팔을 하나 챙기면 좋아요.',
    })
    expect(doc.title).toBe('다낭은 지금 선선해요')
    expect(doc.lines).toEqual(['낮에는 27도까지 올라가요', '저녁엔 22도로 떨어져요'])
  })

  it('makes lines from the spoken part when the answer has none', () => {
    const doc = buildAnswerDoc({
      headline: '답',
      lines: [],
      detail: '첫 번째 문장이에요. 두 번째 문장이에요. 세 번째 문장이에요.',
    })
    expect(doc.lines[0]).toBe('첫 번째 문장이에요')
    expect(doc.lines.length).toBeGreaterThan(1)
  })

  it('strips bullets the model added, because the lens adds its own', () => {
    const doc = buildAnswerDoc({ headline: '· 제목', lines: ['· 하나', '• 둘'], detail: '' })
    expect(doc.title).toBe('제목')
    expect(doc.lines).toEqual(['하나', '둘'])
  })
})

describe('lensPages', () => {
  const doc = {
    title: '다낭 선크림',
    lines: ['빅C에 한국 브랜드가 많아요', '약국에서 SPF 50을 살 수 있어요', '편의점은 조금 비싸요'],
  }

  it('puts the title and every line on one page when they fit', () => {
    const pages = lensPages(doc, { maxWidth: 560, maxLines: 9, measure: getTextWidth })
    expect(pages).toHaveLength(1)
    expect(pages[0].split('\n')[0]).toBe('다낭 선크림')
    expect(pages[0]).toContain('· 빅C에 한국 브랜드가 많아요')
  })

  it('splits into pages that a tap turns, keeping lines whole', () => {
    const pages = lensPages(doc, { maxWidth: 150, maxLines: 3, measure })
    expect(pages.length).toBeGreaterThan(1)
    for (const page of pages) expect(page.split('\n').length).toBeLessThanOrEqual(3)
  })

  it('trims a headline longer than two lines', () => {
    const pages = lensPages(
      { title: '가'.repeat(100), lines: ['짧은 줄'] },
      { maxWidth: 100, maxLines: 9, measure },
    )
    expect(pages[0].split('\n').length).toBeLessThanOrEqual(MAX_TITLE_LINES + 1)
    expect(pages[0]).toContain('…')
  })

  it('never returns an empty page list', () => {
    expect(lensPages({ title: '', lines: [] }, geo)).toEqual([''])
    expect(pageText([], 0)).toBe('')
  })
})

describe('page handling', () => {
  it('labels a page only when there is more than one', () => {
    expect(pageTag(0, 1)).toBe('')
    expect(pageTag(0, 3)).toBe('1/3')
    expect(pageTag(4, 3)).toBe('2/3')
  })

  it('clamps a stale index instead of blanking the lens', () => {
    expect(pageText(['a', 'b'], 5)).toBe('b')
    expect(pageText(['a', 'b'], -1)).toBe('b')
  })

  it('joins the status parts and drops empty ones', () => {
    expect(lensStatus(['듣는 중', undefined, '탭하면 질문'])).toBe('듣는 중 · 탭하면 질문')
    expect(lensStatus(['답변 · 2/3'])).toBe('답변 · 2/3')
  })
})

describe('buildFullLensText (1.0.8)', () => {
  it('sends the headline, every line and the spoken part as one body', () => {
    const doc = buildAnswerDoc({
      headline: '다낭 선크림',
      lines: ['빅C에 한국 브랜드가 많아요', '약국에서 SPF 50을 살 수 있어요'],
      detail: '빅C 마트와 약국 어디서나 살 수 있어요. 편의점은 조금 비싸요.',
    })
    const text = buildFullLensText(doc, real())
    expect(text.split('\n')[0]).toBe('다낭 선크림')
    expect(text).toContain('· 빅C에 한국 브랜드가 많아요')
    expect(text).toContain('· 약국에서 SPF 50을 살 수 있어요')
    expect(text).toContain('편의점은 조금 비싸요')
    // The short lines come before the spoken part.
    expect(text.indexOf('· 약국에서')).toBeLessThan(text.indexOf('편의점은 조금'))
  })

  it('keeps a long answer within seven lens lines so the firmware never scrolls it', () => {
    const doc = buildAnswerDoc({
      headline: '오늘 할 일',
      lines: Array.from({ length: 14 }, (_, i) => `${i + 1}번째 할 일이에요`),
      detail: '',
    })
    const text = buildFullLensText(doc, real())
    const lines = text.split('\n')
    // 7줄 안: 상자가 9줄이라 펌웨어가 스크롤하지 않고, 페이지가 따라 밀리지 않는다.
    expect(LENS_PAGE_MAX_LINES).toBe(7)
    expect(lines.length).toBeLessThanOrEqual(7)
    expect(text).toContain('· 1번째 할 일이에요')
    expect(text).not.toContain('· 14번째 할 일이에요')
    expect(text.endsWith('…')).toBe(true)
  })

  it('wraps a long line past three lens lines, still within the seven-line page', () => {
    const long = '가'.repeat(200) + ' 끝'
    expect(bulletLines(long, real()).length).toBeLessThanOrEqual(3)
    const text = buildFullLensText({ title: '', lines: [long] }, real())
    const lines = text.split('\n')
    expect(lines.length).toBeGreaterThan(3)
    expect(lines.length).toBeLessThanOrEqual(7)
  })

  it('stays under 950 characters, keeping whole lines and marking the cut', () => {
    const doc = buildAnswerDoc({
      headline: '아주 긴 답',
      lines: Array.from({ length: 40 }, (_, i) => `아주 긴 줄 ${i + 1}번이에요`),
      detail: '설명도 아주 길어요. '.repeat(40),
    })
    const text = buildFullLensText(doc, real())
    expect(text.length).toBeLessThanOrEqual(LENS_TEXT_MAX)
    expect(LENS_TEXT_MAX).toBeLessThanOrEqual(950)
    expect(text.endsWith('…')).toBe(true)
    for (const line of text.split('\n')) expect(getTextWidth(line)).toBeLessThanOrEqual(560)
  })

  it('repeats no detail when the answer has no short lines', () => {
    const doc = buildAnswerDoc({
      headline: '답',
      lines: [],
      detail: '첫 문장이에요. 둘째 문장이에요.',
    })
    const text = buildFullLensText(doc, real())
    expect(text.match(/첫 문장이에요/g)).toHaveLength(1)
  })

  it('is empty for an empty document, and clamps without a line break', () => {
    expect(buildFullLensText({ title: '', lines: [] }, real())).toBe('')
    const one = clampLensText('가'.repeat(1200), 100)
    expect(one.length).toBe(100)
    expect(one.endsWith('…')).toBe(true)
  })
})

describe('EMPTY_LENS', () => {
  it('tells the wearer how to start without a key or a photo', () => {
    expect(EMPTY_LENS).toContain('안경 다리')
    expect(sanitizeLensText(EMPTY_LENS)).toBe(EMPTY_LENS)
  })
})
