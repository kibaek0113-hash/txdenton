// FastTrack Radar 공항 metadata — fasttrack-radar/assets/airports.js + core.js 에서 추출한 104개 공항 (2026-12-19).
// 이름·표준시·수용력·패스트트랙 제공 여부는 사이트(core.js)와 같은 값을 쓴다.

export interface AirportInfo {
  /** IATA 3자리 코드 */
  iata: string
  /** 렌즈에 쓰는 짧은 이름 (예: 다낭공항, 인천공항) */
  ko: string
  /** 공식 한국어 이름 */
  name: string
  city: string
  en: string
  country: string
  /** IANA 시간대 — 도착 날짜(YYYY-MM-DD)를 이 시간대로 정한다 */
  tz: string
  /** 시간당 입국심사 수용력 가중치 (사이트와 같은 값) */
  cap: number
  /** 사이트가 패스트트랙 예약 CTA 를 보여 주는 공항인가 */
  ft: boolean
  /** 검색용 소문자 문자열 (코드·한국어·영어) */
  kw: string
}

export const AIRPORTS: Record<string, AirportInfo> = {
  'DAD': { iata: 'DAD', ko: '다낭공항', name: '다낭 국제공항', city: '다낭', en: "Da Nang", country: 'VN', tz: 'Asia/Ho_Chi_Minh', cap: 1300, ft: true, kw: "dad 다낭 국제공항 다낭 da nang da nang international airport dad vvdn" },
  'CXR': { iata: 'CXR', ko: '깜란공항', name: '깜란 국제공항', city: '나트랑', en: "Nha Trang", country: 'VN', tz: 'Asia/Ho_Chi_Minh', cap: 1050, ft: true, kw: "cxr 깜란 국제공항 나트랑 nha trang cam ranh international airport cxr vvcr" },
  'PQC': { iata: 'PQC', ko: '푸꾸옥공항', name: '푸꾸옥 국제공항', city: '푸꾸옥', en: "Phu Quoc", country: 'VN', tz: 'Asia/Ho_Chi_Minh', cap: 1000, ft: true, kw: "pqc 푸꾸옥 국제공항 푸꾸옥 phu quoc phu quoc international airport pqc vvpq" },
  'SGN': { iata: 'SGN', ko: '떤선녓공항', name: '떤선녓 국제공항', city: '호치민', en: "Ho Chi Minh City", country: 'VN', tz: 'Asia/Ho_Chi_Minh', cap: 2600, ft: true, kw: "sgn 떤선녓 국제공항 호치민 ho chi minh city tan son nhat international airport sgn vvts" },
  'HAN': { iata: 'HAN', ko: '노이바이공항', name: '노이바이 국제공항', city: '하노이', en: "Hanoi", country: 'VN', tz: 'Asia/Ho_Chi_Minh', cap: 2200, ft: true, kw: "han 노이바이 국제공항 하노이 hanoi noi bai international airport han vvnb" },
  'BKK': { iata: 'BKK', ko: '수완나품공항', name: '수완나품 국제공항', city: '방콕', en: "Bangkok", country: 'TH', tz: 'Asia/Bangkok', cap: 3400, ft: true, kw: "bkk 수완나품 국제공항 방콕 bangkok suvarnabhumi airport bkk vtbs" },
  'DMK': { iata: 'DMK', ko: '돈므앙공항', name: '돈므앙 국제공항', city: '방콕(돈므앙)', en: "Bangkok Don Mueang", country: 'TH', tz: 'Asia/Bangkok', cap: 1400, ft: true, kw: "dmk 돈므앙 국제공항 방콕(돈므앙) bangkok don mueang don mueang international airport dmk vtbd" },
  'HKT': { iata: 'HKT', ko: '푸켓공항', name: '푸켓 국제공항', city: '푸켓', en: "Phuket", country: 'TH', tz: 'Asia/Bangkok', cap: 1300, ft: true, kw: "hkt 푸켓 국제공항 푸켓 phuket phuket international airport hkt vtsp" },
  'CNX': { iata: 'CNX', ko: '치앙마이공항', name: '치앙마이 국제공항', city: '치앙마이', en: "Chiang Mai", country: 'TH', tz: 'Asia/Bangkok', cap: 1050, ft: true, kw: "cnx 치앙마이 국제공항 치앙마이 chiang mai chiang mai international airport cnx vtcc" },
  'DPS': { iata: 'DPS', ko: '응우라라이공항', name: '응우라라이 국제공항', city: '발리', en: "Bali", country: 'ID', tz: 'Asia/Makassar', cap: 1800, ft: true, kw: "dps 응우라라이 국제공항 발리 bali ngurah rai international airport dps wadd" },
  'CGK': { iata: 'CGK', ko: '수카르노하타공항', name: '수카르노하타 국제공항', city: '자카르타', en: "Jakarta", country: 'ID', tz: 'Asia/Jakarta', cap: 2300, ft: true, kw: "cgk 수카르노하타 국제공항 자카르타 jakarta soekarno-hatta international airport cgk wiii" },
  'MNL': { iata: 'MNL', ko: '니노이아키노공항', name: '니노이 아키노 국제공항', city: '마닐라', en: "Manila", country: 'PH', tz: 'Asia/Manila', cap: 2200, ft: true, kw: "mnl 니노이 아키노 국제공항 마닐라 manila ninoy aquino international airport mnl rpll" },
  'CEB': { iata: 'CEB', ko: '막탄-세부공항', name: '막탄-세부 국제공항', city: '세부', en: "Cebu", country: 'PH', tz: 'Asia/Manila', cap: 1150, ft: true, kw: "ceb 막탄-세부 국제공항 세부 cebu mactan-cebu international airport ceb rpvm" },
  'CDG': { iata: 'CDG', ko: '파리샤를드골공항', name: '파리 샤를 드골 공항', city: '파리', en: "Paris", country: 'FR', tz: 'Europe/Paris', cap: 3200, ft: true, kw: "cdg 파리 샤를 드골 공항 파리 paris paris charles de gaulle airport cdg lfpg" },
  'LHR': { iata: 'LHR', ko: '런던히스로공항', name: '런던 히스로 공항', city: '런던', en: "London", country: 'GB', tz: 'Europe/London', cap: 3400, ft: true, kw: "lhr 런던 히스로 공항 런던 london london heathrow airport lhr egll" },
  'FCO': { iata: 'FCO', ko: '로마피우미치노공항', name: '로마 피우미치노 공항', city: '로마', en: "Rome", country: 'IT', tz: 'Europe/Rome', cap: 2400, ft: true, kw: "fco 로마 피우미치노 공항 로마 rome rome fiumicino airport fco lirf" },
  'BCN': { iata: 'BCN', ko: '바르셀로나공항', name: '바르셀로나 엘 프라트 공항', city: '바르셀로나', en: "Barcelona", country: 'ES', tz: 'Europe/Madrid', cap: 2500, ft: true, kw: "bcn 바르셀로나 엘 프라트 공항 바르셀로나 barcelona josep tarradellas barcelona-el prat airport bcn lebl" },
  'FRA': { iata: 'FRA', ko: '프랑크푸르트공항', name: '프랑크푸르트 공항', city: '프랑크푸르트', en: "Frankfurt", country: 'DE', tz: 'Europe/Berlin', cap: 3100, ft: true, kw: "fra 프랑크푸르트 공항 프랑크푸르트 frankfurt frankfurt airport fra eddf" },
  'DXB': { iata: 'DXB', ko: '두바이공항', name: '두바이 국제공항', city: '두바이', en: "Dubai", country: 'AE', tz: 'Asia/Dubai', cap: 4200, ft: true, kw: "dxb 두바이 국제공항 두바이 dubai dubai international airport dxb omdb" },
  'IST': { iata: 'IST', ko: '이스탄불공항', name: '이스탄불 공항', city: '이스탄불', en: "Istanbul", country: 'TR', tz: 'Europe/Istanbul', cap: 4000, ft: true, kw: "ist 이스탄불 공항 이스탄불 istanbul istanbul airport ist ltfm" },
  'GMP': { iata: 'GMP', ko: '김포공항', name: '김포국제공항', city: '서울(김포)', en: "Seoul Gimpo", country: 'KR', tz: 'Asia/Seoul', cap: 1400, ft: false, kw: "gmp 김포국제공항 서울(김포) seoul gimpo gimpo international airport gmp rkss" },
  'CJU': { iata: 'CJU', ko: '제주공항', name: '제주국제공항', city: '제주', en: "Jeju", country: 'KR', tz: 'Asia/Seoul', cap: 1600, ft: false, kw: "cju 제주국제공항 제주 jeju jeju international airport cju rkpc" },
  'PUS': { iata: 'PUS', ko: '김해공항', name: '김해국제공항', city: '부산', en: "Busan", country: 'KR', tz: 'Asia/Seoul', cap: 1500, ft: false, kw: "pus 김해국제공항 부산 busan gimhae international airport pus rkpk" },
  'CJJ': { iata: 'CJJ', ko: '청주공항', name: '청주국제공항', city: '청주', en: "Cheongju", country: 'KR', tz: 'Asia/Seoul', cap: 800, ft: false, kw: "cjj 청주국제공항 청주 cheongju cheongju international airport cjj rktu" },
  'TAE': { iata: 'TAE', ko: '대구공항', name: '대구국제공항', city: '대구', en: "Daegu", country: 'KR', tz: 'Asia/Seoul', cap: 800, ft: false, kw: "tae 대구국제공항 대구 daegu daegu international airport tae rktn" },
  'ICN': { iata: 'ICN', ko: '인천공항', name: '인천국제공항', city: '서울(인천)', en: "Seoul Incheon", country: 'KR', tz: 'Asia/Seoul', cap: 4200, ft: false, kw: "icn 인천국제공항 서울(인천) seoul incheon incheon international airport icn rksi" },
  'NRT': { iata: 'NRT', ko: '나리타공항', name: '나리타 국제공항', city: '도쿄(나리타)', en: "Tokyo Narita", country: 'JP', tz: 'Asia/Tokyo', cap: 3600, ft: false, kw: "nrt 나리타 국제공항 도쿄(나리타) tokyo narita narita international airport nrt rjaa" },
  'HND': { iata: 'HND', ko: '하네다공항', name: '하네다 공항', city: '도쿄(하네다)', en: "Tokyo Haneda", country: 'JP', tz: 'Asia/Tokyo', cap: 4200, ft: false, kw: "hnd 하네다 공항 도쿄(하네다) tokyo haneda haneda airport hnd rjtt" },
  'KIX': { iata: 'KIX', ko: '간사이공항', name: '간사이 국제공항', city: '오사카(간사이)', en: "Osaka Kansai", country: 'JP', tz: 'Asia/Tokyo', cap: 3000, ft: false, kw: "kix 간사이 국제공항 오사카(간사이) osaka kansai kansai international airport kix rjbb" },
  'FUK': { iata: 'FUK', ko: '후쿠오카공항', name: '후쿠오카 공항', city: '후쿠오카', en: "Fukuoka", country: 'JP', tz: 'Asia/Tokyo', cap: 1800, ft: false, kw: "fuk 후쿠오카 공항 후쿠오카 fukuoka fukuoka airport fuk rjff" },
  'CTS': { iata: 'CTS', ko: '신치토세공항', name: '신치토세 공항', city: '삿포로(신치토세)', en: "Sapporo (New Chitose)", country: 'JP', tz: 'Asia/Tokyo', cap: 2600, ft: false, kw: "cts 신치토세 공항 삿포로(신치토세) sapporo (new chitose) new chitose airport cts rjcc" },
  'OKA': { iata: 'OKA', ko: '나하공항', name: '나하 공항', city: '나하(오키나와)', en: "Naha (Okinawa)", country: 'JP', tz: 'Asia/Tokyo', cap: 3000, ft: false, kw: "oka 나하 공항 나하(오키나와) naha (okinawa) naha airport oka roah" },
  'NGO': { iata: 'NGO', ko: '주부센트레아공항', name: '주부 센트레아 국제공항', city: '나고야(주부)', en: "Nagoya (Chubu)", country: 'JP', tz: 'Asia/Tokyo', cap: 2200, ft: false, kw: "ngo 주부 센트레아 국제공항 나고야(주부) nagoya (chubu) chubu centrair international airport ngo rjgg" },
  'TAK': { iata: 'TAK', ko: '다카마쓰공항', name: '다카마쓰 공항', city: '다카마쓰', en: "Takamatsu", country: 'JP', tz: 'Asia/Tokyo', cap: 700, ft: false, kw: "tak 다카마쓰 공항 다카마쓰 takamatsu takamatsu airport tak rjot" },
  'MYJ': { iata: 'MYJ', ko: '마쓰야마공항', name: '마쓰야마 공항', city: '마쓰야마', en: "Matsuyama", country: 'JP', tz: 'Asia/Tokyo', cap: 800, ft: false, kw: "myj 마쓰야마 공항 마쓰야마 matsuyama matsuyama airport myj rjom" },
  'KMJ': { iata: 'KMJ', ko: '아소구마모토공항', name: '아소 구마모토 공항', city: '구마모토', en: "Kumamoto", country: 'JP', tz: 'Asia/Tokyo', cap: 1100, ft: false, kw: "kmj 아소 구마모토 공항 구마모토 kumamoto aso kumamoto airport kmj rjft" },
  'SDJ': { iata: 'SDJ', ko: '센다이공항', name: '센다이 국제공항', city: '센다이', en: "Sendai", country: 'JP', tz: 'Asia/Tokyo', cap: 1400, ft: false, kw: "sdj 센다이 국제공항 센다이 sendai sendai international airport sdj rjss" },
  'KHH': { iata: 'KHH', ko: '가오슝공항', name: '가오슝 국제공항', city: '가오슝', en: "Kaohsiung", country: 'TW', tz: 'Asia/Taipei', cap: 1700, ft: false, kw: "khh 가오슝 국제공항 가오슝 kaohsiung kaohsiung international airport khh rckh" },
  'RMQ': { iata: 'RMQ', ko: '타이중공항', name: '타이중 국제공항', city: '타이중', en: "Taichung", country: 'TW', tz: 'Asia/Taipei', cap: 1100, ft: false, kw: "rmq 타이중 국제공항 타이중 taichung taichung international airport rmq rcmq" },
  'TSA': { iata: 'TSA', ko: '타이베이쑹산공항', name: '타이베이 쑹산 공항', city: '타이베이(쑹산)', en: "Taipei Songshan", country: 'TW', tz: 'Asia/Taipei', cap: 1300, ft: false, kw: "tsa 타이베이 쑹산 공항 타이베이(쑹산) taipei songshan taipei songshan airport tsa rcss" },
  'PVG': { iata: 'PVG', ko: '상하이푸둥공항', name: '상하이 푸둥 국제공항', city: '상하이', en: "Shanghai", country: 'CN', tz: 'Asia/Shanghai', cap: 4200, ft: false, kw: "pvg 상하이 푸둥 국제공항 상하이 shanghai shanghai pudong international airport pvg zspd" },
  'PEK': { iata: 'PEK', ko: '베이징서우두공항', name: '베이징 서우두 국제공항', city: '베이징', en: "Beijing", country: 'CN', tz: 'Asia/Shanghai', cap: 4200, ft: false, kw: "pek 베이징 서우두 국제공항 베이징 beijing beijing capital international airport pek zbaa" },
  'TAO': { iata: 'TAO', ko: '칭다오자오둥공항', name: '칭다오 자오둥 국제공항', city: '칭다오', en: "Qingdao", country: 'CN', tz: 'Asia/Shanghai', cap: 2200, ft: false, kw: "tao 칭다오 자오둥 국제공항 칭다오 qingdao qingdao jiaodong international airport tao zsqd" },
  'CAN': { iata: 'CAN', ko: '광저우바이윈공항', name: '광저우 바이윈 국제공항', city: '광저우', en: "Guangzhou", country: 'CN', tz: 'Asia/Shanghai', cap: 4000, ft: false, kw: "can 광저우 바이윈 국제공항 광저우 guangzhou guangzhou baiyun international airport can zggg" },
  'TPE': { iata: 'TPE', ko: '타이완타오위안공항', name: '타이완 타오위안 국제공항', city: '타이베이', en: "Taipei", country: 'TW', tz: 'Asia/Taipei', cap: 3200, ft: false, kw: "tpe 타이완 타오위안 국제공항 타이베이 taipei taiwan taoyuan international airport tpe rctp" },
  'SIN': { iata: 'SIN', ko: '싱가포르창이공항', name: '싱가포르 창이 국제공항', city: '싱가포르', en: "Singapore", country: 'SG', tz: 'Asia/Singapore', cap: 4200, ft: false, kw: "sin 싱가포르 창이 국제공항 싱가포르 singapore singapore changi airport sin wsss" },
  'HKG': { iata: 'HKG', ko: '홍콩공항', name: '홍콩 국제공항', city: '홍콩', en: "Hong Kong", country: 'HK', tz: 'Asia/Hong_Kong', cap: 3600, ft: false, kw: "hkg 홍콩 국제공항 홍콩 hong kong hong kong international airport hkg vhhh" },
  'JFK': { iata: 'JFK', ko: '존F.케네디공항', name: '존 F. 케네디 국제공항', city: '뉴욕', en: "New York", country: 'US', tz: 'America/New_York', cap: 3600, ft: false, kw: "jfk 존 f. 케네디 국제공항 뉴욕 new york john f. kennedy international airport jfk kjfk" },
  'LAX': { iata: 'LAX', ko: '로스앤젤레스공항', name: '로스앤젤레스 국제공항', city: '로스앤젤레스', en: "Los Angeles", country: 'US', tz: 'America/Los_Angeles', cap: 3800, ft: false, kw: "lax 로스앤젤레스 국제공항 로스앤젤레스 los angeles los angeles international airport lax klax" },
  'KUL': { iata: 'KUL', ko: '쿠알라룸푸르공항', name: '쿠알라룸푸르 국제공항', city: '쿠알라룸푸르', en: "Kuala Lumpur", country: 'MY', tz: 'Asia/Kuala_Lumpur', cap: 5200, ft: true, kw: "kul 쿠알라룸푸르 국제공항 쿠알라룸푸르 kuala lumpur kuala lumpur international airport kul wmkk" },
  'BKI': { iata: 'BKI', ko: '코타키나발루공항', name: '코타키나발루 국제공항', city: '코타키나발루', en: "Kota Kinabalu", country: 'MY', tz: 'Asia/Kuching', cap: 1300, ft: false, kw: "bki 코타키나발루 국제공항 코타키나발루 kota kinabalu kota kinabalu international airport bki wbkk" },
  'VTE': { iata: 'VTE', ko: '왓따이공항', name: '왓따이 국제공항', city: '비엔티안', en: "Vientiane", country: 'LA', tz: 'Asia/Vientiane', cap: 950, ft: false, kw: "vte 왓따이 국제공항 비엔티안 vientiane wattay international airport vte vlvt" },
  'LPQ': { iata: 'LPQ', ko: '루앙프라방공항', name: '루앙프라방 국제공항', city: '루앙프라방', en: "Luang Prabang", country: 'LA', tz: 'Asia/Vientiane', cap: 550, ft: false, kw: "lpq 루앙프라방 국제공항 루앙프라방 luang prabang luang prabang international airport lpq vllb" },
  'KTI': { iata: 'KTI', ko: '테초공항', name: '테초 국제공항', city: '프놈펜', en: "Phnom Penh", country: 'KH', tz: 'Asia/Phnom_Penh', cap: 2800, ft: true, kw: "kti 테초 국제공항 프놈펜 phnom penh techo international airport kti vdti" },
  'SAI': { iata: 'SAI', ko: '시엠립앙코르공항', name: '시엠립 앙코르 국제공항', city: '시엠립', en: "Siem Reap", country: 'KH', tz: 'Asia/Phnom_Penh', cap: 1600, ft: true, kw: "sai 시엠립 앙코르 국제공항 시엠립 siem reap siem reap–angkor international airport sai vdsa" },
  'CRK': { iata: 'CRK', ko: '클라크공항', name: '클라크 국제공항', city: '클라크', en: "Clark", country: 'PH', tz: 'Asia/Manila', cap: 1800, ft: true, kw: "crk 클라크 국제공항 클라크 clark clark international airport crk rplc" },
  'PKX': { iata: 'PKX', ko: '베이징다싱공항', name: '베이징 다싱 국제공항', city: '베이징', en: "Beijing", country: 'CN', tz: 'Asia/Shanghai', cap: 7200, ft: true, kw: "pkx 베이징 다싱 국제공항 베이징 beijing beijing daxing international airport pkx zbad" },
  'SHA': { iata: 'SHA', ko: '상하이훙차오공항', name: '상하이 훙차오 국제공항', city: '상하이', en: "Shanghai", country: 'CN', tz: 'Asia/Shanghai', cap: 5500, ft: true, kw: "sha 상하이 훙차오 국제공항 상하이 shanghai shanghai hongqiao international airport sha zsss" },
  'SZX': { iata: 'SZX', ko: '선전바오안공항', name: '선전 바오안 국제공항', city: '선전', en: "Shenzhen", country: 'CN', tz: 'Asia/Shanghai', cap: 6000, ft: true, kw: "szx 선전 바오안 국제공항 선전 shenzhen shenzhen bao'an international airport szx zgsz" },
  'TFU': { iata: 'TFU', ko: '청두톈푸공항', name: '청두 톈푸 국제공항', city: '청두', en: "Chengdu", country: 'CN', tz: 'Asia/Shanghai', cap: 6000, ft: true, kw: "tfu 청두 톈푸 국제공항 청두 chengdu chengdu tianfu international airport tfu zutf" },
  'CKG': { iata: 'CKG', ko: '충칭장베이공항', name: '충칭 장베이 국제공항', city: '충칭', en: "Chongqing", country: 'CN', tz: 'Asia/Shanghai', cap: 5500, ft: true, kw: "ckg 충칭 장베이 국제공항 충칭 chongqing chongqing jiangbei international airport ckg zuck" },
  'HGH': { iata: 'HGH', ko: '항저우샤오산공항', name: '항저우 샤오산 국제공항', city: '항저우', en: "Hangzhou", country: 'CN', tz: 'Asia/Shanghai', cap: 4500, ft: true, kw: "hgh 항저우 샤오산 국제공항 항저우 hangzhou hangzhou xiaoshan international airport hgh zshc" },
  'MFM': { iata: 'MFM', ko: '마카오공항', name: '마카오 국제공항', city: '마카오', en: "Macau", country: 'MO', tz: 'Asia/Macau', cap: 1800, ft: true, kw: "mfm 마카오 국제공항 마카오 macau macau international airport mfm vmmc" },
  'AMS': { iata: 'AMS', ko: '암스테르담스키폴공항', name: '암스테르담 스키폴 국제공항', city: '암스테르담', en: "Amsterdam", country: 'NL', tz: 'Europe/Amsterdam', cap: 3300, ft: true, kw: "ams 암스테르담 스키폴 국제공항 암스테르담 amsterdam amsterdam airport schiphol ams eham" },
  'ZRH': { iata: 'ZRH', ko: '취리히공항', name: '취리히 국제공항', city: '취리히', en: "Zurich", country: 'CH', tz: 'Europe/Zurich', cap: 2400, ft: true, kw: "zrh 취리히 국제공항 취리히 zurich zurich airport zrh lszh" },
  'MXP': { iata: 'MXP', ko: '밀라노말펜사공항', name: '밀라노 말펜사 국제공항', city: '밀라노', en: "Milan", country: 'IT', tz: 'Europe/Rome', cap: 2500, ft: true, kw: "mxp 밀라노 말펜사 국제공항 밀라노 milan milan malpensa airport mxp limc" },
  'MAD': { iata: 'MAD', ko: '마드리드공항', name: '아돌포 수아레스 마드리드 바라하스 공항', city: '마드리드', en: "Madrid", country: 'ES', tz: 'Europe/Madrid', cap: 3200, ft: true, kw: "mad 아돌포 수아레스 마드리드 바라하스 공항 마드리드 madrid adolfo suárez madrid–barajas airport mad lemd" },
  'PRG': { iata: 'PRG', ko: '프라하공항', name: '프라하 바츨라프 하벨 공항', city: '프라하', en: "Prague", country: 'CZ', tz: 'Europe/Prague', cap: 1900, ft: true, kw: "prg 프라하 바츨라프 하벨 공항 프라하 prague václav havel airport prague prg lkpr" },
  'VIE': { iata: 'VIE', ko: '비엔나공항', name: '비엔나 국제공항', city: '비엔나', en: "Vienna", country: 'AT', tz: 'Europe/Vienna', cap: 2500, ft: true, kw: "vie 비엔나 국제공항 비엔나 vienna vienna international airport vie loww" },
  'YYZ': { iata: 'YYZ', ko: '토론토피어슨공항', name: '토론토 피어슨 국제공항', city: '토론토', en: "Toronto", country: 'CA', tz: 'America/Toronto', cap: 3400, ft: true, kw: "yyz 토론토 피어슨 국제공항 토론토 toronto toronto pearson international airport yyz cyyz" },
  'YVR': { iata: 'YVR', ko: '밴쿠버공항', name: '밴쿠버 국제공항', city: '밴쿠버', en: "Vancouver", country: 'CA', tz: 'America/Vancouver', cap: 2400, ft: false, kw: "yvr 밴쿠버 국제공항 밴쿠버 vancouver vancouver international airport yvr cyvr" },
  'SYD': { iata: 'SYD', ko: '시드니공항', name: '시드니 킹스포드 스미스 공항', city: '시드니', en: "Sydney", country: 'AU', tz: 'Australia/Sydney', cap: 3200, ft: true, kw: "syd 시드니 킹스포드 스미스 공항 시드니 sydney sydney kingsford smith airport syd yssy" },
  'AKL': { iata: 'AKL', ko: '오클랜드공항', name: '오클랜드 국제공항', city: '오클랜드', en: "Auckland", country: 'NZ', tz: 'Pacific/Auckland', cap: 2000, ft: false, kw: "akl 오클랜드 국제공항 오클랜드 auckland auckland airport akl nzaa" },
  'AUH': { iata: 'AUH', ko: '자예드공항', name: '자예드 국제공항', city: '아부다비', en: "Abu Dhabi", country: 'AE', tz: 'Asia/Dubai', cap: 2800, ft: true, kw: "auh 자예드 국제공항 아부다비 abu dhabi zayed international airport auh omaa" },
  'DEL': { iata: 'DEL', ko: '인디라간디공항', name: '인디라 간디 국제공항', city: '델리', en: "Delhi", country: 'IN', tz: 'Asia/Kolkata', cap: 4200, ft: true, kw: "del 인디라 간디 국제공항 델리 delhi indira gandhi international airport del vidp" },
  'BOM': { iata: 'BOM', ko: '뭄바이공항', name: '차트라파티 시바지 마하라지 국제공항', city: '뭄바이', en: "Mumbai", country: 'IN', tz: 'Asia/Kolkata', cap: 3600, ft: true, kw: "bom 차트라파티 시바지 마하라지 국제공항 뭄바이 mumbai chhatrapati shivaji maharaj international airport bom vabb" },
  'CAI': { iata: 'CAI', ko: '카이로공항', name: '카이로 국제공항', city: '카이로', en: "Cairo", country: 'EG', tz: 'Africa/Cairo', cap: 3000, ft: true, kw: "cai 카이로 국제공항 카이로 cairo cairo international airport cai heca" },
  'ATH': { iata: 'ATH', ko: '아테네공항', name: '아테네 국제공항', city: '아테네', en: "Athens", country: 'GR', tz: 'Europe/Athens', cap: 2500, ft: true, kw: "ath 아테네 국제공항 아테네 athens athens international airport ath lgav" },
  'LIS': { iata: 'LIS', ko: '리스본공항', name: '리스본 움베르투 델가두 공항', city: '리스본', en: "Lisbon", country: 'PT', tz: 'Europe/Lisbon', cap: 2400, ft: true, kw: "lis 리스본 움베르투 델가두 공항 리스본 lisbon humberto delgado airport lis lppt" },
  'DUB': { iata: 'DUB', ko: '더블린공항', name: '더블린 공항', city: '더블린', en: "Dublin", country: 'IE', tz: 'Europe/Dublin', cap: 2600, ft: true, kw: "dub 더블린 공항 더블린 dublin dublin airport dub eidw" },
  'AYT': { iata: 'AYT', ko: '안탈리아공항', name: '안탈리아 공항', city: '안탈리아', en: "Antalya", country: 'TR', tz: 'Europe/Istanbul', cap: 3200, ft: true, kw: "ayt 안탈리아 공항 안탈리아 antalya antalya airport ayt ltai" },
  'GRU': { iata: 'GRU', ko: '상파울루공항', name: '상파울루 구아룰류스 국제공항', city: '상파울루', en: "São Paulo", country: 'BR', tz: 'America/Sao_Paulo', cap: 3600, ft: false, kw: "gru 상파울루 구아룰류스 국제공항 상파울루 são paulo são paulo/guarulhos international airport gru sbgr" },
  'MEX': { iata: 'MEX', ko: '베니토후아레스공항', name: '베니토 후아레스 국제공항', city: '멕시코시티', en: "Mexico City", country: 'MX', tz: 'America/Mexico_City', cap: 3400, ft: true, kw: "mex 베니토 후아레스 국제공항 멕시코시티 mexico city benito juárez international airport mex mmmx" },
  'USM': { iata: 'USM', ko: '사무이공항', name: '사무이 국제공항', city: '코사무이', en: "Koh Samui", country: 'TH', tz: 'Asia/Bangkok', cap: 950, ft: true, kw: "usm 사무이 국제공항 코사무이 koh samui samui international airport usm vtsm" },
  'MUC': { iata: 'MUC', ko: '뮌헨공항', name: '뮌헨 공항', city: '뮌헨', en: "Munich", country: 'DE', tz: 'Europe/Berlin', cap: 3200, ft: true, kw: "muc 뮌헨 공항 뮌헨 munich munich airport muc eddm" },
  'SFO': { iata: 'SFO', ko: '샌프란시스코공항', name: '샌프란시스코 국제공항', city: '샌프란시스코', en: "San Francisco", country: 'US', tz: 'America/Los_Angeles', cap: 3600, ft: false, kw: "sfo 샌프란시스코 국제공항 샌프란시스코 san francisco san francisco international airport sfo ksfo" },
  'BOS': { iata: 'BOS', ko: '보스턴로건공항', name: '보스턴 로건 국제공항', city: '보스턴', en: "Boston", country: 'US', tz: 'America/New_York', cap: 2400, ft: false, kw: "bos 보스턴 로건 국제공항 보스턴 boston boston logan international airport bos kbos" },
  'HNL': { iata: 'HNL', ko: '호놀룰루공항', name: '대니얼 K. 이노우에 국제공항', city: '호놀룰루', en: "Honolulu", country: 'US', tz: 'Pacific/Honolulu', cap: 2800, ft: false, kw: "hnl 대니얼 k. 이노우에 국제공항 호놀룰루 honolulu daniel k. inouye international airport hnl phnl" },
  'LAS': { iata: 'LAS', ko: '해리리드공항', name: '해리 리드 국제공항', city: '라스베이거스', en: "Las Vegas", country: 'US', tz: 'America/Los_Angeles', cap: 3200, ft: false, kw: "las 해리 리드 국제공항 라스베이거스 las vegas harry reid international airport las klas" },
  'ORD': { iata: 'ORD', ko: '시카고오헤어공항', name: '시카고 오헤어 국제공항', city: '시카고', en: "Chicago", country: 'US', tz: 'America/Chicago', cap: 4200, ft: false, kw: "ord 시카고 오헤어 국제공항 시카고 chicago chicago o'hare international airport ord kord" },
  'SEA': { iata: 'SEA', ko: '시애틀터코마공항', name: '시애틀 터코마 국제공항', city: '시애틀', en: "Seattle", country: 'US', tz: 'America/Los_Angeles', cap: 3000, ft: false, kw: "sea 시애틀 터코마 국제공항 시애틀 seattle seattle–tacoma international airport sea ksea" },
  'VCE': { iata: 'VCE', ko: '베네치아공항', name: '베네치아 마르코 폴로 공항', city: '베네치아', en: "Venice", country: 'IT', tz: 'Europe/Rome', cap: 2000, ft: true, kw: "vce 베네치아 마르코 폴로 공항 베네치아 venice venice marco polo airport vce lipz" },
  'KBV': { iata: 'KBV', ko: '끄라비공항', name: '끄라비 국제공항', city: '끄라비', en: "Krabi", country: 'TH', tz: 'Asia/Bangkok', cap: 1100, ft: true, kw: "kbv 끄라비 국제공항 끄라비 krabi krabi international airport kbv vtsg" },
  'DOH': { iata: 'DOH', ko: '하마드공항', name: '하마드 국제공항', city: '도하', en: "Doha", country: 'QA', tz: 'Asia/Qatar', cap: 4200, ft: true, kw: "doh 하마드 국제공항 도하 doha hamad international airport doh othh" },
  'MEL': { iata: 'MEL', ko: '멜버른공항', name: '멜버른 공항(툴라마린)', city: '멜버른', en: "Melbourne", country: 'AU', tz: 'Australia/Melbourne', cap: 3200, ft: true, kw: "mel 멜버른 공항(툴라마린) 멜버른 melbourne melbourne airport (tullamarine) mel ymml" },
  'BNE': { iata: 'BNE', ko: '브리즈번공항', name: '브리즈번 공항', city: '브리즈번', en: "Brisbane", country: 'AU', tz: 'Australia/Brisbane', cap: 2200, ft: true, kw: "bne 브리즈번 공항 브리즈번 brisbane brisbane airport bne ybbn" },
  'HEL': { iata: 'HEL', ko: '헬싱키-반타공항', name: '헬싱키-반타 공항', city: '헬싱키', en: "Helsinki", country: 'FI', tz: 'Europe/Helsinki', cap: 2400, ft: true, kw: "hel 헬싱키-반타 공항 헬싱키 helsinki helsinki-vantaa airport hel efhk" },
  'CPH': { iata: 'CPH', ko: '코펜하겐공항', name: '코펜하겐 공항(카스트루프)', city: '코펜하겐', en: "Copenhagen", country: 'DK', tz: 'Europe/Copenhagen', cap: 3000, ft: true, kw: "cph 코펜하겐 공항(카스트루프) 코펜하겐 copenhagen copenhagen airport (kastrup) cph ekch" },
  'BRU': { iata: 'BRU', ko: '브뤼셀공항', name: '브뤼셀 공항(자벤템)', city: '브뤼셀', en: "Brussels", country: 'BE', tz: 'Europe/Brussels', cap: 2600, ft: true, kw: "bru 브뤼셀 공항(자벤템) 브뤼셀 brussels brussels airport (zaventem) bru ebbr" },
  'DFW': { iata: 'DFW', ko: '댈러스-포트워스공항', name: '댈러스-포트워스 국제공항', city: '댈러스', en: "Dallas", country: 'US', tz: 'America/Chicago', cap: 4500, ft: false, kw: "dfw 댈러스-포트워스 국제공항 댈러스 dallas dallas/fort worth international airport dfw kdfw" },
  'KWJ': { iata: 'KWJ', ko: '광주공항', name: '광주공항', city: '광주', en: "Gwangju", country: 'KR', tz: 'Asia/Seoul', cap: 520, ft: false, kw: "kwj 광주공항 광주 gwangju gwangju airport kwj rkjj" },
  'MWX': { iata: 'MWX', ko: '무안공항', name: '무안국제공항', city: '무안', en: "Muan", country: 'KR', tz: 'Asia/Seoul', cap: 760, ft: false, kw: "mwx 무안국제공항 무안 muan muan international airport mwx rkjb" },
  'RSU': { iata: 'RSU', ko: '여수공항', name: '여수공항', city: '여수', en: "Yeosu", country: 'KR', tz: 'Asia/Seoul', cap: 360, ft: false, kw: "rsu 여수공항 여수 yeosu yeosu airport rsu rkjy" },
  'YNY': { iata: 'YNY', ko: '양양공항', name: '양양국제공항', city: '양양', en: "Yangyang", country: 'KR', tz: 'Asia/Seoul', cap: 460, ft: false, kw: "yny 양양국제공항 양양 yangyang yangyang international airport yny rkny" },
}

export const AIRPORT_LIST: AirportInfo[] = Object.values(AIRPORTS)

export const DEFAULT_FAVORITES: string[] = ['ICN', 'DAD', 'NRT', 'BKK', 'HKG']

export function isAirportCode(code: unknown): code is string {
  return typeof code === 'string' && Object.prototype.hasOwnProperty.call(AIRPORTS, code.toUpperCase())
}

export function getAirport(code: string | null | undefined): AirportInfo | null {
  const key = String(code ?? '').toUpperCase().trim()
  return key && Object.prototype.hasOwnProperty.call(AIRPORTS, key) ? AIRPORTS[key] : null
}

/** 코드·한국어·영어로 공항을 찾는다. 앞쪽(코드 일치 → 이름 시작)을 먼저 보여 준다. */
export function searchAirports(query: string, limit = 12): AirportInfo[] {
  const q = String(query ?? '').trim().toLowerCase()
  if (!q) return [];
  const scored: { a: AirportInfo; rank: number }[] = []
  for (const a of AIRPORT_LIST) {
    const iata = a.iata.toLowerCase()
    let rank = -1
    if (iata === q) rank = 0
    else if (iata.startsWith(q)) rank = 1
    else if (a.ko.startsWith(q)) rank = 2
    else if (a.city.startsWith(q) || a.name.startsWith(q)) rank = 3
    else if (a.kw.includes(q)) rank = 4
    if (rank >= 0) scored.push({ a, rank })
  }
  scored.sort((x, y) => x.rank - y.rank || x.a.iata.localeCompare(y.a.iata))
  return scored.slice(0, limit).map((s) => s.a)
}
