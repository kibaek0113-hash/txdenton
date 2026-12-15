// The five tabs of the one app (1.3.0): a voice assistant, a photo docent, the
// interpreter, the news, and an ear for the music or the foreign voice around
// the wearer.
//
// The tab is pure state — the phone draws it, and the same state decides what a
// temple tap means and what the lens shows while nothing is happening. A spoken
// command can switch it too, so "통역" works without touching the phone: 1.3.0
// makes the interpreter start on that one word, because a wearer who is being
// spoken to in Vietnamese has no time to reach for the screen.
//
// 1.2.1 puts every tab on the lens itself (`modeBar`), because a tab the wearer
// can only see on the phone is a tab they forget is there.

export type Mode = 'assistant' | 'photo' | 'trans' | 'news' | 'sound'

/** The order the tabs are drawn in, which is also the mode-cycle order. */
export const MODES: readonly Mode[] = ['assistant', 'photo', 'trans', 'news', 'sound']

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
  trans: {
    id: 'trans',
    tab: '🌐 통역',
    tag: '통역',
    hint: '외국어를 한국어 자막으로',
    idle: '상대가 말하면\n안경에 한국어로 떠요.\n\n톡: 멈춤 · 두 번 톡: 나가기',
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
 * All five tabs on one lens line, the open one in brackets (1.3.0):
 * `[비서] 사진 통역 뉴스 소리`.
 *
 * Five tabs must never be the part of the status line that runs off the lens, so
 * the gaps are a single space (215 px of the 568 px bar, measured with the
 * firmware font) and the state after it keeps 353 px. Brackets rather than
 * colour or an arrow because the lens font draws them and a dim status line
 * reads them at a glance.
 */
export function modeBar(active: Mode, gap = ' '): string {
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
 * word on its own ("사진", "통역"). A real question about a photo ("이거 뭐야")
 * stays a question, because the assistant answers it by taking one.
 *
 * 1.3.0: 통역/번역 belongs here, and it accepts the shorter invitations a wearer
 * actually says while someone is talking to them — "통역", "번역", "통역 켜줘",
 * "통역 시작", "베트남어 통역", "번역해줘".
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
    통역: 'trans',
    번역: 'trans',
    통역기: 'trans',
  }
  const only = bare[q]
  if (only) return only
  // "사진 모드", "뉴스로 가줘", "통역 시작", "베트남어 통역", "번역해줘"
  const word = /(사진|카메라|뉴스|속보|소리|음악|비서|대화|통역|번역)/.exec(q)
  if (!word) return null
  const asked =
    /(모드|탭|통역|번역)/.test(q) ||
    /(로|으로)\s*(바꿔|바꿔줘|전환|가줘|가|켜줘|켜|해줘|해|돌아가|돌아가줘)/.test(q) ||
    // 1.3.0: "통역 시작", "번역 켜", "통역해줘" — a language name in front of the
    // word is the wearer naming what they will hear.
    /(시작|켜|틀어|해\s?줘|해\s?봐|돌려\s?줘)/.test(q) ||
    // "뉴스 열어줘", "사진 열어", "소리 좀 켜 줘" — the verb alone is enough.
    /(보여 ?줘|보여 ?봐|띄워 ?줘|띄워 ?봐|켜 ?줘|켜 ?봐|열어 ?줘|열어 ?봐|열어|틀어 ?줘|틀어 ?봐|돌아가 ?줘|돌아가|전환해 ?줘)/.test(q)
  if (!asked) return null
  // A language named in front of the word ("베트남어 통역") is the same command:
  // the tab is decided by the word, and which language it listens to is a
  // setting the tab keeps.
  return bare[word[1]] ?? null
}

/**
 * The wearer asking the interpreter to stop (1.3.0). Only read while 🌐 통역 is
 * running: the microphone is open there, so the way out has to be a word as well
 * as a double tap. `비서` is included because it is the tab they want instead.
 */
export function transStopCommand(text: string): boolean {
  const q = (text ?? '').trim().replace(/[.!?~,]+$/g, '').replace(/\s+/g, ' ')
  if (!q) return false
  return /^(그만|그만해|그만해요|그만하자|중지|정지|멈춰|멈춰줘|꺼|꺼줘|스톱|통역 그만|통역그만|통역 꺼|통역꺼|번역 그만|번역 꺼)$/.test(
    q,
  )
}
