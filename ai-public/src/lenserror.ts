// One short line for the lens when something fails (1.3.0).
//
// The phone card keeps the engine's own sentence — it has room for "Groq 무료
// 사용량 한도에 걸렸습니다. 잠시 뒤 자동으로 다시 됩니다." — but the lens has one
// line, and a wearer mid-conversation needs to know only whether to wait, to
// check the phone's data, or to look at their key. So every error is read once
// here and said in at most three words.

export type LensErrorKind = 'rate' | 'key' | 'network' | 'server' | 'other'

/** How one engine error is read for the lens. */
export function lensErrorKind(message: string): LensErrorKind {
  const text = String(message ?? '')
  // A quota is decided first: Google's 429 text also mentions "연결" sometimes.
  if (/한도|429|rate.?limit|too many|quota|resource.?exhausted|사용량/i.test(text)) return 'rate'
  if (/401|403|api ?key|unauthorized|키가 올바르지|키를 확인|키를 입력/i.test(text)) return 'key'
  if (/인터넷|네트워크|연결|끊|시간 ?초과|timed? ?out|timeout|websocket|fetch|offline/i.test(text)) return 'network'
  if (/서버|500|502|503|504|server/i.test(text)) return 'server'
  return 'other'
}

/** The lens line for an error: short enough to stay one line on 576 px. */
export function lensErrorNote(message: string): string {
  switch (lensErrorKind(message)) {
    case 'rate':
      return '한도 초과 · 잠시 후 재시도'
    case 'key':
      return 'API 키 확인 필요'
    case 'network':
      return '네트워크 확인 필요'
    case 'server':
      return '서버 오류 · 잠시 후'
    default:
      return '잠시 문제가 있어요'
  }
}
