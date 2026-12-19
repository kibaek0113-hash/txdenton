// What one tap and two taps do (1.2.0). The temple of the G2 and the Even R1
// ring send the same events, so a wearer who uses the ring does not have to
// learn another set of gestures — they only choose what each gesture means.

export type TapAction = 'ask' | 'modes' | 'photo'
export type DoubleTapAction = 'fold' | 'sound' | 'photo' | 'news'

export const DEFAULT_TAP_ACTION: TapAction = 'ask'
export const DEFAULT_DOUBLE_TAP_ACTION: DoubleTapAction = 'fold'

export interface GestureChoice<T> {
  id: T
  label: string
  hint: string
}

/** 한 번 톡 (CLICK_EVENT) */
export const TAP_ACTIONS: readonly GestureChoice<TapAction>[] = [
  { id: 'ask', label: '음성 질문 (기본)', hint: '톡 하고 말하면 알아듣고 답해요' },
  { id: 'modes', label: '모드 전환 (비서→공항→뉴스→통역→사진→소리)', hint: '톡할 때마다 다음 탭으로 넘어가요. 안경테 쓸기로도 고를 수 있어요' },
  { id: 'photo', label: '사진 대기 켜기', hint: '톡하면 안경 카메라가 사진을 받을 준비를 해요' },
]

/** 두 번 톡 (DOUBLE_CLICK_EVENT) — 읽는 중에는 언제나 정지가 먼저예요. */
export const DOUBLE_TAP_ACTIONS: readonly GestureChoice<DoubleTapAction>[] = [
  { id: 'fold', label: '대쉬보드 접기·펼치기 (기본)', hint: '읽는 중엔 정지, 아니면 안경 화면을 접고 펴요' },
  { id: 'sound', label: '주변 음악·소리 듣기', hint: '6초 듣고 무엇인지 알려 드려요' },
  { id: 'photo', label: '사진 대기 켜기', hint: '안경 카메라로 사진을 받을 준비를 해요' },
  { id: 'news', label: '최신 뉴스 읽기', hint: '지금 고른 분류의 헤드라인을 읽어 드려요' },
]

export function isTapAction(value: unknown): value is TapAction {
  return TAP_ACTIONS.some((a) => a.id === value)
}

export function isDoubleTapAction(value: unknown): value is DoubleTapAction {
  return DOUBLE_TAP_ACTIONS.some((a) => a.id === value)
}

export function tapActionLabel(action: TapAction): string {
  return TAP_ACTIONS.find((a) => a.id === action)?.label ?? TAP_ACTIONS[0].label
}

export function doubleTapActionLabel(action: DoubleTapAction): string {
  return DOUBLE_TAP_ACTIONS.find((a) => a.id === action)?.label ?? DOUBLE_TAP_ACTIONS[0].label
}
