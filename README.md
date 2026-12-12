# txdenton · 이븐 G2 앱 두 개

이븐 리얼리티즈(Even Realities) **G2 안경**에서 쓰는 앱 두 개를 한 저장소에 담았습니다.
둘 다 GitHub Pages에서 바로 열리고, `.ehpk` 설치 파일을 내려받아 Even 앱에 넣을 수 있습니다.

| 앱 | 하는 일 | 앱 주소 | 설치 파일 |
| --- | --- | --- | --- |
| **AI Lens Guide** (AI 카메라 도슨트) | 사진을 찍으면 렌즈에 요약, 이어폰에 해설 — 작품·명소·상품·문제·문서 | <https://kibaek0113-hash.github.io/txdenton/guide/> | <https://kibaek0113-hash.github.io/txdenton/guide/ai-lens-guide.ehpk> |
| **Even AI Voice** (음성 AI 비서) | 안경 다리를 톡 누르고 물으면 렌즈에 짧은 답, 이어폰으로 읽어 줌 | <https://kibaek0113-hash.github.io/txdenton/ai/> | <https://kibaek0113-hash.github.io/txdenton/ai/even-ai-voice.ehpk> |

입구 페이지: <https://kibaek0113-hash.github.io/txdenton/>

## 저장소 구조

```
guide/                  AI Lens Guide 소스 (Vite + TypeScript, Even Hub SDK 0.0.16)
  app.json              패키지 ID com.gyeongmindamu.ailensguide
  src/  tests/  index.html  vite.config.ts
ai/                     Even AI Voice 소스
  app.json              패키지 ID com.gyeongmindamu.evenaivoice
  src/  tests/  index.html  vite.config.ts
site/index.html         Pages 첫 페이지(두 앱으로 가는 카드)
scripts/deploy-pages.sh 두 앱을 빌드·패키징해 main 과 gh-pages 로 배포
```

`main` 에는 소스만 둡니다. `gh-pages` 에는 빌드 결과와 `.ehpk` 가 앱별 폴더로 들어갑니다.

```
gh-pages
  index.html            두 앱으로 가는 첫 페이지
  .nojekyll
  guide/                dist/* + ai-lens-guide.ehpk
  ai/                   dist/* + even-ai-voice.ehpk
```

## 배포

두 앱 모두 `base: './'` 로 빌드하므로 `/txdenton/guide/`, `/txdenton/ai/` 같은 하위 경로에서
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

## 개인정보

- **AI Lens Guide** — 사진은 해설을 만들기 위해 Groq 또는 Gemini 로만 전송됩니다.
- **Even AI Voice** — 녹음한 질문은 Groq 또는 Deepgram 으로, 질문과 최근 대화는 Groq 또는
  Gemini 로만 전송됩니다.
- 두 앱 모두 다른 곳으로 보내거나 저장하지 않고, API 키는 기기 로컬 저장소에만 있습니다.
