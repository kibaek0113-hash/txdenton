# Even AI Voice × FastTrack Radar (공용 통합판 1.0.1)

Even G2 스마트 안경 + R1 링을 위한 **공용 올인원 여행·비서 앱**입니다.
개인 API 키나 MacroDroid 없이 설치 직후부터 **공항·뉴스·날씨·환율**을 바로 쓰고,
무료 Google Gemini(또는 Groq) 키를 1분 안에 넣으면 **AI 대화·사진 해설**까지 켜집니다.

- 앱 주소: <https://kibaek0113-hash.github.io/txdenton/ai-public/>
- 설치 번들: <https://kibaek0113-hash.github.io/txdenton/ai-public/even-ai-public.ehpk>
- 패키지 ID: `com.fasttrackradar.evenaipublic`
- 지원 언어: 한국어 / English (폰 언어를 자동 감지, 상단 🌐 버튼으로 즉시 전환)
- Powered by [FastTrack Radar](https://www.fasttrackradar.com)

## 안경 화면 (576×288) — 네이티브 리스트 메뉴

홈·시설·맛집·뉴스/통역 메뉴는 Even Hub SDK의 **네이티브 리스트(`ListContainerProperty`)** 입니다(상단 1줄 상태 + 하단 리스트).
**위/아래 쓸기**는 안경 펌웨어가 선택 하이라이트와 스크롤을 직접 처리하므로 앱이 매번 다시 그리지 않아 즉시 반응하고,
**한 번 톡**(`listEvent` CLICK + `currentSelectItemIndex`)으로 지금 선택된 줄을 열고, **두 번 톡**으로 상위 메뉴로 돌아갑니다(홈에서는 앱 종료).

```
[비서] 공항 뉴스 통역 사진 소리 · 내 공항 · 인천공항 ICN
 1. AI 비서 (말로 묻기 · 공항 변경)      ← 펌웨어 선택 테두리
 2. 내 공항 (혼잡도·환율·날씨)
 3. 라운지 · 흡연실 · 길안내
 4. 근처 맛집 · 길찾기
 5. 실시간 뉴스 · 통역
```

1. **AI 비서** — 톡 하고 말로 질문. **“다낭공항 보여줘”, “나리타”, “DAD”**처럼 말하면 AI가 공항을 알아듣고
   즉시 그 공항으로 바꿔 공항 화면을 띄웁니다(모델 호출 없이 바로 전환). 키가 없으면 폰 공항 탭의 GPS/검색을 안내합니다.
2. **내 공항** — FastTrack Radar의 104개 공항 데이터. 입국/출국 혼잡도·피크·대기, 날씨, 실시간 환율,
   다음 도착 항공편, 라운지·흡연실·교통, 무료 입국신고·주의·긴급·영사 번호를 4페이지로 봅니다(톡: 다음 페이지, 두 번 톡: 메뉴).
   각 페이지는 한 줄 폭에 맞춰 **7줄 이내**로 정리해 펌웨어 스크롤로 화면이 밀리지 않습니다.
   `웹: 맛집·할인·마사지 보기 → fasttrackradar.com/airport/CODE` 줄이 폰의 본 사이트로 연결됩니다.
3. **라운지 · 흡연실 · 길안내** — 네이티브 리스트에서 `라운지 위치 / 흡연실 위치 / 공항→시내 교통 / 구글맵 열기`를 고르고,
   톡 하면 7줄 이내의 **터미널·층·게이트 도보 위치**(라운지: 이름·위치·운영시간·카드·샤워, 흡연실: 국제선/국내선 보안 후·일반 구역,
   교통: 택시·대중교통·픽업 시간·요금)를 보여 주고, `구글맵 열기`는 폰에서 구글맵 도보 길안내를 바로 엽니다.
4. **근처 맛집 · 길찾기** — 공항 도시의 현지 맛집 3곳(FastTrack Radar dining 데이터)을 네이티브 리스트로 고르고,
   톡 하면 폰에서 **구글맵 도보 길안내**가 열립니다. 한국어 모드에서는 **한국어 이름·대표메뉴·지역**(예: `1. 신포국제시장 · 월미만두 · 단팥죽 · 인천`)으로,
   English 모드에서는 영어로 보입니다. 길찾기에는 구글맵이 잘 아는 현지 이름을 그대로 씁니다.
5. **실시간 뉴스 · 통역** — `실시간 뉴스`(주요·경제·IT·사회) 또는 `통역`(27개 언어, 베트남어 기본)으로 들어갑니다.

답변이 안경에 떠 있을 때: 한 번 톡 = 또 묻기, 두 번 톡 = 답 접기(읽는 중이면 정지). 답변도 7줄 안으로 정리해 안경에서 밀림 없이 보여 주고, 전체 답은 폰에 있습니다.

폰의 **렌즈 미리보기**는 이 네이티브 리스트를 같은 모양(선택 줄 반전 하이라이트)으로 그리고, 휠·▲▼·**톡** 버튼이나 항목 클릭으로 안경의 쓸기/톡을 그대로 시험해 볼 수 있습니다.

## 폰 화면

| 탭 | 하는 일 | 필요한 것 |
| --- | --- | --- |
| 🎙️ 비서 | 말/글로 질문·AI 대화, 🎤 말로 질문·공항 찾기(Web Speech) | 무료 키(AI 대화만) |
| ✈️ 공항 | 📍 내 근처 공항(GPS) · 검색 · 혼잡도·날씨·환율·라운지·흡연실·교통·무료 입국신고 · **웹에서 맛집·할인·마사지 보기** | 없음 (바로 동작) |
| 📰 뉴스 | 주요·경제·IT·사회 헤드라인 | 없음 (바로 동작) |
| 🌐 통역 | 상대 말을 안경에 자막으로 | 무료 Groq 키 |
| 📷 사진 | 폰 카메라/앨범 사진 해설·번역 | 무료 키 |
| 🎵 소리 | 주변 음악·외국어 6초 듣기 | 무료 키 |
| ⚙️ 설정 | 키·모드·화면·고급(MacroDroid 백그라운드 자동화 접이식) | — |

- 소리 출력은 브라우저 기본 TTS(`speechSynthesis`), 사진 입력은 폰 카메라/앨범(`<input type="file" capture="environment">`)이 기본이라
  MacroDroid 없이 동작합니다. MacroDroid 자동화(백그라운드 알림·이어폰 웹훅)는 설정 하단 **고급: 백그라운드 자동화**로 접어 두었습니다.

## 1분 AI 키 연동

1. 앱 상단 **🔑 AI 비서 1분 켜기** 카드에서 [Google Gemini 무료 키](https://aistudio.google.com/apikey) 또는
   [Groq 무료 키](https://console.groq.com/keys)를 엽니다.
2. 키를 복사해 입력칸에 붙여 넣고 **저장**을 누릅니다(폰 `localStorage`에만 저장, 개발자 키는 번들에 없음).
3. AI 대화·사진 해설이 켜집니다. 키가 없어도 앱은 멈추지 않고 공항·뉴스·날씨·환율을 그대로 보여 줍니다.
   공항 전환(“다낭공항 보여줘”)은 키 없이도 말/글로 바로 됩니다.

## 개발

```bash
npm install      # node 20+
npm test         # vitest (단위·흐름 테스트)
npm run build    # tsc --noEmit && vite build → dist/
npx @evenrealities/evenhub-cli@0.3.1 pack app.json .pack -o even-ai-public.ehpk
```

- `src/ft/` — FastTrack Radar 공항 데이터(104개)·혼잡도 모델·가이드(ko/en)·안경 HUD·폰 UI·맛집 데이터
- `src/ft/diningDataKo.ts` — 맛집 312곳의 한국어 이름·대표메뉴·지역(영어 모드에서는 `diningData.ts` 원본)
- `src/menu.ts` — 네이티브 리스트(`menu` 레이아웃) 메뉴 항목·상태줄, 상세 페이지 글, 구글맵 주소
- `src/glasses.ts` — Even Hub SDK 브리지: `menu` 레이아웃의 `ListContainerProperty`·`listEvent`(currentSelectItemIndex), 폰 미리보기 리스트
- `src/i18n.ts`, `src/i18n-dict.ts`, `src/i18n-dom.ts` — 한국어/English 즉시 전환
- 공개 API: `https://www.fasttrackradar.com/api/{arrivals,departures,travel-info}` (키 없음),
  `https://txdenton.vercel.app/api/relay` (뉴스·시세 중계)
- 원본 개인용 앱(`../ai`, gh-pages `ai/`)은 그대로 두고, 이 공용판은 `ai-public/`에만 배포합니다.
