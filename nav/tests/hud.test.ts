import { describe, expect, it } from 'vitest'
import { centerLines, hudTexts, startLine, STOP_LINE, MODE_LABEL, type HudInput } from '../src/hud'
import { estimateWidth } from '../src/lens'
import { initialProgress, parseRoute, remaining, type Route, type RouteStep } from '../src/route'

const GEO = { maxWidth: 568, measure: estimateWidth }

const OSRM = {
  code: 'Ok',
  routes: [
    {
      distance: 620,
      duration: 95,
      legs: [
        {
          steps: [
            { maneuver: { type: 'depart', location: [106.698, 10.7725] }, name: 'Lê Lợi', distance: 120, duration: 30 },
            {
              maneuver: { type: 'turn', modifier: 'right', location: [106.7, 10.773] },
              name: 'Nguyễn Huệ',
              distance: 200,
              duration: 30,
            },
            {
              maneuver: { type: 'roundabout', exit: 2, location: [106.705, 10.776] },
              name: 'Vòng xoay',
              distance: 300,
              duration: 35,
            },
            { maneuver: { type: 'arrive', location: [106.71, 10.78] }, name: '', distance: 0, duration: 0 },
          ],
        },
      ],
    },
  ],
}

const route: Route = parseRoute(OSRM, { mode: 'foot', to: { lat: 10.78, lon: 106.71 }, destinationName: '미케비치' })!
const FIX = { lat: 10.7725, lon: 106.698 }

function baseInput(over: Partial<HudInput> = {}): HudInput {
  const progress = initialProgress()
  const rem = remaining(route, progress, FIX, 'foot')
  return {
    destination: route.destination.name,
    mode: 'foot',
    hasRoute: true,
    navigating: false,
    arrived: false,
    remaining: rem,
    step: route.steps[1],
    next: route.steps[2],
    nextDistance: rem.toTurn + route.steps[1].distance,
    stepNo: 1,
    stepCount: 3,
    preview: null,
    ...over,
  }
}

function lines(text: string): string[] {
  return text.split('\n')
}

describe('hudTexts — 목적지가 없을 때', () => {
  const texts = hudTexts(baseInput({ hasRoute: false, destination: '', step: null, remaining: null }), GEO)

  it('위 칸은 앱 이름과 안내', () => {
    const top = lines(texts.top)
    expect(top[0]).toContain('Even Navi')
    expect(top[1]).toContain('목적지를 골라')
  })

  it('가운데 칸은 목적지 없음', () => {
    expect(texts.center).toContain('목적지 없음')
  })

  it('아래 칸은 검색과 톡 안내', () => {
    const bottom = lines(texts.bottom)
    expect(bottom[0]).toContain('폰에서 목적지를 검색')
    expect(bottom[1]).toContain('톡: 위치 갱신')
  })
})

describe('hudTexts — 경로가 있을 때', () => {
  const texts = hudTexts(baseInput(), GEO)

  it('위 칸: 목적지와 남은 거리·시간', () => {
    const top = lines(texts.top)
    expect(top[0]).toBe('미케비치 · 도보')
    expect(top[1]).toContain('남음')
    expect(top[1]).toContain('분')
  })

  it('가운데 칸: 거리 + 회전 + 도로명 (화살표는 그림 칸이 맡는다)', () => {
    const center = lines(texts.center)
    expect(center).toHaveLength(5)
    expect(center[0]).toMatch(/후 우회전$/)
    expect(center[1]).toBe('Nguyen Hue')
    expect(center[4]).toBe('구간 1/3')
  })

  it('아래 칸: 그다음 회전과 톡 안내', () => {
    const bottom = lines(texts.bottom)
    expect(bottom[0]).toContain('다음:')
    expect(bottom[0]).toContain('로터리 2번째 출구')
    expect(bottom[1]).toBe('톡: 안내 시작 · 쓸기: 구간 보기')
  })

  it('화살표 아이콘을 글자로 넣지 않는다(옆 그림 칸의 큰 화살표가 맡는다)', () => {
    expect(texts.center).not.toMatch(/[↑↰↱↶★⬅➡]/)
    expect(texts.center).not.toContain('>>>')
    expect(texts.center).not.toContain('<<<')
  })
})

describe('hudTexts — 안내 중', () => {
  const texts = hudTexts(baseInput({ navigating: true }), GEO)

  it('남은 시간 옆에 도착 시각', () => {
    expect(lines(texts.top)[1]).toMatch(/남음 · .+ · \d\d:\d\d 도착/)
  })

  it('아래 칸 조작 안내가 안내 중용', () => {
    expect(lines(texts.bottom)[1]).toBe('쓸기: 구간 · 톡: 위치 갱신 · 더블톡: 중지')
  })
})

describe('hudTexts — 구간 미리보기(쓸기)', () => {
  const previewStep: RouteStep = route.steps[2]
  const texts = hudTexts(baseInput({ preview: 1, previewStep }), GEO)

  it('가운데 칸이 미리 본 구간(아이콘 줄 없이)', () => {
    const center = lines(texts.center)
    expect(center[0]).toContain('로터리 2번째 출구')
    expect(center[4]).toBe('구간 2/3 미리보기')
  })

  it('아래 칸은 되돌아오는 길을 알려 준다', () => {
    const bottom = lines(texts.bottom)
    expect(bottom[0]).toBe('구간 2/3 미리보기')
    expect(bottom[1]).toBe('톡: 지금 구간으로 · 쓸기: 구간 넘기기')
  })
})

describe('hudTexts — 도착', () => {
  const texts = hudTexts(baseInput({ arrived: true, navigating: false }), GEO)

  it('가운데 칸은 도착', () => {
    const center = lines(texts.center)
    expect(center[0]).toBe('목적지 도착')
    expect(center[1]).toBe('미케비치')
  })

  it('위·아래 칸도 도착에 맞춘다', () => {
    expect(lines(texts.top)[1]).toContain('도착')
    expect(lines(texts.bottom)[0]).toBe('안내를 마쳤습니다')
    expect(lines(texts.bottom)[1]).toContain('더블톡')
  })
})

describe('상자 크기 안에 들어간다', () => {
  it('모든 줄이 568px 안, 줄 수는 상자대로', () => {
    for (const input of [
      baseInput(),
      baseInput({ navigating: true }),
      baseInput({ arrived: true }),
      baseInput({ hasRoute: false, destination: '', step: null, remaining: null }),
    ]) {
      const texts = hudTexts(input, GEO)
      for (const text of [texts.top, texts.center, texts.bottom]) {
        for (const line of lines(text)) {
          expect(estimateWidth(line)).toBeLessThanOrEqual(568)
        }
      }
      expect(lines(texts.top).length).toBeLessThanOrEqual(2)
      expect(lines(texts.center).length).toBeLessThanOrEqual(5)
      expect(lines(texts.bottom).length).toBeLessThanOrEqual(2)
    }
  })

  it('긴 목적지·도로명은 잘라서 들어간다', () => {
    const long = baseInput({
      destination: '아주아주아주아주아주아주아주아주아주아주아주아주아주아주아주아주아주아주아주아주아주아주아주 긴 이름의 호텔',
      step: {
        ...route.steps[1],
        road: 'Duong Nguyen Van Linh Cau Song Han Da Nang Viet Nam Quan Hai Chau Phuong Thach Thang Phuong Hoa Cuong Bac',
      },
    })
    const texts = hudTexts(long, GEO)
    for (const line of lines(texts.top)) expect(estimateWidth(line)).toBeLessThanOrEqual(568)
    for (const line of lines(texts.center)) expect(estimateWidth(line)).toBeLessThanOrEqual(568)
    // 넘치는 줄은 …로 끝난다.
    expect(lines(texts.top)[0].endsWith('…')).toBe(true)
    expect(texts.center.includes('…')).toBe(true)
  })
})

describe('centerLines — 가장자리', () => {
  it('step 이 없으면 경로 받는 중', () => {
    const out = centerLines(baseInput({ step: null }), GEO)
    expect(out.join('\n')).toContain('경로를 받는 중')
  })

  it('위치가 오래되면 그 사실을 적는다', () => {
    const texts = hudTexts(baseInput({ hasRoute: false, step: null, remaining: null, locationNote: '위치가 오래됐어요. 톡으로 갱신' }), GEO)
    expect(texts.top + texts.center).toContain('위치가 오래됐어요')
  })

  it('모드를 바꿔 새 경로를 계산하는 동안에는 옛 경로 대신 계산 중이라고 적는다', () => {
    const texts = hudTexts(
      baseInput({ hasRoute: false, step: null, remaining: null, destination: '김포공항', mode: 'driving', routePending: true }),
      GEO,
    )
    expect(texts.top).toContain('김포공항 · 차량')
    expect(texts.top).toContain('경로 계산 중')
    expect(texts.center).toContain('경로를 다시 계산하는 중')
    // 옛 남은 거리(8시간 46분)가 남지 않는다.
    expect(texts.top).not.toContain('남음')
    expect(texts.bottom).toContain('톡: 위치 갱신')
  })
})

describe('startLine / STOP_LINE / MODE_LABEL', () => {
  it('안내 시작 문장', () => {
    const input = baseInput()
    expect(startLine(input, { distance: 620, duration: 465 })).toBe(
      '미케비치까지 620m, 8분입니다. 안내를 시작합니다.',
    )
    expect(startLine(input, null)).toBe('미케비치 안내를 시작합니다.')
  })

  it('멈춤 문장과 이동수단 이름', () => {
    expect(STOP_LINE).toBe('안내를 멈췄습니다.')
    expect(MODE_LABEL.foot).toBe('도보')
    expect(MODE_LABEL.driving).toBe('차량')
  })
})
