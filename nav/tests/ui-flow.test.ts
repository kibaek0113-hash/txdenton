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

const OSRM = {
  code: 'Ok',
  routes: [
    {
      distance: 2400,
      duration: 400,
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

beforeAll(async () => {
  const html = readFileSync(resolve(__dirname, '../index.html'), 'utf8')
  const body = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>'))
  document.body.innerHTML = body

  // 위치: 다낭 미케비치 근처
  const position = { coords: { latitude: DA_NANG.lat, longitude: DA_NANG.lon, accuracy: 15 } }
  Object.defineProperty(navigator, 'geolocation', {
    configurable: true,
    value: {
      getCurrentPosition: (ok: (p: unknown) => void) => ok(position),
      watchPosition: (ok: (p: unknown) => void) => {
        ok(position)
        return 1
      },
      clearWatch: () => undefined,
    },
  })

  // 검색·경로: 가짜 응답
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.includes('photon.komoot.io')) return jsonResponse(PHOTON)
    if (url.includes('nominatim.openstreetmap.org')) return jsonResponse([])
    if (url.includes('router.project-osrm.org')) return jsonResponse(OSRM)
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
    expect(document.querySelectorAll('#map-links a').length).toBe(3)
  }, 15_000)

  it('안경에 첫 구간이 뜬다', () => {
    const center = text('#lens-preview .lens-center')
    expect(center).toContain('<<<')
    expect(center).toContain('좌회전')
    expect(center).toContain('Nguyen Van Linh')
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
})
