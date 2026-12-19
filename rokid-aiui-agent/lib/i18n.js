// FastTrack Radar — AIUI agent labels (en, ko, ja, zh-Hans, zh-Hant)
// Only short UI labels live here; airport and country names come from lib/airports.js.

var STRINGS = {
  en: {
    brand: 'FASTTRACK RADAR',
    unit: 'min',
    loading: 'Checking FastTrack Radar…',
    dep: 'DEPARTURE · SECURITY',
    arr: 'ARRIVAL · IMMIGRATION',
    v_smooth: 'Smooth',
    v_moderate: 'Moderate',
    v_busy: 'Busy',
    v_veryBusy: 'Very Busy',
    wait: '~{n} min wait',
    arrive: 'Arrive {d} before departure',
    live: 'Live',
    avg: 'avg',
    updated: 'updated {hm}',
    estFrom: 'Estimated from {n} flights',
    demo: 'Demo schedule (no live flight feed)',
    peak: 'Peak today {hm} · {v}',
    report: 'Recent travelers: {v} ({n})',
    r_smooth: 'smooth',
    r_moderate: 'moderate',
    r_crowded: 'crowded',
    askAirport: 'Which airport? Try ICN, DAD or JFK.',
    notFound: 'Airport not found: "{q}"',
    notFoundHint: 'Try a 3-letter code (ICN, DAD, JFK) or a city name.',
    failed: 'Could not reach FastTrack Radar data.',
    failedHint: 'Check the connection and try again.',
    noFlights: 'No flight data for this airport today.',
    retry: 'Retry',
    both: 'Departure and arrival',
    link: 'fasttrackradar.com/airport/{code}',
    tsaLive: 'TSA live',
    tsaModel: 'TSA modelled estimate',
    precheck: 'PreCheck',
    krKac: 'Live domestic security {n} min · {v}',
    missing: 'No data yet. Try a flight search on fasttrackradar.com/airport/{code}.',
    speechDep: '{city} departure security: {v}, about {n} minutes. Arrive {d} before departure.',
    speechArr: '{city} arrival immigration: {v}, about {n} minutes.',
    speechLive: 'Live departure-hall wait {n} minutes.'
  },
  ko: {
    brand: 'FASTTRACK RADAR',
    unit: '분',
    loading: 'FastTrack Radar 조회 중…',
    dep: '출국 · 보안검색',
    arr: '입국 · 입국심사',
    v_smooth: '여유',
    v_moderate: '보통',
    v_busy: '혼잡',
    v_veryBusy: '매우 혼잡',
    wait: '약 {n}분 대기',
    arrive: '출발 {d} 전 도착 권장',
    live: '실시간',
    avg: '평균',
    updated: '{hm} 기준',
    estFrom: '항공편 {n}편 기준 추정',
    demo: '데모 시간표 기준(실시간 항공 데이터 없음)',
    peak: '오늘 피크 {hm} · {v}',
    report: '최근 현장 제보: {v} ({n}건)',
    r_smooth: '여유',
    r_moderate: '보통',
    r_crowded: '혼잡',
    askAirport: '어느 공항인가요? ICN, DAD, JFK처럼 말해 주세요.',
    notFound: '공항을 찾지 못했어요: "{q}"',
    notFoundHint: 'ICN, DAD, JFK 같은 3자리 코드나 도시 이름을 입력해 주세요.',
    failed: 'FastTrack Radar 데이터를 불러오지 못했어요.',
    failedHint: '연결 상태를 확인하고 다시 시도해 주세요.',
    noFlights: '오늘 이 공항의 항공편 데이터가 없어요.',
    retry: '다시 시도',
    both: '출국·입국 함께',
    link: 'fasttrackradar.com/airport/{code}',
    tsaLive: 'TSA 실시간',
    tsaModel: 'TSA 모델 추정',
    precheck: 'PreCheck',
    krKac: '국내선 보안검색 실시간 {n}분 · {v}',
    missing: '아직 데이터가 없어요. fasttrackradar.com/airport/{code} 에서 항공편을 검색해 보세요.',
    speechDep: '{city} 출국 보안검색은 {v}, 약 {n}분입니다. 출발 {d} 전에 도착하세요.',
    speechArr: '{city} 입국 심사는 {v}, 약 {n}분입니다.',
    speechLive: '출국장 실시간 대기 평균 {n}분입니다.'
  },
  ja: {
    brand: 'FASTTRACK RADAR',
    unit: '分',
    loading: 'FastTrack Radar を確認中…',
    dep: '出国・保安検査',
    arr: '入国・入国審査',
    v_smooth: '空いている',
    v_moderate: '普通',
    v_busy: '混雑',
    v_veryBusy: '非常に混雑',
    wait: '待ち時間 約{n}分',
    arrive: '出発の{d}前の到着がおすすめ',
    live: 'リアルタイム',
    avg: '平均',
    updated: '{hm} 時点',
    estFrom: 'フライト{n}便から推定',
    demo: 'デモ時刻表に基づく推定（運航データなし）',
    peak: '本日のピーク {hm} · {v}',
    report: '最近の現地報告: {v} ({n}件)',
    r_smooth: '空いている',
    r_moderate: '普通',
    r_crowded: '混雑',
    askAirport: 'どの空港ですか？ICN・DAD・JFK のように教えてください。',
    notFound: '空港が見つかりません: "{q}"',
    notFoundHint: 'ICN・DAD・JFK などの3文字コードか都市名で入力してください。',
    failed: 'FastTrack Radar のデータを取得できませんでした。',
    failedHint: '接続を確認して、もう一度お試しください。',
    noFlights: '本日のこの空港のフライトデータがありません。',
    retry: '再試行',
    both: '出発・到着',
    link: 'fasttrackradar.com/airport/{code}',
    tsaLive: 'TSA リアルタイム',
    tsaModel: 'TSA モデル推定',
    precheck: 'PreCheck',
    krKac: '国内線保安検査 リアルタイム {n}分 · {v}',
    missing: 'データがありません。fasttrackradar.com/airport/{code} で便を検索してください。',
    speechDep: '{city}の出国保安検査は{v}、約{n}分です。出発の{d}前に空港へ到着してください。',
    speechArr: '{city}の入国審査は{v}、約{n}分です。',
    speechLive: '出発ロビーのリアルタイム待ち時間は平均{n}分です。'
  },
  zh: {
    brand: 'FASTTRACK RADAR',
    unit: '分钟',
    loading: '正在查询 FastTrack Radar…',
    dep: '出境 · 安检',
    arr: '入境 · 入境审查',
    v_smooth: '通畅',
    v_moderate: '一般',
    v_busy: '拥挤',
    v_veryBusy: '非常拥挤',
    wait: '预计等待约 {n} 分钟',
    arrive: '建议起飞前 {d} 到达',
    live: '实时',
    avg: '平均',
    updated: '{hm} 更新',
    estFrom: '根据 {n} 个航班估算',
    demo: '演示时刻表估算（无实时航班数据）',
    peak: '今日高峰 {hm} · {v}',
    report: '近期旅客反馈：{v}（{n}）',
    r_smooth: '通畅',
    r_moderate: '一般',
    r_crowded: '拥挤',
    askAirport: '请问是哪个机场？例如 ICN、DAD、JFK。',
    notFound: '未找到机场："{q}"',
    notFoundHint: '请输入三字代码（ICN、DAD、JFK）或城市名称。',
    failed: '无法获取 FastTrack Radar 数据。',
    failedHint: '请检查网络连接后重试。',
    noFlights: '今天该机场没有航班数据。',
    retry: '重试',
    both: '出境与入境',
    link: 'fasttrackradar.com/airport/{code}',
    tsaLive: 'TSA 实时',
    tsaModel: 'TSA 模型估算',
    precheck: 'PreCheck',
    krKac: '国内线安检 实时 {n} 分钟 · {v}',
    missing: '暂无数据。请在 fasttrackradar.com/airport/{code} 搜索航班。',
    speechDep: '{city}出境安检{v}，约{n}分钟。建议起飞前{d}到达。',
    speechArr: '{city}入境审查{v}，约{n}分钟。',
    speechLive: '出境大厅实时平均等待{n}分钟。'
  },
  'zh-TW': {
    brand: 'FASTTRACK RADAR',
    unit: '分鐘',
    loading: '正在查詢 FastTrack Radar…',
    dep: '出境 · 安檢',
    arr: '入境 · 入境審查',
    v_smooth: '順暢',
    v_moderate: '一般',
    v_busy: '擁擠',
    v_veryBusy: '非常擁擠',
    wait: '預計等候約 {n} 分鐘',
    arrive: '建議起飛前 {d} 抵達',
    live: '即時',
    avg: '平均',
    updated: '{hm} 更新',
    estFrom: '依 {n} 個航班估算',
    demo: '示範時刻表估算（無即時航班資料）',
    peak: '今日高峰 {hm} · {v}',
    report: '近期旅客回報：{v}（{n}）',
    r_smooth: '順暢',
    r_moderate: '一般',
    r_crowded: '擁擠',
    askAirport: '請問是哪個機場？例如 ICN、DAD、JFK。',
    notFound: '找不到機場："{q}"',
    notFoundHint: '請輸入三字代碼（ICN、DAD、JFK）或城市名稱。',
    failed: '無法取得 FastTrack Radar 資料。',
    failedHint: '請檢查網路連線後再試一次。',
    noFlights: '今天此機場沒有航班資料。',
    retry: '重試',
    both: '出境與入境',
    link: 'fasttrackradar.com/airport/{code}',
    tsaLive: 'TSA 即時',
    tsaModel: 'TSA 模型估算',
    precheck: 'PreCheck',
    krKac: '國內線安檢 即時 {n} 分鐘 · {v}',
    missing: '尚無資料。請在 fasttrackradar.com/airport/{code} 搜尋航班。',
    speechDep: '{city}出境安檢{v}，約{n}分鐘。建議起飛前{d}抵達。',
    speechArr: '{city}入境審查{v}，約{n}分鐘。',
    speechLive: '出境大廳即時平均等候{n}分鐘。'
  }
};

export function pickLang() {
  var list = [];
  try {
    if (typeof navigator !== 'undefined') {
      if (navigator.languages && navigator.languages.length) list = navigator.languages;
      else if (navigator.language) list = [navigator.language];
    }
  } catch (e) { list = []; }
  for (var i = 0; i < list.length; i++) {
    var tag = String(list[i] || '').toLowerCase();
    if (tag.indexOf('ko') === 0) return 'ko';
    if (tag.indexOf('ja') === 0) return 'ja';
    if (tag === 'zh-tw' || tag === 'zh-hk' || tag === 'zh-mo' || tag.indexOf('zh-hant') === 0) return 'zh-TW';
    if (tag.indexOf('zh') === 0) return 'zh';
    if (tag.indexOf('en') === 0) return 'en';
  }
  return 'en';
}

export function stringsFor(lang) {
  return STRINGS[lang] || STRINGS.en;
}

export function fmt(str, vars) {
  var out = String(str == null ? '' : str);
  if (!vars) return out;
  var keys = Object.keys(vars);
  for (var i = 0; i < keys.length; i++) {
    out = out.split('{' + keys[i] + '}').join(String(vars[keys[i]]));
  }
  return out;
}

// "2h 30m" / "2시간 30분" / "2時間30分" / "2 小时 30 分钟"
export function durationText(min, lang) {
  var h = Math.floor(min / 60);
  var m = min % 60;
  if (lang === 'ko') return m ? (h + '시간 ' + m + '분') : (h + '시간');
  if (lang === 'ja') return m ? (h + '時間' + m + '分') : (h + '時間');
  if (lang === 'zh' || lang === 'zh-TW') return m ? (h + ' 小时 ' + m + ' 分钟') : (h + ' 小时');
  return m ? (h + 'h ' + m + 'm') : (h + 'h');
}

export default { pickLang: pickLang, stringsFor: stringsFor, fmt: fmt, durationText: durationText };
