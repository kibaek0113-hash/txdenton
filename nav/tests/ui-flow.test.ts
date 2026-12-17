// @vitest-environment happy-dom
//
// 폰 화면과 안경 미리보기가 실제로 붙는지: index.html 을 그대로 넣고 main.ts 를
// 불러온 뒤, 위치(GPS)와 검색(Photon·Nominatim)·경로(OSRM)를 가짜로 응답시켜
// 검색 → 목적지 선택 → 경로 → 안내 시작까지 눌러 본다.

import { beforeAll, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const DA_NANG = { lat: 16.0544, lon: 108.2472 }

const PHOTON = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: { name: 'Chợ Hàn', street: 'Trần Phú', city: 'Đà Nẵng', country: 'Việt Nam', osm_value: 'marketplace' },
      geometry: { type: 'Point', coordinates: [108.2243, 16.0684] },
    },
  ],
}

/** 광주 치평동 티파라치 — 한국 좌표(티맵이 길을 아는 곳). */
const PHOTON_GWANGJU = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: { name: '티파라치', street: '마륵로', city: '광주', country: '대한민국', osm_value: 'cafe' },
      geometry: { type: 'Point', coordinates: [126.8441, 35.1462] },
    },
  ],
}

const OSRM = {
  code: 'Ok',
  routes: [
    {
      distance: 2400,
      duration: 400,
      geometry: {
        type: 'LineString',
        coordinates: [
          [108.2472, 16.0544],
          [108.245, 16.058],
          [108.24, 16.06],
          [108.235, 16.063],
          [108.23, 16.065],
          [108.2243, 16.0684],
        ],
      },
      legs: [
        {
          steps: [
            { maneuver: { type: 'depart', location: [108.2472, 16.0544] }, name: 'Võ Nguyên Giáp', distance: 900, duration: 150 },
            {
              maneuver: { type: 'turn', modifier: 'left', location: [108.24, 16.06] },
              name: 'Nguyễn Văn Linh',
              distance: 800,
              duration: 140,
            },
            {
              maneuver: { type: 'turn', modifier: 'right', location: [108.23, 16.065] },
              name: 'Trần Phú',
              distance: 700,
              duration: 110,
            },
            { maneuver: { type: 'arrive', location: [108.2243, 16.0684] }, name: '', distance: 0, duration: 0 },
          ],
        },
      ],
    },
  ],
}

function jsonResponse(body: unknown): Response {
  return { ok: true, json: async () => body } as Response
}

/** 중계 `?action=walk` 가 돌려주는 티맵 보행자 경로(위 OSRM 과 같은 길, 4구간). */
const TMAP_WALK = {
  ok: true,
  provider: 'tmap',
  totalDistance: 2400,
  totalTime: 1800,
  steps: [
    { turnType: 200, description: '출발지', name: 'Võ Nguyên Giáp', distance: 900, time: 675, lat: 16.0544, lon: 108.2472 },
    { turnType: 12, description: '좌회전', name: 'Nguyễn Văn Linh', distance: 800, time: 600, lat: 16.06, lon: 108.24 },
    { turnType: 13, description: '우회전', name: 'Trần Phú', distance: 700, time: 525, lat: 16.065, lon: 108.23 },
    { turnType: 201, description: '도착지', name: '', distance: 0, time: 0, lat: 16.0684, lon: 108.2243 },
  ],
  geometry: [
    [108.2472, 16.0544],
    [108.245, 16.058],
    [108.24, 16.06],
    [108.235, 16.063],
    [108.23, 16.065],
    [108.2243, 16.0684],
  ],
}

/** 지금 위치 — 다낭에서 시작해, 한국 경로 테스트에서 광주로 옮긴다. */
let currentPosition = { coords: { latitude: DA_NANG.lat, longitude: DA_NANG.lon, accuracy: 15 } }

let tmapHits = 0
let footHits = 0
/** 티맵이 한도를 넘은 상황(429)을 흉내 낼 때. */
let tmapDown = false

/** 차랑 경로 응답을 잠갔다 풀어 주는 문(모드 전환 중간 상태를 보려고). */
let osrmGate: Promise<void> | null = null

beforeAll(async () => {
  const html = readFileSync(resolve(__dirname, '../index.html'), 'utf8')
  const body = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>'))
  document.body.innerHTML = body

  // 위치: 다낭 미케비치 근처(테스트 중에 광주로 옮길 수 있게 변수로 둔다)
  Object.defineProperty(navigator, 'geolocation', {
    configurable: true,
    value: {
      getCurrentPosition: (ok: (p: unknown) => void) => ok(currentPosition),
      watchPosition: (ok: (p: unknown) => void) => {
        ok(currentPosition)
        return 1
      },
      clearWatch: () => undefined,
    },
  })

  // 검색·경로: 가짜 응답
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.includes('photon.komoot.io')) {
      return jsonResponse(decodeURIComponent(url).includes('티파라치') ? PHOTON_GWANGJU : PHOTON)
    }
    if (url.includes('nominatim.openstreetmap.org')) return jsonResponse([])
    if (url.includes('router.project-osrm.org')) {
      if (osrmGate) await osrmGate
      return jsonResponse(OSRM)
    }
    if (url.includes('action=walk')) {
      tmapHits += 1
      if (tmapDown) {
        return jsonResponse({
          ok: false,
          error: 'tmap_quota',
          message: '티맵 무료 한도(보행자 경로 1,000건/일)를 넘었어요. 무료 도보로 안내합니다.',
        })
      }
      return jsonResponse(TMAP_WALK)
    }
    if (url.includes('routing.openstreetmap.de')) {
      footHits += 1
      return jsonResponse(OSRM)
    }
    return { ok: false, json: async () => ({}) } as Response
  }) as typeof fetch

  await import('../src/main')
  // connectGlasses 가 브라우저 미리보기로 떨어질 때까지 기다린다.
  await new Promise((r) => setTimeout(r, 3000))
}, 20_000)

const text = (sel: string) => document.querySelector(sel)?.textContent?.trim() ?? ''

describe('Even Navi 폰 화면', () => {
  it('위치를 받아 화면에 적는다', () => {
    expect(text('#here-line')).toContain('16.0544')
    expect(text('#gps-pill')).toContain('위치')
  })

  it('안경 미리보기에 세 칸이 그려진다', () => {
    expect(text('#lens-preview .lens-top')).toContain('Even Navi')
    expect(text('#lens-preview .lens-center')).toContain('목적지 없음')
    expect(text('#lens-preview .lens-bottom')).toContain('톡: 위치 갱신')
    // 그림 칸(큰 방향 화살표 자리)도 함께 있다 — 안경의 200×144 자리.
    expect(document.querySelector('#lens-preview .lens-map')).toBeTruthy()
  })

  it('검색하면 결과가 뜨고, 고르면 경로와 단계가 나온다', async () => {
    const input = document.querySelector('#q') as HTMLInputElement
    input.value = 'Chợ Hàn'
    document.querySelector('#search-form')!.dispatchEvent(new Event('submit', { cancelable: true }))
    await new Promise((r) => setTimeout(r, 300))

    const rows = document.querySelectorAll('#results .place')
    expect(rows.length).toBe(1)
    expect(rows[0].textContent).toContain('Chợ Hàn')

    ;(rows[0] as HTMLElement).click()
    await new Promise((r) => setTimeout(r, 400))

    expect(text('#route-card')).not.toBe('')
    expect(text('#route-title')).toBe('Chợ Hàn')
    const steps = document.querySelectorAll('#steps li')
    expect(steps.length).toBe(4)
    expect(text('#steps li:nth-child(2) .txt')).toContain('좌회전')
    // 구글지도는 https 링크 그대로, 카카오·네이버는 주소 복사 버튼이다.
    const links = document.querySelectorAll('#map-links a')
    expect(links.length).toBe(1)
    expect(links[0].getAttribute('href')).toContain('google.com/maps')
    expect(links[0].getAttribute('target')).toBe('_blank')
    expect(document.querySelectorAll('#map-links .btn.copy').length).toBe(2)
    // 다낭은 해외 — 티맵을 부르지 않고 곧바로 무료 도보로 안내한다.
    expect(text('#search-note')).toContain('무료 도보')
    expect(text('#search-note')).toContain('해외')
  }, 15_000)

  it('안경에 첫 구간이 뜬다', () => {
    const center = text('#lens-preview .lens-center')
    expect(center).toContain('좌회전')
    expect(center).toContain('Nguyen Van Linh')
    // 글자 칸의 ASCII 화살표는 1.1.2 에서 뺐다 — 방향은 그림 칸의 큰 화살표가 맡는다.
    expect(center).not.toContain('<<<')
    expect(text('#lens-preview .lens-bottom')).toContain('톡: 안내 시작')
  })

  it('쓸기로 다음 구간을 미리 보고, 톡으로 돌아온다', async () => {
    const lens = document.querySelector('#lens-preview')!
    lens.dispatchEvent(new WheelEvent('wheel', { deltaY: 200, bubbles: true }))
    await new Promise((r) => setTimeout(r, 400))
    const center = text('#lens-preview .lens-center')
    expect(center).toContain('구간 2/3 미리보기')
    ;(lens as HTMLElement).click()
    await new Promise((r) => setTimeout(r, 400))
    expect(text('#lens-preview .lens-center')).toContain('구간 1/3')
  })

  it('안내 시작을 누르면 안내 중으로 바뀐다', async () => {
    ;(document.querySelector('#start-btn') as HTMLButtonElement).click()
    await new Promise((r) => setTimeout(r, 600))
    expect(text('#status')).toContain('안내 중')
    expect(text('#lens-preview .lens-top')).toContain('남음')
    expect(text('#lens-preview .lens-bottom')).toContain('더블톡: 중지')
    expect((document.querySelector('#start-btn') as HTMLButtonElement).disabled).toBe(true)
  })

  it('두 번 톡으로 안내를 멈춘다', async () => {
    document.querySelector('#lens-preview')!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    await new Promise((r) => setTimeout(r, 400))
    expect(text('#status')).toContain('멈춤')
  })

  it('설정에 중계 주소를 넣으면 MacroDroid 줄을 만들어 준다', async () => {
    const link = document.querySelector('#set-relay-link') as HTMLInputElement
    link.value = 'https://txdenton.vercel.app/api/relay?action=location&token=abc123def456ghi789jkl012'
    link.dispatchEvent(new Event('input', { bubbles: true }))
    expect(text('#macro-url')).toContain('lat=[last_loc_lat]')
    expect(text('#macro-url')).toContain('token=abc123def456ghi789jkl012')
  })

  it('카카오맵·네이버지도는 앱을 부르지 않고 주소만 복사한다', async () => {
    const copied: string[] = []
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async (t: string) => void copied.push(t) },
    })

    const kakao = document.querySelector('#map-links .btn.copy[data-map="kakao"]') as HTMLButtonElement
    expect(kakao).toBeTruthy()
    kakao.click()
    await new Promise((r) => setTimeout(r, 60))
    expect(copied[0]).toContain('map.kakao.com')
    expect(text('#map-note')).toContain('카카오맵 주소를 복사했습니다')
    // intent:// 로 넘어가는 링크(a) 를 두지 않는다 — Even WebView 가 오류 화면으로 덮인다.
    expect(document.querySelectorAll('#map-links a').length).toBe(1)

    const naver = document.querySelector('#map-links .btn.copy[data-map="naver"]') as HTMLButtonElement
    naver.click()
    await new Promise((r) => setTimeout(r, 60))
    expect(copied[1]).toContain('map.naver.com')
    expect(text('#map-note')).toContain('네이버지도 주소를 복사했습니다')
  })

  it('모드를 바꾸면 새 경로가 오기 전에 옛 경로 카드가 비워진다', async () => {
    let release: () => void = () => undefined
    osrmGate = new Promise<void>((r) => {
      release = r
    })
    ;(document.querySelector('.seg-btn[data-mode="driving"]') as HTMLButtonElement).click()
    await new Promise((r) => setTimeout(r, 80))

    expect(text('#route-title')).toBe('Chợ Hàn')
    expect(text('#route-meta')).toContain('경로를 다시 계산하는 중')
    expect(document.querySelectorAll('#steps li.pending').length).toBe(1)
    expect(text('#steps')).not.toContain('Nguyen Van Linh')
    // 지도 버튼도 새 모드(차랑) 주소로 바로 바뀐다.
    expect(document.querySelector('#map-links a')?.getAttribute('href')).toContain('travelmode=driving')

    release()
    osrmGate = null
    await new Promise((r) => setTimeout(r, 400))
    expect(text('#route-meta')).toContain('차량')
    expect(document.querySelectorAll('#steps li').length).toBe(4)
    expect(text('#steps li:nth-child(2) .txt')).toContain('좌회전')
  })

  it('한국에서는 티맵 보행자로 안내하고, 무료 도보로 바꿀 수 있다(1.1.3)', async () => {
    // 앞 테스트가 차량으로 바꿔 두었다 — 도보로 돌아오고, 위치도 광주로 옮긴다.
    ;(document.querySelector('.seg-btn[data-mode="foot"]') as HTMLButtonElement).click()
    await new Promise((r) => setTimeout(r, 300))
    currentPosition = { coords: { latitude: 35.1462, longitude: 126.8441, accuracy: 12 } }
    ;(document.querySelector('#here-refresh') as HTMLButtonElement).click()
    await new Promise((r) => setTimeout(r, 600))

    // 광주 티파라치(한국 좌표)를 고른다.
    const input = document.querySelector('#q') as HTMLInputElement
    input.value = '티파라치'
    document.querySelector('#search-form')!.dispatchEvent(new Event('submit', { cancelable: true }))
    await new Promise((r) => setTimeout(r, 400))
    const row = Array.from(document.querySelectorAll('#results .place')).find((el) =>
      el.textContent?.includes('티파라치'),
    ) as HTMLElement | undefined
    expect(row).toBeTruthy()
    const tmapBefore = tmapHits
    row!.click()
    await new Promise((r) => setTimeout(r, 700))

    expect(text('#search-note')).toContain('티맵 보행자')
    expect(tmapHits).toBeGreaterThan(tmapBefore)

    // 무료 도보(OSM routed-foot)로 바꾸면 그쪽으로 다시 계산한다.
    const select = document.querySelector('#set-route-engine') as HTMLSelectElement
    const footBefore = footHits
    select.value = 'osm'
    document.querySelector('#settings-form')!.dispatchEvent(new Event('submit', { cancelable: true }))
    await new Promise((r) => setTimeout(r, 700))
    expect(text('#search-note')).toContain('무료 도보')
    expect(text('#search-note')).not.toContain('해외')
    expect(footHits).toBeGreaterThan(footBefore)

    // 티맵이 한도를 넘어도(ok:false) 무료 도보로 안내를 이어 가고 그 이유를 남긴다.
    tmapDown = true
    const fallbackBefore = footHits
    select.value = 'tmap'
    document.querySelector('#settings-form')!.dispatchEvent(new Event('submit', { cancelable: true }))
    await new Promise((r) => setTimeout(r, 700))
    expect(text('#search-note')).toContain('무료 도보')
    expect(text('#search-note')).toContain('한도')
    expect(footHits).toBeGreaterThan(fallbackBefore)
    tmapDown = false
  }, 25_000)
})
