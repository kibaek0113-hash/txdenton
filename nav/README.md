# Even Navi (이븐 내비) 1.1.4

Even Realities G2 안경에서 쓰는 길안내 앱입니다. 목적지를 검색해 경로를 만들면 안경의 세 글자 칸 HUD와 200×144 그림 칸의 큰 방향 화살표로 다음 회전을 안내하고, 필요한 순간 이어폰으로 읽어 줍니다.

- 앱: <https://kibaek0113-hash.github.io/txdenton/nav/>
- 설치 파일: <https://kibaek0113-hash.github.io/txdenton/nav/even-navi.ehpk>
- 패키지 ID: `com.gyeongmindamu.evennavi`

## 하는 일

- **목적지 검색** — Photon·Nominatim과 중계(`?action=place`)의 국내 상호 검색을 함께 사용합니다. 최근 목적지·즐겨찾기 네 자리를 저장합니다.
- **도보·차량 경로**
  - 도보 기본은 **티맵 보행자**(`?action=walk` 중계, 키는 서버에만)입니다. 한국의 골목·육교·계단·횡단보도를 압니다.
  - **무료 도보**(`routing.openstreetmap.de/routed-foot`)는 키가 필요 없고 해외에서도 됩니다. 티맵이 한도 초과·오류·해외 좌표일 때는 무료 도보로 자동 전환합니다.
  - 차량은 OSRM 경로를 사용합니다.
- **안경 HUD** — 목적지·남은 거리/시간, 다음 회전·도로명, 그다음 회전과 조작 안내. 그림 칸에는 다음 회전 방향을 큰 화살표(직진·좌·우·살짝·유턴·도착)로 보냅니다.
- **실시간 위치** — 폰 GPS와 MacroDroid가 중계에 밀어 넣은 위치를 함께 봅니다. 중계는 4초마다 읽고, 화면이 다시 켜지거나(`visibilitychange`) Even 앱이 앞으로 오면(`foregroundEnter`) `pollRelayNow()`로 즉시 한 번 더 읽습니다.
- **이어폰 안내** — 회전 120m 전(차량 400m 전)에 안내 문장을 폰 음성 또는 MacroDroid 웹훅으로 읽어 줍니다.
- **구간 진행** — GPS 좌표가 회전 반경에 들어오거나 회전점을 지나치면 다음 구간으로 넘어갑니다. 진행 index는 단조 증가해 좌표가 흔들려도 이전 구간으로 역행하지 않습니다.

## 1.1.4 변경점

1. **중계 위치 확인 간격 단축** — `RELAY_POLL_MS`를 12초에서 **4초**로 줄이고 `GPS_FRESH_SKIP_MS`도 4초로 맞췄습니다.
2. **화면·앱 복귀 시 즉시 갱신** — 안드로이드 Even Hub 웹뷰의 백그라운드 지연(`setInterval` 밀림)을 피하도록 `visibilitychange`에서 `!document.hidden`일 때, 그리고 `foregroundEnter`에서 `pollRelayNow()`와 `requestGpsNow()`를 바로 실행합니다.
3. **남은 거리 계산 수정** — OSRM과 티맵(중계) 모두 `steps[i].distance`는 `steps[i].location → steps[i+1].location` 구간입니다. `remaining()`이 이 의미에 맞게 `steps[index+1].distance`부터 더하도록 고쳤습니다. 예전에는 그 구간을 빼먹어 구간이 넘어갈 때 남은 거리가 340m→730m처럼 튀었습니다.
4. **구간 진행 안정화 검증** — GPS·중계 좌표가 이전 구간으로 튀어도 `advance()`의 index가 내려가지 않는다는 테스트를 추가했습니다.

## 위치·개인정보

- 위치 좌표는 앱을 안내하는 데만 쓰며 이 앱이 별도 서버로 보내지 않습니다.
- `?action=location` 중계 조회에는 사용자가 설정에 넣은 24자리 토큰이 쓰이고, 중계 위치는 하루가 지나면 없는 것으로 봅니다.
- 티맵 앱 키(`TMAP_APP_KEY`)는 Vercel 환경변수에만 있고 안경 앱 코드에는 들어가지 않습니다.

## 개발·시험·패키징

```bash
cd txdenton-work/nav
npm test
npm run build
```

패키징(예):

```bash
rm -rf nav/.pack && mkdir -p nav/.pack && cp -r nav/dist/. nav/.pack/
npx --yes @evenrealities/evenhub-cli@0.3.1 pack nav/app.json nav/.pack -o nav/even-navi.ehpk
rm -rf nav/.pack
```

배포는 `main`(소스)과 `gh-pages`의 `nav/` 폴더만 갱신합니다. `gh-pages`의 다른 앱 폴더(`guide/`, `ai/`, `news/`, `transit/`)는 유지합니다.

```bash
# 확인
curl -sI 'https://kibaek0113-hash.github.io/txdenton/nav/even-navi.ehpk?v=114'
shasum -a 256 nav/even-navi.ehpk
```

## 소스 구조

| 파일 | 역할 |
| --- | --- |
| `src/location.ts` | GPS + 중계 위치 감시자, 4초 폴링, `pollRelayNow()`·`requestGpsNow()` |
| `src/route.ts` | OSRM·티맵 경로 파싱, `advance()`, `remaining()` |
| `src/main.ts` | 앱 상태·위치 갱신·화면/안경 복귀 처리·경로 선택 |
| `src/ui.ts`, `src/styles.css` | 폰 화면·안경 미리보기 |
| `src/glasses.ts`, `src/hud.ts`, `src/lens.ts`, `src/minimap*.ts` | Even Hub SDK HUD·그림 칸 |
| `src/geocode.ts`, `src/settings.ts`, `src/storage.ts`, `src/tts.ts`, `src/webhook.ts` | 검색·설정·저장·음성 |
| `tests/` | Vitest 단위·UI 흐름 테스트 |
