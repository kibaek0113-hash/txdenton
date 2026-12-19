// 🎵 Music and 📷 camera signals (1.4.1).
//
// The glasses are worn while walking with the phone in a pocket, so "음악
// 틀어줘" must not become a question for a model: it is a signal the phone acts
// on. The app posts one of these bodies to the same MacroDroid trigger that
// reads answers aloud, and the wearer's macro does the rest (play, pause, next,
// previous, or open the camera app for the 📷 wait).
//
// The bodies are the whole message — no JSON, no `action=` — because the macro
// reads the POST body into a string variable and compares it with `=` (the same
// rule `__STOP__` follows). One word per signal, so nothing has to be parsed.

/** What the MacroDroid macro compares the body against. */
export type MediaAction = 'play' | 'pause' | 'next' | 'prev'

/** One body per action, posted as the whole POST body. */
export const MEDIA_BODIES: Record<MediaAction, string> = {
  play: '__MEDIA_PLAY__',
  pause: '__MEDIA_PAUSE__',
  next: '__MEDIA_NEXT__',
  prev: '__MEDIA_PREV__',
}

/** The line the phone and the lens show the moment the signal is sent. */
export const MEDIA_LABELS: Record<MediaAction, string> = {
  play: '🎵 음악 재생',
  pause: '⏸ 음악 일시정지',
  next: '⏭ 다음 곡',
  prev: '⏮ 이전 곡',
}

/** What the lens says under that line, kept to three short lines. */
export const MEDIA_LENS_BODY: Record<MediaAction, string> = {
  play: '이어폰에서 음악을 재생했어요.\n\n“다음 곡” · “이전 곡”\n“음악 멈춰”',
  pause: '음악을 멈췄어요.\n\n“음악 틀어줘”로 다시 재생',
  next: '다음 곡으로 넘겼어요.\n\n“이전 곡”으로 되돌리기',
  prev: '이전 곡으로 돌아갔어요.\n\n“다음 곡”으로 넘기기',
}

/** Posted once when the 📷 photo room opens, so the camera app can be opened. */
export const CAMERA_BODY = '__CAMERA__'

/** Shown when the wearer says a music command with no trigger address saved. */
export const MEDIA_NEEDS_WEBHOOK =
  '음악을 말로 제어하려면 설정의 “MacroDroid 이어폰 읽기 웹훅 주소”가 필요해요. 주소를 넣고 저장하면 “음악 틀어줘”로 재생·정지·곡 넘기기가 됩니다.'

/** The words that make a phrase about music rather than about something else. */
const MUSIC_WORD = /(음악|노래|뮤직|뮤직비디오|곡|트랙|플레이리스트|playlist|music|song|track)/i

/**
 * A phrase that asks *about* a song rather than telling the phone to play one:
 * "지금 나오는 노래 뭐야", "이 노래 제목 알려줘", "무슨 음악이야". Those belong
 * to the 🎵 소리 tab and the assistant, not to the player.
 */
const ASKS_ABOUT =
  /(뭐|뭔|무슨|무엇|누구|어떤|어때|왜|언제|어디|알려|찾아|추천|제목|가사|같은|비슷|있어|없어)/

const NEXT = /(다음|넥스트)\s*(곡|노래|음악|트랙)|(곡|노래)\s*(넘겨|넘어가|스킵|다음으로)|^(next|next song|skip)$/i
const PREV = /(이전|앞|지난)\s*(곡|노래|음악|트랙)|(곡|노래)\s*(뒤로|이전으로|되돌려)|^(previous|prev|previous song|back)$/i
const PAUSE = /(멈춰|멈춰\s?줘|멈춰\s?봐|일시정지|일시\s?정지|정지|중지|스톱|꺼\s?줘|꺼|pause|포즈)/i
const PLAY =
  /(틀어|틀어\s?줘|틀어\s?봐|틀어\s?볼래|켜\s?줘|켜\s?봐|켜$|재생|플레이|play|돌려|돌려\s?줘|시작)/i

/** A one-word command that needs no music noun in front of it. */
const BARE_PLAY = /^(재생|다시\s?재생|음악\s?재생|노래\s?재생|플레이|play|음악\s?틀어|노래\s?틀어)$/
const BARE_PAUSE = /^(일시정지|일시\s?정지|음악\s?정지|노래\s?정지|음악\s?멈춰|노래\s?멈춰|pause)$/

function normalize(text: string): string {
  return String(text ?? '')
    .trim()
    .replace(/["'“”‘’「」]/g, '')
    .replace(/[.!?~…,]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * The player command in what the wearer said, or null when it is an ordinary
 * question. Read only for phrases that are clearly about the player: a music
 * word with a player verb, or one of the few one-word commands (`재생`,
 * `일시정지`). A question about a song is left for the 🎵 tab and the assistant.
 */
export function mediaCommand(text: string): MediaAction | null {
  const q = normalize(text)
  if (!q) return null
  if (ASKS_ABOUT.test(q)) return null
  const music = MUSIC_WORD.test(q)
  // Next/previous first: "다음 곡 틀어줘" is a skip, not a play.
  if (NEXT.test(q) && (music || /^(next|next song|skip)$/i.test(q))) return 'next'
  if (PREV.test(q) && (music || /^(previous|prev|previous song|back)$/i.test(q))) return 'prev'
  if (music && PAUSE.test(q)) return 'pause'
  if (BARE_PAUSE.test(q)) return 'pause'
  if (music && PLAY.test(q)) return 'play'
  if (BARE_PLAY.test(q)) return 'play'
  return null
}

/** True when this phrase is a player command at all (the lens says so plainly). */
export function isMediaCommand(text: string): boolean {
  return mediaCommand(text) !== null
}
