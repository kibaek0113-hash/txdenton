# Even AI Voice · 음성 AI 비서

이븐 리얼리티즈 G2 안경용 **음성 AI 비서**예요. 안경 다리(또는 R1 링)를 톡 누르고 말하면, 안경 렌즈에는
짧은 답이, 이어폰에는 말하듯 읽어 주는 답이 나옵니다. 폰 화면에는 전체 답과 대화가 남아요.

- 앱 주소: <https://kibaek0113-hash.github.io/txdenton/ai/>
- 설치 파일: <https://kibaek0113-hash.github.io/txdenton/ai/even-ai-voice.ehpk>
- 패키지 ID: `com.gyeongmindamu.evenaivoice`

## 쓰는 법

1. **안경 다리(또는 R1 링)를 한 번 톡** — “듣고 있어요”가 되고 말하면 됩니다.
2. **다시 톡** — 바로 질문을 보냅니다. 말이 끝나고 잠깐(기본 1.2초) 멈춰도 알아서 보내요.
3. **답이 도착하면** 안경에 요약·핵심 줄이 뜨고, 이어폰으로 답을 읽어 줍니다.
4. **안경 다리를 톡** — 답이 길면 다음 장. 마지막 장에서 한 번 더 누르면 바로 또 물어볼 수 있어요.
5. **두 번 톡** — 방금 답을 다시 들려줍니다.
6. 폰의 큰 마이크 버튼도 같은 일을 합니다. 조용한 곳에서는 아래 입력창에 질문을 적어도 돼요.
7. **새 대화** — 앞의 대화를 잊고 처음부터 시작합니다.

앞의 몇 마디를 기억하니 “그럼 2번은?”, “그건 얼마야?”처럼 이어서 물어도 알아듣습니다.

## 답하는 방식

- **밝고 다정하고 약간 재치 있는 존댓말(해요체)** 로, 스마트한 친구가 말하듯 답합니다. “무엇을
  도와드릴까요”, “좋은 질문이에요”, “더 궁금한 점이 있으시면…” 같은 딱딱한 문구는 쓰지 않아요.
- **결론부터** 말하고, 필요하면 짧은 팁이나 다음 할 일을 딱 한 문장 덧붙입니다.
- 안경 렌즈에는 **한 줄 요약 + 3~5개의 짧은 핵심 줄**만. 폰과 이어폰에는 **2~4문장의 말하듯 한 설명**.
- 인터넷·실시간 데이터는 없어서 날씨·뉴스·영업시간처럼 변하는 것은 “지금은 확인할 수 없다”고 솔직히
  말하고, 아는 선에서 도와줍니다.

## 목소리 인식 (Speech-to-Text)

| 순서 | 방법 | 키 |
| --- | --- | --- |
| 1 | **Groq Whisper** `whisper-large-v3-turbo` (한국어·영어 자동) | Groq 무료 키 |
| 2 | **Deepgram** `nova-3` (한국어) | Deepgram 키 (선택) |
| 3 | **폰 음성인식** (Web Speech API) | 없음 |

- **자동**이면 Groq → Deepgram → 폰 음성인식 순서로 쓸 수 있는 것을 고릅니다.
- Groq Whisper는 언어를 미리 정하지 않아서 **한국어 질문도 영어 질문도** 그대로 받아씁니다. 답은 언제나 한국어로 와요.
- 녹음은 안경 마이크 또는 휴대폰 마이크로 받고, Even 앱이 마이크를 안 열어 주면 WebView
  `getUserMedia`로 대신 듣습니다. 시끄러운 길에서는 휴대폰 마이크를 권해요.
- 16 kHz 모노 WAV 한 조각으로 보내고, Whisper가 “무음”이라고 답하면 다시 말해 달라고 합니다.

## 답하는 AI (LLM)

- **Groq** — 기본 `openai/gpt-oss-120b`, 다음 `qwen/qwen3-32b`. 이 모델을 못 쓰는 계정이면
  `GET /openai/v1/models`로 그 키가 쓸 수 있는 답변 모델을 찾아 다시 시도합니다.
  (Llama 4는 Groq에서 은퇴했고, Llama 3 모델은 이 앱이 쓰지 않습니다.)
- **Gemini** — `gemini-2.5-flash`, 안 되면 `gemini-flash-latest`. 베트남에서는 “User location is not
  supported”로 막힐 수 있어 예비용입니다.
- **자동**이면 Groq 먼저, 실패하면 Gemini. 키는 이 기기에만 저장되고 저장소에는 올라가지 않습니다.

## 이어폰 읽기 (TTS)

- **답변을 이어폰으로 읽어 주기**가 기본으로 켜져 있어요. 폰의 한국어 음성(`ko-KR`)으로 읽고,
  블루투스 이어폰을 끼우면 바로 들립니다.
- **다시 듣기 / 정지**, 읽기 속도 조절, 소리 테스트가 있습니다.
- 음성은 폰 안에서만 만들어지고 어디로도 전송되지 않습니다.

## 개발

```bash
npm install
npm test        # vitest 133 tests (앱 전체 흐름 테스트 포함)
npm run build   # tsc --noEmit + vite build
npm run dev     # http://localhost:5175 브라우저 미리보기
```

| 파일 | 하는 일 |
| --- | --- |
| `src/ask.ts` | 비서의 말투·프롬프트, Groq/Gemini 요청과 답 파싱, 모델 자동 선택 |
| `src/stt.ts` | Groq Whisper·Deepgram 음성인식, WAV 만들기, 키 확인 |
| `src/web-speech.ts` | 키가 없을 때 폰 음성인식 |
| `src/recorder.ts` | 녹음 모으기, 소리 크기, 말이 끝나면 자동 전송 |
| `src/conversation.ts` | 최근 대화 기억 (새 대화로 초기화) |
| `src/lens.ts` | 576×288 렌즈 줄바꿈·페이지 나누기 |
| `src/glasses.ts` | Even Hub SDK 브리지 (렌즈, 탭, 마이크, 저장소) |
| `src/tts.ts` | 한국어 음성 읽기 |
| `src/ui.ts`, `index.html`, `src/styles.css` | 폰 화면 |
| `src/main.ts` | 전체 연결 (듣기 → 알아듣기 → 답 → 읽기 → 페이지) |

## 배포

이 저장소(`txdenton`)의 `main`에 소스를, `gh-pages`의 `ai/` 폴더에 빌드 결과와
`even-ai-voice.ehpk`를 올립니다. 배포는 저장소 루트에서 한 번에 합니다.

```bash
npm install --prefix guide && npm install --prefix ai   # 처음 한 번
./scripts/deploy-pages.sh                     # 두 앱 모두 테스트 → 빌드 → .ehpk → push → HTTP 200 확인
```

## 개인정보

- 녹음한 질문은 **Groq 또는 Deepgram**으로만 보내 글자로 바꿉니다. 질문과 최근 대화는 **Groq 또는
  Gemini**로만 보내 답을 만듭니다. 다른 곳에 저장하거나 보내지 않습니다.
- API 키는 기기 로컬 저장소(Even 앱 저장소/브라우저 localStorage)에만 있습니다.
- 앱을 닫으면 대화 기록은 사라집니다.
