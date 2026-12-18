'use strict';
/*
 * FastTrack Radar — unit tests (zero dependencies)
 *   node --test tests/
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const DATA = require('../assets/airports.js');
const I18N = require('../assets/i18n.js');
const core = require('../assets/core.js');
const handler = require('../api/arrivals.js');

const LANGS = ['ko', 'en', 'ja', 'zh', 'fr', 'es', 'de'];

test('20 airports with full metadata', () => {
  const codes = Object.keys(core.AIRPORTS);
  assert.equal(codes.length, 20);
  const expected = ['DAD', 'CXR', 'PQC', 'SGN', 'HAN', 'BKK', 'DMK', 'HKT', 'CNX', 'DPS', 'CGK', 'MNL', 'CEB', 'CDG', 'LHR', 'FCO', 'BCN', 'FRA', 'DXB', 'IST'];
  expected.forEach((c) => assert.ok(core.AIRPORTS[c], 'missing airport ' + c));
  codes.forEach((c) => {
    const ap = core.AIRPORTS[c];
    assert.match(ap.icao, /^[A-Z]{4}$/, c + ' icao');
    assert.ok(core.COUNTRIES[ap.country], c + ' country');
    assert.equal(core.COUNTRIES[ap.country][c === 'x' ? 'en' : 'en'].length > 0, true);
    assert.ok(ap.tz && ap.tz.indexOf('/') > 0, c + ' tz');
    assert.ok(ap.capacity > 0, c + ' capacity');
    LANGS.forEach((l) => {
      assert.ok(ap.city[l], c + ' city.' + l);
      assert.ok(ap.name[l], c + ' name.' + l);
      assert.ok(core.COUNTRIES[ap.country][l], c + ' country.' + l);
    });
    assert.ok(ap.routes.length >= 10, c + ' routes');
    ap.routes.forEach((r) => {
      assert.match(r.origin, /^[A-Z]{3}$/);
      assert.ok(r.airlines.length > 0);
      assert.ok(['narrow', 'mixed', 'wide', 'jumbo'].includes(r.aircraft));
      assert.ok(r.freq > 0);
      assert.ok(core.CITIES[r.origin], 'missing city name for origin ' + r.origin);
    });
  });
});

test('i18n: 7 languages with identical key sets and placeholders', () => {
  const enKeys = Object.keys(I18N.I18N.en).sort();
  LANGS.forEach((l) => {
    const dict = I18N.I18N[l];
    assert.ok(dict, 'missing language ' + l);
    assert.deepEqual(Object.keys(dict).sort(), enKeys, 'keys mismatch for ' + l);
    enKeys.forEach((k) => {
      assert.ok(String(dict[k]).trim().length > 0, l + ' empty ' + k);
      const enPh = (I18N.I18N.en[k].match(/\{\{\w+\}\}/g) || []).sort();
      const ph = (dict[k].match(/\{\{\w+\}\}/g) || []).sort();
      assert.deepEqual(ph, enPh, l + ' placeholder mismatch ' + k);
    });
  });
  assert.deepEqual(I18N.LANGS, LANGS);
});

test('demo schedule is deterministic, sorted and realistic', () => {
  const a = core.generateDemoFlights('DAD', '2026-12-19');
  const b = core.generateDemoFlights('DAD', '2026-12-19');
  const c = core.generateDemoFlights('DAD', '2026-12-20');
  assert.deepEqual(a, b);
  assert.notDeepEqual(a, c);
  assert.ok(a.length >= 25 && a.length <= 120, 'DAD flights ' + a.length);
  for (let i = 0; i < a.length; i++) {
    const f = a[i];
    assert.ok(f.minutes >= 0 && f.minutes < 1440);
    assert.equal(f.time, core.fmtTime(f.minutes));
    assert.ok(f.seats >= 70);
    assert.match(f.flight, /^[A-Z0-9]{2} \d{3}$/);
    if (i > 0) assert.ok(a[i - 1].minutes <= f.minutes);
  }
});

test('congestion window: preceding 60 minutes incl. itself, seats & score', () => {
  const ap = core.AIRPORTS.DAD;
  const flights = [
    { flight: 'AA 100', origin: 'ICN', minutes: 600, time: '10:00', aircraft: 'Airbus A320', seats: 180 },
    { flight: 'BB 200', origin: 'ICN', minutes: 630, time: '10:30', aircraft: 'Airbus A320', seats: 180 },
    { flight: 'CC 300', origin: 'ICN', minutes: 660, time: '11:00', aircraft: 'Airbus A320', seats: 180 },
    { flight: 'DD 400', origin: 'ICN', minutes: 661, time: '11:01', aircraft: 'Airbus A320', seats: 180 }
  ];
  const res = core.analyzeFlights(flights, ap);
  const by = Object.fromEntries(res.flights.map((f) => [f.flight, f]));
  assert.equal(by['AA 100'].windowCount, 1);
  assert.equal(by['BB 200'].windowCount, 2); // 10:00 and 10:30 (10:00 is exactly 30 min earlier)
  assert.equal(by['CC 300'].windowCount, 3); // 10:00 (exactly 60 min), 10:30, 11:00
  assert.equal(by['DD 400'].windowCount, 3); // 10:01 out of window; 10:30, 11:00, 11:01
  assert.equal(by['CC 300'].windowSeats, 540);
  assert.equal(by['CC 300'].score, core.analyzeFlights(flights, ap).flights[2].score);
  res.flights.forEach((f) => {
    assert.ok(f.score >= 0 && f.score <= 100);
    assert.equal(f.verdict, core.verdictOf(f.score));
    assert.ok(f.waitMin >= 5 && f.waitMin <= 90);
  });
  assert.equal(res.hourly.length, 24);
  assert.equal(res.hourly[10].count, 2);
  assert.equal(res.hourly[10].seats, 360);
  assert.equal(res.hourly[11].count, 2);
  assert.equal(res.peakIdx, 2); // 11:00 window has 540 seats (tie with 11:01 keeps first)
});

test('verdict thresholds', () => {
  assert.equal(core.verdictOf(0), 'smooth');
  assert.equal(core.verdictOf(29), 'smooth');
  assert.equal(core.verdictOf(30), 'moderate');
  assert.equal(core.verdictOf(54), 'moderate');
  assert.equal(core.verdictOf(55), 'busy');
  assert.equal(core.verdictOf(74), 'busy');
  assert.equal(core.verdictOf(75), 'veryBusy');
  assert.equal(core.verdictOf(100), 'veryBusy');
});

test('aircraft seat estimates', () => {
  assert.equal(core.seatsForAircraft('Airbus A380-800'), 520);
  assert.equal(core.seatsForAircraft('A359'), 325);
  assert.equal(core.seatsForAircraft('Boeing 787-9'), 300);
  assert.equal(core.seatsForAircraft('Airbus A321neo'), 220);
  assert.equal(core.seatsForAircraft('Airbus A320'), 180);
  assert.equal(core.seatsForAircraft('ATR 72'), 72);
  assert.equal(core.seatsForAircraft(''), 180);
});

test('dates in airport timezone and range helpers', () => {
  assert.equal(core.addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(core.diffDays('2026-12-18', '2026-12-28'), 10);
  assert.equal(core.isValidDateStr('2026-12-18'), true);
  assert.equal(core.isValidDateStr('2026-1-8'), false);
  assert.equal(core.dateInTz('Asia/Seoul', new Date('2026-12-18T16:00:00Z')), '2026-12-19');
  assert.equal(core.dateInTz('America/New_York', new Date('2026-12-18T16:00:00Z')), '2026-12-18');
});

test('airportCountry returns uppercase ISO-2 arrival country', () => {
  assert.equal(core.airportCountry('DAD'), 'VN');
  assert.equal(core.airportCountry('dad'), 'VN');
  assert.equal(core.airportCountry('BKK'), 'TH');
  assert.equal(core.airportCountry('DXB'), 'AE');
  assert.equal(core.airportCountry('XXX'), '');
  assert.equal(core.airportCountry(''), '');
});

test('domestic arrivals filter: keeps international and unknown-country flights, drops domestic', () => {
  const raw = [
    // international: Korea -> Vietnam (kept)
    { number: 'VJ 624', airline: { iataCode: 'VJ' }, status: 'Expected', aircraft: { model: 'Airbus A321neo' }, departure: { airport: { iata: 'ICN', countryCode: 'kr' } }, arrival: { scheduledTimeLocal: '2026-12-19 09:40+07:00' } },
    // domestic Vietnam: HAN / SGN / CXR / PQC -> DAD (dropped, lowercase or uppercase)
    { number: 'VN 101', airline: { iataCode: 'VN' }, status: 'Expected', aircraft: { model: 'Airbus A321' }, departure: { airport: { iata: 'HAN', countryCode: 'vn' } }, arrival: { scheduledTimeLocal: '2026-12-19 10:05+07:00' } },
    { number: 'VJ 202', airline: { iataCode: 'VJ' }, status: 'Expected', aircraft: { model: 'Airbus A320' }, departure: { airport: { iata: 'SGN', countryCode: 'VN' } }, arrival: { scheduledTimeLocal: '2026-12-19 10:20+07:00' } },
    { number: 'VJ 303', airline: { iataCode: 'VJ' }, status: 'Expected', aircraft: { model: 'Airbus A320' }, departure: { airport: { iata: 'CXR', countryCode: 'vn' } }, arrival: { scheduledTimeLocal: '2026-12-19 10:35+07:00' } },
    { number: 'VJ 404', airline: { iataCode: 'VJ' }, status: 'Expected', aircraft: { model: 'Airbus A320' }, departure: { airport: { iata: 'PQC', countryCode: ' Vn ' } }, arrival: { scheduledTimeLocal: '2026-12-19 10:50+07:00' } },
    // unknown departure country: keep so international flights with sparse metadata are not dropped
    { number: 'ZZ 505', airline: { iataCode: 'ZZ' }, status: 'Expected', aircraft: { model: 'Boeing 787-9' }, departure: { airport: { iata: 'SIN' } }, arrival: { scheduledTimeLocal: '2026-12-19 11:00+07:00' } },
    // no departure airport at all: keep as well
    { number: 'YY 606', airline: { iataCode: 'YY' }, status: 'Expected', aircraft: { model: 'Airbus A320' }, arrival: { scheduledTimeLocal: '2026-12-19 11:15+07:00' } }
  ];
  const dad = handler.mapAeroDataBoxArrivals(raw, 'DAD');
  assert.deepEqual(dad.map((f) => f.flight), ['VJ 624', 'ZZ 505', 'YY 606']);
  assert.ok(!dad.some((f) => ['VN 101', 'VJ 202', 'VJ 303', 'VJ 404'].includes(f.flight)));
  assert.equal(dad[0].origin, 'ICN');
  assert.equal(dad[0].seats, 220);

  // Same rule for another country: at BKK domestic Thailand flights go, Vietnam flights stay.
  const bkkRaw = [
    { number: 'TG 101', airline: { iataCode: 'TG' }, status: 'Expected', aircraft: { model: 'Airbus A320' }, departure: { airport: { iata: 'HKT', countryCode: 'th' } }, arrival: { scheduledTimeLocal: '2026-12-19 12:00+07:00' } },
    { number: 'VN 102', airline: { iataCode: 'VN' }, status: 'Expected', aircraft: { model: 'Airbus A320' }, departure: { airport: { iata: 'SGN', countryCode: 'vn' } }, arrival: { scheduledTimeLocal: '2026-12-19 12:30+07:00' } },
    { number: 'KE 103', airline: { iataCode: 'KE' }, status: 'Expected', aircraft: { model: 'Boeing 787-9' }, departure: { airport: { iata: 'ICN' } }, arrival: { scheduledTimeLocal: '2026-12-19 13:00+07:00' } }
  ];
  assert.deepEqual(handler.mapAeroDataBoxArrivals(bkkRaw, 'BKK').map((f) => f.flight), ['VN 102', 'KE 103']);
});

test('affiliate link builders use configured IDs', () => {
  const ids = { klook: 'AID123', getyourguide: 'GYG456', tripcom: 'TRIP789' };
  const links = core.affiliateLinks(core.AIRPORTS.DAD, 'ko', ids);
  assert.match(links.klook, /klook\.com\/ko-KR\/search\/result\/\?query=.*aid=AID123/);
  assert.match(links.getyourguide, /partner_id=GYG456/);
  assert.match(links.tripcom, /AllianceID=TRIP789/);
  const placeholders = core.affiliateLinks(core.AIRPORTS.DAD, 'en', {});
  assert.match(placeholders.klook, /YOUR_KLOOK_AFFILIATE_ID/);
});

// ---------------------------------------------------------------------------
// API handler
// ---------------------------------------------------------------------------
function mockRes() {
  return {
    statusCode: 200, headers: {}, body: null,
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
    end(b) { this.body = JSON.parse(b); }
  };
}

test('API: demo fallback without AERODATABOX_API_KEY + 8h cache headers', async () => {
  delete process.env.AERODATABOX_API_KEY;
  handler._memoryCache.clear();
  const today = core.dateInTz(core.AIRPORTS.DAD.tz);
  const tomorrow = core.addDays(today, 1);
  const res = mockRes();
  await handler({ method: 'GET', query: { airport: 'dad', date: tomorrow } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.source, 'demo');
  assert.equal(res.body.reason, 'no_api_key');
  assert.equal(res.body.airport, 'DAD');
  assert.equal(res.body.date, tomorrow);
  assert.ok(res.body.flights.length > 10);
  assert.match(res.headers['cache-control'], /s-maxage=28800/);

  // second hit comes from the warm-instance memory cache
  const res2 = mockRes();
  await handler({ method: 'GET', query: { airport: 'DAD', date: tomorrow } }, res2);
  assert.equal(res2.body.cached, true);
  assert.deepEqual(res2.body.flights, res.body.flights);
});

test('API: validation errors', async () => {
  const badAp = mockRes();
  await handler({ method: 'GET', query: { airport: 'XXX', date: '2026-12-19' } }, badAp);
  assert.equal(badAp.statusCode, 400);
  assert.match(badAp.body.error, /Unknown airport/);

  const badDate = mockRes();
  await handler({ method: 'GET', query: { airport: 'DAD', date: '19-12-2026' } }, badDate);
  assert.equal(badDate.statusCode, 400);

  const farDate = mockRes();
  await handler({ method: 'GET', query: { airport: 'DAD', date: core.addDays(core.dateInTz('Asia/Ho_Chi_Minh'), 40) } }, farDate);
  assert.equal(farDate.statusCode, 400);
  assert.match(farDate.body.error, /out of range/);

  const post = mockRes();
  await handler({ method: 'POST', query: {} }, post);
  assert.equal(post.statusCode, 405);
});

test('API: maps AeroDataBox arrivals response and caches it', async () => {
  const origFetch = global.fetch;
  const origKey = process.env.AERODATABOX_API_KEY;
  let calls = 0;
  global.fetch = async (url) => {
    calls++;
    assert.match(String(url), /aerodatabox\.p\.rapidapi\.com\/flights\/airports\/iata\/DAD\/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}\//);
    const date = /iata\/DAD\/(\d{4}-\d{2}-\d{2})/.exec(String(url))[1];
    const isAM = /T00:00/.test(String(url));
    return {
      ok: true, status: 200,
      json: async () => ({
        arrivals: isAM ? [
          { number: 'VJ 624', airline: { iataCode: 'VJ' }, status: 'Expected', isCargo: false, aircraft: { model: 'Airbus A321neo' }, departure: { airport: { iata: 'ICN', countryCode: 'kr' } }, arrival: { scheduledTimeLocal: date + ' 09:40+07:00' } },
          { number: 'VN 101', airline: { iataCode: 'VN' }, status: 'Expected', isCargo: false, aircraft: { model: 'Airbus A321' }, departure: { airport: { iata: 'SGN', countryCode: 'vn' } }, arrival: { scheduledTimeLocal: date + ' 10:30+07:00' } },
          { number: 'VJ 202', airline: { iataCode: 'VJ' }, status: 'Expected', isCargo: false, aircraft: { model: 'Airbus A320' }, departure: { airport: { iata: 'HAN', countryCode: 'VN' } }, arrival: { scheduledTimeLocal: date + ' 10:45+07:00' } },
          { number: 'ZZ 303', airline: { iataCode: 'ZZ' }, status: 'Expected', isCargo: false, aircraft: { model: 'Boeing 787-9' }, departure: { airport: { iata: 'SIN' } }, arrival: { scheduledTimeLocal: date + ' 11:00+07:00' } },
          { number: 'KE 461', airline: { iataCode: 'KE' }, status: 'Expected', isCargo: false, aircraft: { model: 'Boeing 787-9' }, departure: { airport: { iata: 'ICN', countryCode: 'kr' } }, arrival: { scheduledTimeLocal: date + 'T21:10:00+07:00' } },
          { number: 'XX 999', status: 'Canceled', aircraft: { model: 'Airbus A320' }, departure: { airport: { iata: 'SGN', countryCode: 'vn' } }, arrival: { scheduledTimeLocal: date + 'T12:00:00+07:00' } },
          { number: 'PO 111', isCargo: true, aircraft: { model: 'Boeing 737' }, departure: { airport: { iata: 'SGN', countryCode: 'vn' } }, arrival: { scheduledTimeLocal: date + 'T13:00:00+07:00' } }
        ] : [
          { number: 'VJ 624', airline: { iataCode: 'VJ' }, status: 'Expected', aircraft: { model: 'Airbus A321neo' }, departure: { airport: { iata: 'ICN', countryCode: 'kr' } }, arrival: { scheduledTimeLocal: date + ' 09:40+07:00' } }
        ]
      })
    };
  };
  try {
    process.env.AERODATABOX_API_KEY = 'test-key';
    handler._memoryCache.clear();
    const date = core.addDays(core.dateInTz(core.AIRPORTS.DAD.tz), 2);
    const res = mockRes();
    await handler({ method: 'GET', query: { airport: 'DAD', date } }, res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.source, 'aerodatabox');
    assert.equal(calls, 2, 'full day must use two 12-hour windows');
    assert.equal(res.body.flights.length, 3, 'domestic Vietnamese flights must be excluded');
    assert.deepEqual(res.body.flights.map((f) => f.flight), ['VJ 624', 'ZZ 303', 'KE 461']);
    assert.deepEqual(res.body.flights[0], { flight: 'VJ 624', airline: 'VJ', origin: 'ICN', minutes: 580, time: '09:40', aircraft: 'Airbus A321neo', seats: 220 });
    assert.equal(res.body.flights[1].flight, 'ZZ 303', 'unknown departure country is preserved');
    assert.equal(res.body.flights[1].time, '11:00');
    assert.equal(res.body.flights[2].time, '21:10');
    assert.equal(res.body.flights[2].seats, 300);

    const res2 = mockRes();
    await handler({ method: 'GET', query: { airport: 'DAD', date } }, res2);
    assert.equal(res2.body.cached, true);
    assert.equal(calls, 2, 'cached second request must not call AeroDataBox');
  } finally {
    global.fetch = origFetch;
    if (origKey === undefined) delete process.env.AERODATABOX_API_KEY; else process.env.AERODATABOX_API_KEY = origKey;
  }
});

test('API: upstream failure degrades to demo schedule', async () => {
  const origFetch = global.fetch;
  const origKey = process.env.AERODATABOX_API_KEY;
  global.fetch = async () => ({ ok: false, status: 429, text: async () => 'Too Many Requests' });
  try {
    process.env.AERODATABOX_API_KEY = 'test-key';
    handler._memoryCache.clear();
    const date = core.addDays(core.dateInTz(core.AIRPORTS.DAD.tz), 3);
    const res = mockRes();
    await handler({ method: 'GET', query: { airport: 'DAD', date } }, res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.source, 'demo');
    assert.equal(res.body.reason, 'api_error');
    assert.ok(res.body.flights.length > 10);
  } finally {
    global.fetch = origFetch;
    if (origKey === undefined) delete process.env.AERODATABOX_API_KEY; else process.env.AERODATABOX_API_KEY = origKey;
  }
});
