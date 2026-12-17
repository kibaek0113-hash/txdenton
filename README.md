# txdenton · 이븐 G2 앱 다섯 개

이븐 리얼리티즈(Even Realities) **G2 안경**에서 쓰는 앱 다섯 개를 한 저장소에 담았습니다.
다섯 다 GitHub Pages에서 바로 열리고, `.ehpk` 설치 파일을 내려받아 Even 앱에 넣을 수 있습니다.

| 앱 | 하는 일 | 앱 주소 | 설치 파일 |
| --- | --- | --- | --- |
| **AI Lens Guide** (AI 카메라 도슨트) | 사진을 찍으면 렌즈에 요약, 이어폰에 해설 — 작품·명소·상품·문제·문서 | <https://kibaek0113-hash.github.io/txdenton/guide/> | <https://kibaek0113-hash.github.io/txdenton/guide/ai-lens-guide.ehpk> |
| **Even AI Voice** (올인원 비서, **1.4.9**) | 안경 다리를 톡 누르고 물으면 렌즈에 짧은 답, 이어폰으로 읽어 줌. 첫 화면에서 안경테 쓸기로 다섯 탭을 골라 톡으로 열기(1.3.1) · 1.3.0에서 번역 앱(VN Only Trans)을 통합 · **1.4.0에서 안경 홈 대시보드 위젯**(주식·날씨·환율, 앱을 열지 않아도 보임) · **1.4.3에서 다낭 고정 제거 — 대쉬보드 날씨·비서 프롬프트·시각·사진·소리가 지금 있는 곳과 기기 시간대를 따름** · **1.4.4 연속 대화 — 답이 끝나면 마이크가 저절로 다시 열려 톡 없이 대화가 이어짐(두 번 톡: 멈춤)** · **1.4.6 대쉬보드 왼쪽 칸 맞춤 — 시간·날짜(양력·음력)·날씨 상세(체감·비·미세먼지)·안경·폰 배터리·환율·세계 시계·메모·D-Day를 설정에서 체크해 고르고, 카드는 여덟 줄에 맞춰 줄이거나 떨군다** · **1.4.7 사진 해설 속도 — 사진 요청의 추론을 꺼서(`thinkingBudget: 0`) 20~30초 대기를 없애고, 실시간 대화(Gemini 4 Live) 목소리를 여성·남성 6종에서 고른다** · **1.4.8 실시간 대화 연결 수정 — 목소리 설정(`speechConfig`)을 `generationConfig` 안으로 옮겨 1007 거절로 계속 실패하던 Gemini 4 Live 연결을 고치고, 거절되면 서버가 보낸 이유를 폰에 함께 보여 준다** · **1.4.9 실시간 음성 모델 전환 — 2026-12-16 공개된 정식 GA `gemini-live-1`로 바꾸고 표시 이름을 Gemini Live로 정리** | <https://kibaek0113-hash.github.io/txdenton/ai/> | <https://kibaek0113-hash.github.io/txdenton/ai/even-ai-voice.ehpk> |
| ↳ 🎙️ **비서** 탭 | 대화·날씨·맛집·환율·주식 대쉬보드·**내 종목 시세 답변(1.2.3)**·알림·길찾기·Gemini Live(1.1.4) | — | — |
| ↳ 📷 **사진** 탭 | “이거 뭐야” 하면 사진 중계 대기가 자동으로 켜지고, 사진이 오면 그 질문으로 해설·번역 · 카메라 앱이 앱을 꺼도 사진·질문을 되살림(1.2.4) | — | — |
| ↳ 🌐 **통역** 탭 | “통역”·“통역 열어줘”로 시작, 또는 첫 화면에서 쓸어 고르고 톡(1.3.1) — 상대 말을 안경에 원문+한국어 자막으로(베트남어 기본, 27개 언어 · Groq/Deepgram/Gemini 4 Live · 대화/방송 · 원화 환산 · 두 번 톡이나 “그만”으로 종료) | — | — |
| ↳ 📰 **뉴스** 탭 | 중계 서버의 `action=news`로 주요 속보·경제·IT·사회 헤드라인 5개 → 안경 표시·톡으로 분류 전환·이어폰 낭독 | — | — |
| ↳ 🎵 **소리** 탭 | 주변 음악·외국어를 6초 듣고 Gemini 오디오(없으면 Groq Whisper)로 곡명·언어·뜻 | — | — |
| ↳ 📊 **홈 위젯** (1.4.0) | 안경 홈 대시보드 자리에 카드(삼전·HLB·엔비디아·날씨+환율)와 펼친 뷰(코스피·습도·오늘 기온·달러) — 앱을 열지 않아도 5분마다 새로 | Even 앱 → Even Hub → 앱 → **대시보드에 추가** | — |
| **Even News** (한국어 뉴스) | 안경에 오늘의 헤드라인 5줄 — 쓸기로 고르고 톡으로 열면 제목+핵심 3줄, 두 번 톡이면 읽어 줌 | <https://kibaek0113-hash.github.io/txdenton/news/> | <https://kibaek0113-hash.github.io/txdenton/news/even-news.ehpk> |
| **Even Navi** (길안내, **1.1.4**) | 목적지를 고르면 안경 세 칸 HUD(목적지·남은 거리 / 거리·회전·도로명 / 그다음 회전·조작)와 **그림 칸(200×144)의 큰 방향 화살표**(직진·좌회전·우회전·유턴·도착, 다음 구간이나 미리보기가 바뀌면 바로 바뀜) — 도보·차량, 구간 자동 전환, 회전 120m 전 이어폰 안내, 즐겨찾기·최근. **1.1.3은 도보 경로 엔진을 둘로 나눠 설정에서 고르게 한다 — 기본 `티맵 보행자`(한국 길·골목·육교·계단, 중계 `?action=walk`를 거치고 키는 서버에만)와 `무료 도보`(OSM `routing.openstreetmap.de/routed-foot`, 키 없음·해외). 공개 데모 서버(`router.project-osrm.org`)의 foot 이 차도망이라 1.4km 유턴 우회로를 내던 문제를 이걸로 바꿨고, 티맵이 하루 1,000건을 넘거나 키가 없거나 길을 못 찾으면, 그리고 해외 좌표면 티맵을 부르지 않고 무료 도보로 저절로 넘어가 안내를 이어 간다(그 이유를 경로 줄에 남긴다). 걷는 중에 엔진을 바꾸면 즉시 다시 계산해 안내를 계속한다. **1.1.4는 실시간 위치·거리 갱신을 고친다 — 중계 위치를 12초에서 4초마다 읽고, 화면이 켜지거나 앱으로 돌아오면(visibilitychange·foregroundEnter) 밀린 타이머를 기다리지 않고 즉시 한 번 읽는다. 남은 거리 계산에서 다음 회전 뒤 구간 길이(`steps[index+1].distance`)를 빠뜨려 구간이 넘어갈 때 340m→730m처럼 거리가 튀던 버그를 고쳤고, GPS 좌표가 흔들려도 이미 지난 구간으로 역행하지 않음을 테스트로 고정했다.** 1.1.2의 큰 방향 화살표(미니 지도·ASCII 아이콘 제거, BLE 부담↓)와 1.1.1의 국내 동네 가게 이름 검색은 그대로** | <https://kibaek0113-hash.github.io/txdenton/nav/> | <https://kibaek0113-hash.github.io/txdenton/nav/even-navi.ehpk> |
| **Even Transit** (한국 버스·지하철 도착, **1.0.1**) | 즐겨찾기 정류장·역의 실시간 도착을 안경 세 칸 HUD에(이름·갱신 시각 / 도착 4줄 / 조작) — 쓸기로 정류장 넘기기, 톡으로 새로고침, 두 번 톡으로 자동 갱신(20·25·30초). 서울 버스·수도권 지하철·지방 버스 모두 **키 없이**. **1.0.1에서 지방 정류소의 도시 코드를 ID 앞 세 글자에서 알아내(광주 KJB=24) 도착이 빈손으로 돌아오지 않고, 같은 자리 GTFS 사본은 TAGO 쪽만 남기며, 안경 화면 미리보기가 Even 앱 안에서도 채워진다** | <https://kibaek0113-hash.github.io/txdenton/transit/> | <https://kibaek0113-hash.github.io/txdenton/transit/even-transit.ehpk> |

입구 페이지: <https://kibaek0113-hash.github.io/txdenton/>

## 저장소 구조

```
guide/                  AI Lens Guide 소스 (Vite + TypeScript, Even Hub SDK 0.0.16)
  app.json              패키지 ID com.gyeongmindamu.ailensguide
  src/  tests/  index.html  vite.config.ts
ai/                     Even AI Voice 소스
  app.json              패키지 ID com.gyeongmindamu.evenaivoice
  public/widget/        안경 홈 대시보드 위젯(manifest.json · layout.json, 1.4.0)
  src/  tests/  index.html  vite.config.ts
news/                   Even News 소스 (1.0.0)
  app.json              패키지 ID com.gyeongmindamu.evennews
  src/  tests/  index.html  vite.config.ts
nav/                    Even Navi 소스 (1.1.4)
  app.json              패키지 ID com.gyeongmindamu.evennavi
  src/  tests/  index.html  vite.config.ts
transit/                Even Transit 소스 (1.0.1)
  app.json              패키지 ID com.gyeongmindamu.eventransit
  src/  tests/  index.html  vite.config.ts
site/index.html         Pages 첫 페이지(다섯 앱으로 가는 카드)
scripts/deploy-pages.sh 다섯 앱을 빌드·패키징해 main 과 gh-pages 로 배포
```

`main` 에는 소스만 둡니다. `gh-pages` 에는 빌드 결과와 `.ehpk` 가 앱별 폴더로 들어갑니다.

```
gh-pages
  index.html            네 앱으로 가는 첫 페이지
  .nojekyll
  guide/                dist/* + ai-lens-guide.ehpk
  ai/                   dist/* + even-ai-voice.ehpk
  news/                 dist/* + even-news.ehpk
  nav/                  dist/* + even-navi.ehpk
```

## 배포

세 앱 모두 `base: './'` 로 빌드하므로 `/txdenton/guide/`, `/txdenton/ai/`, `/txdenton/news/`, `/txdenton/nav/` 같은 하위 경로에서
그대로 동작합니다. `.ehpk` 도 상대 경로라 하위 폴더에서 문제없이 열립니다.

```bash
npm install --prefix guide && npm install --prefix ai   # 처음 한 번
./scripts/deploy-pages.sh                     # 테스트 → 빌드 → .ehpk → source push → gh-pages push → HTTP 200 확인
```

스크립트는 ① 두 앱에서 `npm test`·`npm run build` 를 돌리고, ② 깨끗한 `dist` 사본으로
`.ehpk` 를 새로 만들고, ③ 소스를 `main` 에, 빌드 결과와 `.ehpk` 를 `gh-pages` 의
`guide/`·`ai/` 에 올린 뒤, ④ 네 주소가 200 인지, 그리고 Pages 캐시가 옛 빌드를 물고 있지
않은지(새 스크립트 파일 이름이 실제로 보이는지) 확인합니다.

## 설치 (Even 앱)

1. 위 앱 주소를 폰에서 엽니다.
2. `설치 파일`(.ehpk)을 내려받습니다.
3. Even 앱에서 내려받은 `.ehpk` 를 열거나, 앱이 안내하는 방식으로 설치합니다.
4. 처음 한 번 API 키(Groq 또는 Gemini)를 앱 설정에 넣습니다. 키는 기기 안에만 저장됩니다.

## 중계 서버 (선택 · Vercel)

안경 앱만으로는 폰 카메라로 찍은 사진을 받을 수 없습니다. `api/relay.js` 는 그 사이를 잇는
**작은 무료 중계 서버**로, [Vercel](https://vercel.com/new)에 이 저장소를 그대로 올리면 바로 뜹니다
(npm 패키지 없음 · 빌드 없음 · 카드 등록 없음).

1. <https://vercel.com/new> → `kibaek0113-hash/txdenton` 선택 → **Deploy** (설정 그대로)
2. 주소 확인: `https://<프로젝트>.vercel.app/api/relay?action=health`
3. (권장) 프로젝트 → **Storage** → **Upstash Redis**(무료) 연결 → 환경변수가 자동으로 들어가
   여러 인스턴스에서도 상태가 유지됩니다. 연결 전에는 메모리 + `/tmp` 에만 저장되어
   서버리스 인스턴스가 바뀌면(콜드 스타트) 대기·사진이 사라질 수 있습니다.

인식하는 환경변수(둘 중 아무거나): `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN`,
`KV_REST_API_URL` + `KV_REST_API_TOKEN`.

### API

`token` 은 6자 이상 아무 문자열. `?token=` 또는 `X-Relay-Token` 헤더로 보냅니다(토큰마다 상태 분리).

| 요청 | 하는 일 | 응답 |
| --- | --- | --- |
| `GET ?action=health` | 상태 확인 | `{ ok, service, kv }` |
| `POST ?action=arm&seconds=120` | 사진 대기 창 열기(기본 120초, 최대 900초) | `{ ok, armed:1, expiresAt }` |
| `GET ?action=poll` | 대기 중이면 `1`, 아니면 `0` (본문 그대로) | `text/plain` `"1"` / `"0"` |
| `GET ?action=poll&format=json` | 위 상태를 JSON 으로 | `{ armed, hasPhoto, expiresAt }` |
| `POST ?action=photo` | 사진 올리기 — `image/*` 원본, `{ imageBase64 }`, `multipart/form-data` 모두 가능 (4MB까지, 180초 보관) | `{ ok, size }` |
| `GET ?action=photo&consume=1` | 사진 받고 지우기 | `{ ok, hasPhoto, dataUrl, createdAt }` |
| `GET ?action=photo&raw=1` | 사진을 바이트 그대로 (`<img src>` 에 바로) | `image/jpeg` |
| `POST ?action=disarm` | 대기 창 닫기 | `{ ok, armed:0 }` |
| `GET/POST ?action=location&lat=&lon=` | 마지막 위치 저장 (`label`, `accuracy` 선택, 24시간 보관) | `{ ok, lat, lon, updatedAt }` |
| `GET ?action=location` | 저장된 위치 읽기 | `{ ok, hasLocation, lat, lon, label, updatedAt, ageMs }` |
| `GET ?action=quote&symbols=…` | 시세·환율 (60초 캐시, 기본 4종목) | `{ ok, quotes, fx }` |
| `POST ?action=notify&token=…` | 안경에 띄울 알림 (JSON·form·평문, 120초 보관) | `{ ok, id, queued }` |
| `GET ?action=notify_poll&token=…` | 가장 오래된 알림 하나 (받으면 지워짐) | `{ ok, notification }` |
| `GET ?action=news&cat=top\|economy\|tech\|society` | 구글 뉴스 한국판 RSS → JSON (5분 캐시, token 불필요, `limit` 1~20) | `{ ok, cat, label, items[{ title, source, publishedAt, link, summary, related }] }` |
| `GET ?action=place&q=티파라치&lat=&lon=` | 국내 상호·주소 찾기 — 카카오맵 지도 화면이 쓰는 검색을 중계가 대신 부른다 (무료·키 없음, 10분 캐시, token 불필요, `limit` 1~20) | `{ ok, query, count, places[{ name, address, roadAddress, jibunAddress, lat, lon, kind, category, tel, distance }] }` |
| `GET ?action=walk&startLat=&startLng=&endLat=&endLng=` | 티맵 보행자 경로 — 키(`TMAP_APP_KEY`)는 이 서버 환경변수에만 있고 안경 앱에는 없다 (1분 캐시, token 불필요, 하루 1,000건 무료). 티맵이 `startName`·`endName` 을 필수로 받으므로 이름을 비우면 중계가 `출발지`·`도착지`를 채워 보낸다(1.6.1) | `{ ok, provider:'tmap', totalDistance, totalTime, steps[{ turnType, description, name, distance, time, lat, lon }], geometry[[lng,lat]] }` — 한도·키 문제면 `{ ok:false, error:'tmap_quota'\|'tmap_not_configured', message }` |
| `GET ?action=widget` | 안경 홈 대시보드 위젯이 5분마다 읽는 줄 (token 불필요, 시세 60초·날씨 10분 캐시) | `{ ok, cardLine1..4, expLine1..8, partial }` |

대기 상태가 아닐 때 올리면 `409 not_armed` — MacroDroid 흐름을 건너뛰고 시험할 때만 `&force=1`.
사진을 올리면 대기 창은 자동으로 닫힙니다.

```bash
RELAY=https://<프로젝트>.vercel.app/api/relay
T=my-secret-token

curl -s "$RELAY?action=health"
curl -s -X POST "$RELAY?action=arm&token=$T&seconds=120"
curl -s "$RELAY?action=poll&token=$T"                       # 1
curl -s -X POST "$RELAY?action=photo&token=$T" \
  -H 'Content-Type: image/jpeg' --data-binary @shot.jpg     # 사진 올리기
curl -s "$RELAY?action=photo&token=$T&consume=1"            # dataUrl 로 받기

# 위치 (1.1.2): MacroDroid 가 보내는 한 줄. 좌표 없이 부르면 저장된 위치를 읽는다.
curl -s "$RELAY?action=location&token=$T&lat=16.0544&lon=108.2472"
curl -s "$RELAY?action=location&token=$T"
```

MacroDroid 쪽은 `HTTP 요청` 으로 위 주소를 그대로 쓰면 됩니다 — 폴링 응답이 `1` 인지 비교해
카메라를 띄우고, 찍힌 파일을 `POST ?action=photo` 로 올리는 식입니다.

자체 점검: `node scripts/test-relay.mjs` (KV 없이/KV 있을 때 두 경로 모두 확인).

> 받을 때 JSON 은 응답 본문 한도(Vercel 4.5MB) 때문에 `dataUrl` 이 커집니다. 사진은 3MB 이하로
> 찍거나, 클수록 `&raw=1` 로 받는 편이 안전합니다.

## Even News 1.0.0 (한국어 뉴스)

안경으로 오늘 뉴스만 훑는 앱입니다. 카테고리는 **주요 속보 · 경제·증시 · IT·테크 · 사회** 네 개(베트남 없음).

| 조작 | 목록 화면 | 기사 화면 |
| --- | --- | --- |
| 안경테 쓸기 (`SCROLL_TOP/BOTTOM_EVENT`) | 이전 / 다음 헤드라인(1~5) | 안경이 본문을 스크롤, 끝에서 이전 / 다음 기사 |
| 한 번 톡 (`CLICK_EVENT`) | 고른 기사 열기 | 목록으로 |
| 두 번 톡 (`DOUBLE_CLICK_EVENT`) | 고른 기사 읽기 | 제목+3줄 읽기 · 읽는 중이면 `__STOP__` |

**왜 목록은 OS 목록 컴포넌트인가.** 안경 펌웨어는 TextContainer 의 내용이 컨테이너보다 길 때만 스스로
스크롤하고 `SCROLL_*` 이벤트를 보냅니다. 5줄짜리 목록은 한 화면에 다 들어가므로 텍스트로는 쓸기 이벤트를
받을 수 없습니다. 그래서 목록은 `ListContainerProperty`(OS 목록)로 그립니다 — 쓸기 이동과 선택 테두리,
`currentSelectItemIndex` 를 OS 가 책임집니다. 안경에는 글자로 `▶` 를 넣지 않고 **상태줄의 `▶2/5` + OS 선택
테두리**로 지금 고른 줄을 보여 줍니다(목록을 다시 그리면 OS 선택이 첫 줄로 돌아가므로, 글자로 표시하면
오히려 틀린 줄을 가리키게 됩니다). 폰 미리보기에서는 `▶` 와 테두리를 함께 그립니다. 목록이 비어 있으면
불러오는 중/실패를 같은 목록 자리에 한 줄로 띄웁니다.

**3줄 요약의 출처.** 구글 뉴스 RSS 에는 기사 본문이 없습니다. 대신 같은 사건을 다룬 다른 매체 헤드라인
2~4개가 `description` 안에 들어 있어, 그중 3개가 그대로 "핵심 3줄"이 됩니다. IT·테크처럼 토픽 피드가 관련
목록을 주지 않는 경우에는 중계가 제목의 낱말로 **구글 뉴스 검색**을 한 번 해서 다른 매체 헤드라인을 찾고,
낱말이 두 개 이상 겹치는 것만(동사·조사는 빼고) 3줄로 씁니다 — `"경쟁"`, `"불붙었다"` 만 겹치는 엉뚱한
기사는 버립니다. 그래도 못 찾으면 지어내지 않고 "관련 보도를 받지 못했습니다" 를 적고 원문을 폰에서
열게 합니다. Groq/Gemini 키를 넣으면 그 3줄을 AI가 한 번 더 다듬습니다(없는 사실 금지 프롬프트). 키가
없어도 모든 화면이 그대로 동작합니다.

**기사 본문 길이.** 제목·3줄·출처·안내를 붙여 한 덩어리로 보내되 `LENS_TEXT_MAX = 950` 자로 자릅니다
(SDK 한도 1000/2000). 짧은 기사도 한 화면을 넘기도록 관련 헤드라인과 안내 줄을 함께 넣습니다.

```bash
# 중계 뉴스 한 판 (token 없음)
curl -s "https://txdenton.vercel.app/api/relay?action=news&cat=economy" | head -c 600
```

## Even Transit 1.0.1 (한국 버스·지하철 도착)

즐겨찾기한 **정류장·역**의 실시간 도착을 안경 세 칸에 띄웁니다. 앱은 원천을 직접 부르지 않고
이 저장소의 중계(`?action=transit`)만 부릅니다 — 원천 셋 다 CORS 를 열어 주지 않아 WebView 에서는
막히기 때문입니다. **셋 다 무료이고 인증키가 없습니다.**

| 무엇 | 어디서 | 비고 |
| --- | --- | --- |
| 서울 버스 | `m.bus.go.kr` 모바일 — `getStationByUid.bms`(정류소 도착) · `getStationByPos.bms`(근처 정류소·ARS 번호) | 정류소의 모든 노선, 노선마다 다음 버스 한 줄, 남은 정거장 |
| 수도권 지하철 | 서울 열린데이터광장 `realtimeStationArrival` (k-skill 프록시 경유) | 역 이름으로 바로, 호선·행선지·도착 문구·지금 지나는 역 |
| 지방 버스 | TAGO (daero GTFS 색인 경유) | 부산·대구·광주 등 실시간 BIS 도시. 없는 도시는 그 사실을 적음 |
| 정류소·역 검색·내 주변 | daero GTFS 색인(전국 22만 정류소) | 검색은 이름 부분일치, “내 주변”은 서울 정류소에 좌표·ARS 까지 |

**1.0.1 에서 고친 것 — 지방 정류소의 도시 코드**

- TAGO 도시 코드는 **시·군 단위**입니다(광주 24, 수원 31010). 시·도 단위(경기 31)로 물으면 TAGO 가
  조용히 빈 답을 주기 때문에, 중계가 정류소 ID 앞 세 글자(`KJB` · `CWB` · `PHB` …)에서 도시를
  알아내고, 한 접두어를 여러 시·군이 같이 쓰면(경기 `GGB`, 충남·전북·경북 일부 `TSB`) 좌표에서
  가까운 도시부터 최대 세 곳까지 물어 답이 오는 곳을 씁니다. 표는 공공데이터포털
  「전국 버스정류장 위치정보」(2024-10-28 판)의 정류장번호·도시코드를 그대로 옮겼습니다.
- `BS_3651_510560` 같은 **GTFS 피드 ID** 만 있는 정류소는 이름·좌표로 실시간을 주는 `BS_TAGO_` 정류소를
  찾아 붙입니다(광주역(동) → `KJB90`). 예전에는 `missing_stop` 으로 끝났습니다.
- 색인에 같은 자리·같은 이름으로 겹쳐 있는 사본(`BS_3651_` · `BS_KOTI_HWA_`)은 실시간을 주는
  `BS_TAGO_` 쪽만 남겨, 안경 목록에 같은 이름이 세 줄로 차지 않습니다.
- **안경 화면 미리보기**가 Even 앱 안(WebView)에서도 안경에 보낸 화면으로 채워집니다.


**설계에서 지킨 것**

- **ARS 번호는 한 번만 찾는다.** 정류소 ID(`BS_1100_127000077` 의 뒤 9자리)로 `getStationByPos` 를
  한 번 불러 ARS 번호를 얻으면, 그 값을 즐겨찾기에 저장해 다음부터는 곧바로 묻습니다. ARS 번호는
  다른 도시에서 다시 쓰이므로 **응답에서 정류소 ID 가 같은 줄만** 남깁니다(구리역 22339 같은 줄이
  강남역 8번출구에 섞여 오던 문제).
- **15초 캐시.** 자동 갱신이 20~30초라 같은 정류소를 다시 묻는 일이 잦습니다. 중계가 15초 동안
  같은 답을 돌려주고, 원천이 잠깐 죽으면 10분까지 지난 값을 `stale` 로 표시해 보여 줍니다.
- **모르는 것은 모른다고.** 도착 예정이 없으면 “지금 도착 예정인 버스가 없습니다”, 수도권 밖 역이면
  “수도권 지하철만 지원”, 서울 밖 실시간이 없는 도시면 그 사실을 안경 가운데 칸에 그대로 적습니다.
- **안경 글자는 글자만.** 이모지·화살표는 지우고(`lens.ts`), 4줄·폭 568px 에 맞춰 자릅니다.

| 조작 | 하는 일 |
| --- | --- |
| 안경테 쓸기 | 다음 / 이전 즐겨찾기 정류장(1/4 → 2/4) |
| 한 번 톡 | 지금 정류장 도착을 바로 새로고침 |
| 두 번 톡 | 자동 갱신 20 → 25 → 30초 → 끔 |

**선택: 내 TAGO 키.** 공공데이터포털에서 TAGO 인증키를 받아 설정에 넣으면, 서울 밖 버스를 중계의
daero 대신 `apis.data.go.kr` 에 그 키로 직접 묻습니다. 비워 두면 중계가 대신 읽습니다(기본 동작).

```bash
# 정류소·역 검색
curl -s --get "https://txdenton.vercel.app/api/relay" \
  --data-urlencode 'action=transit' --data-urlencode 'op=search' --data-urlencode 'q=강남역' | head -c 400

# 서울 버스 도착 (ARS 번호 + 정류소 ID)
curl -s "https://txdenton.vercel.app/api/relay?action=transit&op=arrive&kind=bus&arsId=22339&stId=121000262" | head -c 400

# 수도권 지하철 도착 (역 이름)
curl -s --get "https://txdenton.vercel.app/api/relay" \
  --data-urlencode 'action=transit' --data-urlencode 'op=arrive' \
  --data-urlencode 'kind=subway' --data-urlencode 'station=강남' | head -c 400

# 내 주변 (위도·경도)
curl -s "https://txdenton.vercel.app/api/relay?action=transit&op=near&lat=37.4979&lon=127.0276&radius=500" | head -c 400

# 지방 버스 도착 — cityCode 없이 ID 만으로 (광주 KJB116 = 24)
curl -s "https://txdenton.vercel.app/api/relay?action=transit&op=arrive&kind=bus&id=BS_TAGO_KJB116" | head -c 400
```

## 개인정보

- **AI Lens Guide** — 사진은 해설을 만들기 위해 Groq 또는 Gemini 로만 전송됩니다.
- **Even AI Voice** — 녹음한 질문은 Groq 또는 Deepgram 으로, 질문과 최근 대화는 Groq 또는
  Gemini 로만 전송됩니다. 날씨 질문은 말한 도시 이름만 무료 Open-Meteo 로 갑니다(키·계정 없음).
  Gemini Live 모드(1.1.4)에서는 말소리가 녹음 파일로 남지 않고 생성형 언어 API 의 WebSocket 으로
  바로 흘러가며, 앱은 그 소리를 저장하지 않습니다.
  1.2.0의 **사진** 탭은 찍은 사진을 중계 서버의 방(토큰으로만 열림, 180초 보관)에 잠깐 두었다가 받아
  1280px JPEG로 줄여 Gemini 또는 Groq 에 한 번만 보내 해설을 받고, 사진 자체를 기기에 저장하지 않습니다.
  **소리** 탭의 6초 WAV도 Gemini 또는 Groq 에 한 번만 가고 기기에 남지 않습니다. **뉴스** 탭은 공개
  헤드라인만 중계 서버에서 받으며(토큰 불필요, 읽은 기록 없음) 어떤 계정 데이터도 보내지 않습니다.
- **Even News** — 헤드라인은 이 저장소의 중계 서버(`action=news`, 공개 기사만)를 거쳐 구글 뉴스에서
  옵니다. 중계가 응답하지 않으면 앱이 공개 CORS 프록시로 같은 피드를 한 번 더 받아옵니다. AI 요약 키를
  넣었을 때만 제목과 관련 헤드라인이 Groq 또는 Gemini 로 가고, 읽기는 MacroDroid 웹훅(직접 넣은 주소)으로만
  나갑니다. 무엇을 골랐는지·무엇을 읽었는지는 어디에도 저장하지 않습니다(카테고리·키는 기기 안에만).
- **Even Transit** — 즐겨찾기(정류소 ID·ARS 번호·이름표)와 설정만 기기에 남습니다. 위치는 “내 주변”을
  누를 때 그때그때 쓰고 저장하지 않으며, 중계로 보내는 것은 정류소 ID·좌표·역 이름뿐입니다(누가 어디
  사는지 남기지 않음). 공공데이터포털 TAGO 키를 넣으면 그 키는 기기 안에만 있고, 그 키로 물을 때만
  중계를 거쳐 `apis.data.go.kr` 로 갑니다.
- 다섯 앱 모두 다른 곳으로 보내거나 저장하지 않고, API 키는 기기 로컬 저장소에만 있습니다.
