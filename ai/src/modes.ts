// The four tabs of the one app (1.2.0): a voice assistant, a photo docent, the
// news, and an ear for the music or the foreign voice around the wearer.
//
// The tab is pure state — the phone draws it, and the same state decides what a
// temple tap means and what the lens shows while nothing is happening. A spoken
// command can switch it too, so "사진 모드" works without touching the phone.
//
// 1.2.1 puts all four on the lens itself (`modeBar`), because a tab the wearer
// can only see on the phone is a tab they forget is there.

export type Mode = 'assistant' | 'photo' | 'news' | 'sound'

/** The order the tabs are drawn in, which is also the mode-cycle order. */
export const MODES: readonly Mode[] = ['assistant', 'photo', 'news', 'sound']

export interface ModeInfo {
  id: Mode
  /** The tab on the phone: an icon and a word. */
  tab: string
  /** The short word the lens status bar has room for. */
  tag: string
  /** The line under the tab, and the hint after a switch. */
  hint: string
  /** The invitation on the lens when this mode has nothing else to say. */
  idle: string
}

export const MODE_INFO: Record<Mode, ModeInfo> = {
  assistant: {
    id: 'assistant',
    tab: '🎙️ 비서',
    tag: '비서',
    hint: '말로 묻고 답을 듣기',
    idle: '안경 다리를 톡 누르고\n말해 보세요.\n\n폰의 마이크 버튼도 돼요.',
  },
  photo: {
    id: 'photo',
    tab: '📷 사진',
    tag: '사진',
    hint: '찍은 사진을 해설·번역',
    idle: '무엇이든 찍어 보세요.\n안경에 해설이 뜹니다.',
  },
  news: {
    id: 'news',
    tab: '📰 뉴스',
    tag: '뉴스',
    hint: '주요 속보·경제·IT·사회',
    idle: '📰 뉴스를 고르면\n안경에 헤드라인이 떠요.',
  },
  sound: {
    id: 'sound',
    tab: '🎵 소리',
    tag: '소리',
    hint: '주변 음악·외국어 알아듣기',
    idle: '🎵 주변 소리를 6초 듣고\n무엇인지 알려 드려요.',
  },
}

export function isMode(value: unknown): value is Mode {
  return typeof value === 'string' && (MODES as readonly string[]).includes(value)
}

export function modeInfo(mode: Mode): ModeInfo {
  return MODE_INFO[mode] ?? MODE_INFO.assistant
}

/**
 * All four tabs on one lens line, the open one in brackets (1.2.1):
 * `[비서]  사진  뉴스  소리`.
 *
 * 189px of the status bar's 568, so the bar sits at the head of every screen
 * and the state after it still has room. Brackets rather than colour or an
 * arrow because the lens font draws them and a dim status line reads them at a
 * glance; the double spaces keep the four words apart on the hardware.
 */
export function modeBar(active: Mode, gap = '  '): string {
  return MODES.map((m) => (m === active ? `[${MODE_INFO[m].tag}]` : MODE_INFO[m].tag)).join(gap)
}

/** The next tab in the row; the last one wraps to the first. */
export function nextMode(mode: Mode): Mode {
  const i = MODES.indexOf(mode)
  return MODES[(i + 1) % MODES.length]
}

/** A mode named by its own index — the R1 ring's mode-cycle lands here too. */
export function modeAt(index: number): Mode {
  const i = ((index % MODES.length) + MODES.length) % MODES.length
  return MODES[i]
}

/**
 * A spoken command that switches the tab rather than asks a question.
 *
 * Only an unmistakable command counts: "사진 모드", "뉴스를 보여 줘", or the bare
 * word on its own ("사진", "뉴스"). A real question about a photo ("이거 뭐야")
 * stays a question, because the assistant answers it by taking one.
 */
export function modeFromCommand(text: string): Mode | null {
  const q = text.trim().replace(/[.!?~]+$/, '').replace(/\s+/g, ' ')
  if (!q) return null
  const bare: Record<string, Mode> = {
    사진: 'photo',
    카메라: 'photo',
    뉴스: 'news',
    속보: 'news',
    소리: 'sound',
    음악: 'sound',
    비서: 'assistant',
    대화: 'assistant',
  }
  const only = bare[q]
  if (only) return only
  // "사진 모드", "사진 모드로 바꿔", "뉴스로 가줘", "소리 모드 켜 줘"
  const word = /(사진|카메라|뉴스|속보|소리|음악|비서|대화)/.exec(q)
  if (!word) return null
  const asked =
    /(모드|탭)/.test(q) ||
    /(로|으로)\s*(바꿔|바꿔줘|전환|가줘|가|켜줘|켜|해줘|해|돌아가|돌아가줘)/.test(q) ||
    // "뉴스 열어줘", "사진 열어", "소리 좀 켜 줘" — the verb alone is enough.
    /(보여 ?줘|보여 ?봐|띄워 ?줘|띄워 ?봐|켜 ?줘|켜 ?봐|열어 ?줘|열어 ?봐|열어|틀어 ?줘|틀어 ?봐|돌아가 ?줘|돌아가|전환해 ?줘)/.test(q)
  if (!asked) return null
  return bare[word[1]] ?? null
}
