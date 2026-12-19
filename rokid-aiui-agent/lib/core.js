/*
 * FastTrack Radar — shared engine (browser + Node serverless function)
 *  - deterministic demo schedule generator (seeded by airport + date)
 *  - aircraft seat estimation
 *  - congestion scoring (preceding 60-minute arrival window + airport capacity weight)
 *  - hourly summary
 *  - affiliate link builders
 */
import FTR_AIRPORTS_DATA from './airports.js';

const FTR_CORE = (function (DATA) {
  'use strict';

  var AIRPORTS = DATA.AIRPORTS;
  var COUNTRIES = DATA.COUNTRIES;
  var CITIES = DATA.CITIES;
  var LANGS = DATA.LANGS;

  // ---------------------------------------------------------------------------
  // Constants — tune the congestion model here
  // ---------------------------------------------------------------------------
  var WINDOW_MINUTES = 60;      // preceding 60-minute arrival window
  var SCORE_K = 1.6;            // score = 100 * (1 - e^(-load * K)); load = window seats / capacity
  var THRESHOLDS = { busy: 55, veryBusy: 75, moderate: 30 }; // 0-29 smooth, 30-54 moderate, 55-74 busy, 75+ very busy
  var MAX_DAYS_AHEAD = 10;      // today .. +10 days

  // Departure / security model constants
  var DEP_WINDOW_MINUTES = 60;         // upcoming 60-minute departure wave (inclusive of the flight itself)
  var SECURITY_CAPACITY_FACTOR = 2.0;  // security lanes screen roughly 2x the hourly immigration capacity
  var DEP_BUFFER_MIN = { smooth: 120, moderate: 135, busy: 150, veryBusy: 180 }; // recommended airport arrival before departure
  var WIDEBODY_RE = /A33|A34|A35|A38|B74|B76|B77|B78|B79|787|777|747|767|330|350|380/i;

  // ---------------------------------------------------------------------------
  // Aircraft seat estimation
  // ---------------------------------------------------------------------------
  var AIRCRAFT_CLASSES = {
    narrow: [
      ['Airbus A320', 180], ['Airbus A320neo', 180], ['Airbus A321', 220],
      ['Airbus A321neo', 224], ['Boeing 737-800', 189], ['Boeing 737 MAX 8', 178]
    ],
    mixed: null, // filled below
    wide: [
      ['Airbus A330-300', 290], ['Boeing 787-8', 240], ['Boeing 787-9', 290],
      ['Airbus A350-900', 325], ['Boeing 777-300ER', 368]
    ],
    jumbo: [
      ['Airbus A380-800', 520], ['Boeing 777-300ER', 368], ['Airbus A350-1000', 369]
    ]
  };

  // Exact IATA (3-char) / ICAO (4-char) aircraft type codes → estimated seats.
  var AIRCRAFT_TYPE_SEATS = {
    '388': 520, A388: 520, A380: 520,
    '748': 400, B748: 400, B744: 400, B74: 400, '744': 400,
    '788': 240, B788: 240, '789': 300, B789: 300, '78X': 300, B78X: 300, '781': 300,
    '359': 325, A359: 325, '35K': 369, A35K: 369, '351': 369,
    '77W': 368, B77W: 368, '773': 368, B773: 368, '77L': 310, B77L: 310,
    '772': 310, B772: 310, '333': 290, A333: 290, '339': 290, A339: 290, '332': 290, A332: 290,
    '763': 250, B763: 250, '764': 250, B764: 250,
    '32Q': 220, A21N: 220, '21N': 220, '321': 220, A321: 220,
    '32N': 180, A20N: 180, '320': 180, A320: 180, '319': 180, A319: 180,
    '738': 185, B738: 185, '73H': 185, '73W': 185, '7M8': 178, B38M: 178, '737': 185,
    '220': 145, BCS1: 145, BCS3: 145, '221': 145, '223': 145, A220: 145,
    'E190': 110, 'E195': 110, 'E290': 110, 'E295': 110, '190': 110, '195': 110, EMB: 110,
    CR9: 90, CR7: 90, CRJ: 90,
    AT7: 72, ATR: 72, DH8: 72, DASH: 72, Q400: 72, Q300: 72
  };

  // Map an aircraft model / IATA aircraft code (AeroDataBox, AirLabs) to estimated seats.
  function seatsForAircraft(name) {
    var s = String(name || '').toUpperCase().replace(/\s+/g, ' ').trim();
    if (!s) return 180;
    if (AIRCRAFT_TYPE_SEATS[s]) return AIRCRAFT_TYPE_SEATS[s];
    // Full token (e.g. "B788", "32Q") embedded in a label
    var toks = s.split(/[\s\/\-,()]+/);
    for (var i = 0; i < toks.length; i++) {
      if (AIRCRAFT_TYPE_SEATS[toks[i]]) return AIRCRAFT_TYPE_SEATS[toks[i]];
    }
    if (/A38|A380/.test(s)) return 520;
    if (/B74|747/.test(s)) return 400;
    if (/B77W|777-300|777-31|77W/.test(s)) return 368;
    if (/B772|B77L|777-200|777-2/.test(s)) return 310;
    if (/B789|787-9|B78X|787-10/.test(s)) return 300;
    if (/B788|787-8/.test(s)) return 240;
    if (/A35K|350-1000/.test(s)) return 369;
    if (/A359|350-900|350/.test(s)) return 325;
    if (/A333|A339|A332|A330|330/.test(s)) return 290;
    if (/B763|B764|B767|767/.test(s)) return 250;
    if (/A321|A21N|321/.test(s)) return 220;
    if (/A20N|A319|A320|320|319/.test(s)) return 180;
    if (/B738|B38M|B737|737|73H|73W|7M8/.test(s)) return 185;
    if (/A220|BCS|221|223/.test(s)) return 145;
    if (/E190|E195|E290|E295|EMB|190|195/.test(s)) return 110;
    if (/CRJ|CR9|CR7/.test(s)) return 90;
    if (/AT7|ATR|DH8|DASH|Q400|Q300/.test(s)) return 72;
    return 180;
  }

  // ---------------------------------------------------------------------------
  // Deterministic PRNG (seeded by airport + date) — same visitors see same demo day
  // ---------------------------------------------------------------------------
  function hashStr(str) {
    var h = 2166136261 >>> 0;
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function pick(rng, arr) { return arr[Math.floor(rng() * arr.length)]; }

  function pickAircraft(clsName, rng) {
    if (clsName === 'mixed') clsName = rng() < 0.62 ? 'narrow' : 'wide';
    var pool = AIRCRAFT_CLASSES[clsName] || AIRCRAFT_CLASSES.narrow;
    var a = pick(rng, pool);
    return { model: a[0], seats: a[1] };
  }

  function pickHourByPattern(pattern, rng) {
    var total = 0, i;
    for (i = 0; i < 24; i++) total += pattern[i];
    var r = rng() * total;
    for (i = 0; i < 24; i++) { r -= pattern[i]; if (r <= 0) return i; }
    return 23;
  }

  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function fmtTime(min) { return pad2(Math.floor(min / 60) % 24) + ':' + pad2(min % 60); }
  function parseTimeToMinutes(hhmm) {
    var m = /^(\d{1,2}):(\d{2})/.exec(String(hhmm || ''));
    if (!m) return null;
    return (parseInt(m[1], 10) % 24) * 60 + parseInt(m[2], 10);
  }

  // ---------------------------------------------------------------------------
  // Demo schedule generator (shared by arrivals and departures)
  // ---------------------------------------------------------------------------
  function generateDemoSchedule(iata, dateStr, seedStr, placeField) {
    var ap = AIRPORTS[iata];
    if (!ap) return [];
    var rng = mulberry32(hashStr(seedStr));
    var flights = [];
    var usedNumbers = {};

    ap.routes.forEach(function (route) {
      route.airlines.forEach(function (airline) {
        // daily frequency with tiny variation; occasional cancelled rotation
        var n = Math.floor(route.freq);
        if (rng() < route.freq - n) n++;
        if (rng() < route.freq * 0.22) n++;
        if (n > 0 && rng() < 0.06) n--;
        for (var k = 0; k < n; k++) {
          var ac = pickAircraft(route.aircraft, rng);
          var hour = pickHourByPattern(ap.pattern, rng);
          var minute = Math.floor(rng() * 12) * 5; // :00 .. :55
          var num, flightNo, guard = 0;
          do {
            num = 100 + Math.floor(rng() * 890);
            flightNo = airline + ' ' + num;
            guard++;
          } while (usedNumbers[flightNo] && guard < 12);
          usedNumbers[flightNo] = true;
          var row = {
            flight: flightNo,
            airline: airline,
            minutes: hour * 60 + minute,
            time: fmtTime(hour * 60 + minute),
            aircraft: ac.model,
            seats: ac.seats
          };
          row[placeField] = route.origin;
          flights.push(row);
        }
      });
    });

    flights.sort(function (a, b) {
      return a.minutes - b.minutes || a.flight.localeCompare(b.flight);
    });
    return flights;
  }

  function generateDemoFlights(iata, dateStr) {
    return generateDemoSchedule(iata, dateStr, iata + '|' + dateStr, 'origin');
  }

  function generateDemoDepartures(iata, dateStr) {
    return generateDemoSchedule(iata, dateStr, 'dep|' + iata + '|' + dateStr, 'destination');
  }

  // ---------------------------------------------------------------------------
  // Congestion model
  // ---------------------------------------------------------------------------
  function clamp(n, lo, hi) { return Math.max(lo, Math.min(hi, n)); }

  function verdictOf(score) {
    if (score >= THRESHOLDS.veryBusy) return 'veryBusy';
    if (score >= THRESHOLDS.busy) return 'busy';
    if (score >= THRESHOLDS.moderate) return 'moderate';
    return 'smooth';
  }

  function scoreFromSeats(seats, capacity) {
    var load = seats / capacity;
    return clamp(Math.round(100 * (1 - Math.exp(-load * SCORE_K))), 0, 100);
  }

  function waitFromLoad(seats, capacity) {
    var load = seats / capacity;
    return clamp(Math.round(5 + load * 52), 5, 90);
  }

  // Flight numbers are compared without spaces or hyphens: "KL 4076" === "kl4076".
  function normFlightKey(s) { return String(s || '').toUpperCase().replace(/[\s\-]/g, ''); }

  /** True when a flight row is a codeshare (marketed number differs from the operating flight in `cs`). */
  function isCodeshareRow(f) {
    var csKey = normFlightKey(f && (f.cs || f.codeshareOf) || '');
    var ownKey = normFlightKey(f && f.flight || '');
    return !!(csKey && ownKey && csKey !== ownKey);
  }

  /**
   * Group flights that are the SAME physical aircraft so codeshare numbers
   * (e.g. KL 4076, PG 4281 and VN 610 arriving from BKK at 14:47) only count once:
   *   - rows that share the operating flight (`cs`) or the same flight number, OR
   *   - rows that share identical place IATA + exact scheduled minute.
   * Returns union-find roots plus per-group canonical seats / aircraft / widebody.
   */
  function groupPhysicalFlights(flights, placeOf) {
    var n = flights.length;
    var parent = [], rank = [];
    var i, j;
    for (i = 0; i < n; i++) { parent.push(i); rank.push(0); }
    function find(x) { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; }
    function union(a, b) {
      a = find(a); b = find(b);
      if (a === b) return;
      if (rank[a] < rank[b]) { var tmp = a; a = b; b = tmp; }
      parent[b] = a;
      if (rank[a] === rank[b]) rank[a]++;
    }
    var byFlight = {}, byPlaceMin = {};
    for (i = 0; i < n; i++) {
      var f = flights[i];
      var csKey = normFlightKey(f.cs || f.codeshareOf || '');
      var ownKey = normFlightKey(f.flight || '');
      var fk = csKey || ownKey;
      if (fk) {
        if (byFlight[fk] != null) union(byFlight[fk], i); else byFlight[fk] = i;
      }
      var place = String(placeOf(f) || '').toUpperCase().trim();
      if (place) {
        var pk = place + '|' + f.minutes;
        if (byPlaceMin[pk] != null) union(byPlaceMin[pk], i); else byPlaceMin[pk] = i;
      }
    }
    var members = {};
    for (i = 0; i < n; i++) {
      var r = find(i);
      (members[r] = members[r] || []).push(i);
    }
    var seatOf = {}, aircraftOf = {}, wideOf = {}, codeshareOf = {};
    Object.keys(members).forEach(function (root) {
      var maxSeats = 0, ac = '', csName = '';
      members[root].forEach(function (idx) {
        var g = flights[idx];
        var st = typeof g.seats === 'number' && g.seats > 0 ? g.seats : seatsForAircraft(g.aircraft);
        if (st > maxSeats) maxSeats = st;
        var gac = String(g.aircraft || '').trim();
        if (!ac && gac && gac.toLowerCase() !== 'aircraft') ac = gac;
        if (isWidebody(g.aircraft, st)) wideOf[root] = true;
        // The operating (non-codeshare) number best describes the physical plane.
        var own = String(g.flight || '').trim();
        if (own && !isCodeshareRow(g) && !csName) csName = own;
      });
      seatOf[root] = maxSeats || 180;
      aircraftOf[root] = ac;
      codeshareOf[root] = csName;
    });
    return { find: find, members: members, seatOf: seatOf, aircraftOf: aircraftOf, wideOf: wideOf, operatorOf: codeshareOf };
  }

  /**
   * Enrich flights with congestion info.
   * For every flight, count DISTINCT physical aircraft in the preceding 60 minutes
   * (inclusive of itself — codeshares of the same plane count once) and convert the
   * seat load against the airport's immigration capacity weight to a 0-100 score.
   */
  function analyzeFlights(flights, airport) {
    var cap = (airport && airport.capacity) || 1500;
    var sorted = flights.slice().sort(function (a, b) {
      return a.minutes - b.minutes || String(a.flight).localeCompare(String(b.flight));
    });
    var grp = groupPhysicalFlights(sorted, function (f) { return f.origin || ''; });

    var enriched = sorted.map(function (f, idx) {
      var from = f.minutes - WINDOW_MINUTES;
      var count = 0, seats = 0;
      var seen = {};
      for (var j = 0; j < sorted.length; j++) {
        var g = sorted[j];
        if (g.minutes >= from && g.minutes <= f.minutes) {
          var root = grp.find(j);
          if (seen[root]) continue; // same physical plane already counted
          seen[root] = true;
          count++; seats += grp.seatOf[root];
        }
      }
      var others = Math.max(0, count - 1);
      var score = scoreFromSeats(seats, cap);
      var rootF = grp.find(idx);
      var share = isCodeshareRow(f);
      return {
        flight: f.flight,
        airline: f.airline || String(f.flight).split(' ')[0],
        origin: f.origin || '',
        time: f.time || fmtTime(f.minutes),
        minutes: f.minutes,
        aircraft: f.aircraft || grp.aircraftOf[rootF] || '',
        seats: grp.seatOf[rootF],
        group: rootF,
        codeshare: share,
        cs: share ? String(f.cs) : '',
        operator: share ? (grp.operatorOf[rootF] || String(f.cs || '')) : '',
        windowCount: count,
        windowOthers: others,
        windowSeats: seats,
        score: score,
        verdict: verdictOf(score),
        waitMin: waitFromLoad(seats, cap)
      };
    });

    // Hourly overview (0-23): DISTINCT aircraft landing in that hour vs capacity weight
    var hourly = [];
    for (var h = 0; h < 24; h++) {
      var c = 0, s = 0, seenH = {};
      for (var i = 0; i < enriched.length; i++) {
        if (enriched[i].minutes >= h * 60 && enriched[i].minutes < h * 60 + 60) {
          var rh = grp.find(i);
          if (seenH[rh]) continue;
          seenH[rh] = true;
          c++; s += grp.seatOf[rh];
        }
      }
      var hs = scoreFromSeats(s, cap);
      hourly.push({ hour: h, count: c, seats: s, score: hs, verdict: verdictOf(hs) });
    }

    var peakIdx = 0;
    for (var k = 1; k < enriched.length; k++) {
      if (enriched[k].windowSeats > enriched[peakIdx].windowSeats) peakIdx = k;
    }

    var totalSeats = 0, seenAll = {}, physicalCount = 0;
    for (var t = 0; t < enriched.length; t++) {
      var rt = grp.find(t);
      if (seenAll[rt]) continue;
      seenAll[rt] = true;
      physicalCount++;
      totalSeats += grp.seatOf[rt];
    }

    return {
      flights: enriched,
      hourly: hourly,
      peakIdx: enriched.length ? peakIdx : -1,
      totalFlights: physicalCount,
      listedFlights: enriched.length,
      totalSeats: totalSeats,
      mode: 'arrival'
    };
  }

  // ---------------------------------------------------------------------------
  // Departure / security congestion model
  // ---------------------------------------------------------------------------
  function isWidebody(aircraft, seats) {
    var s = String(aircraft || '');
    if (s && WIDEBODY_RE.test(s)) return true;
    return (typeof seats === 'number' && seats >= 240);
  }

  function securityCapacityOf(airport) {
    var cap = (airport && airport.capacity) || 1500;
    return Math.max(600, Math.round(cap * SECURITY_CAPACITY_FACTOR));
  }

  function securityWaitFromLoad(seats, capacity) {
    var load = seats / capacity;
    return clamp(Math.round(6 + load * 42), 6, 75);
  }

  function arrivalBufferFor(verdict) {
    return DEP_BUFFER_MIN[verdict] || DEP_BUFFER_MIN.moderate;
  }

  /**
   * Enrich international departure flights with security / check-in congestion.
   * For every flight, count DISTINCT physical aircraft in the UPCOMING 60 minutes
   * (its own bank, inclusive of itself — codeshares count once), convert seats against
   * the airport's hourly security capacity, and recommend how early to reach the airport (2h-3h).
   */
  function analyzeDepartures(flights, airport) {
    var cap = securityCapacityOf(airport);
    var sorted = flights.slice().sort(function (a, b) {
      return a.minutes - b.minutes || String(a.flight).localeCompare(String(b.flight));
    });
    var grp = groupPhysicalFlights(sorted, function (f) { return f.destination || f.origin || ''; });

    var enriched = sorted.map(function (f, idx) {
      var to = f.minutes + DEP_WINDOW_MINUTES;
      var count = 0, seats = 0, wide = 0;
      var seen = {};
      for (var j = 0; j < sorted.length; j++) {
        var g = sorted[j];
        if (g.minutes >= f.minutes && g.minutes <= to) {
          var root = grp.find(j);
          if (seen[root]) continue; // same physical plane already counted
          seen[root] = true;
          count++; seats += grp.seatOf[root];
          if (grp.wideOf[root]) wide++;
        }
      }
      var others = Math.max(0, count - 1);
      var score = scoreFromSeats(seats, cap);
      var verdict = verdictOf(score);
      var bufferMin = arrivalBufferFor(verdict);
      var arriveByRaw = f.minutes - bufferMin;
      var arriveByMinutes = ((arriveByRaw % 1440) + 1440) % 1440;
      var rootF = grp.find(idx);
      var share = isCodeshareRow(f);
      return {
        flight: f.flight,
        airline: f.airline || String(f.flight).split(' ')[0],
        destination: f.destination || f.origin || '',
        minutes: f.minutes,
        time: f.time || fmtTime(f.minutes),
        aircraft: f.aircraft || grp.aircraftOf[rootF] || '',
        seats: grp.seatOf[rootF],
        group: rootF,
        codeshare: share,
        cs: share ? String(f.cs) : '',
        operator: share ? (grp.operatorOf[rootF] || String(f.cs || '')) : '',
        widebody: !!grp.wideOf[rootF],
        windowCount: count,
        windowOthers: others,
        windowSeats: seats,
        windowWide: wide,
        score: score,
        verdict: verdict,
        waitMin: securityWaitFromLoad(seats, cap),
        bufferMin: bufferMin,
        arriveByMinutes: arriveByMinutes,
        arriveBy: fmtTime(arriveByMinutes),
        prevDay: arriveByRaw < 0
      };
    });

    var hourly = [];
    for (var h = 0; h < 24; h++) {
      var c = 0, s = 0, w = 0, seenH = {};
      for (var i = 0; i < enriched.length; i++) {
        if (enriched[i].minutes >= h * 60 && enriched[i].minutes < h * 60 + 60) {
          var rh = grp.find(i);
          if (seenH[rh]) continue;
          seenH[rh] = true;
          c++; s += grp.seatOf[rh];
          if (grp.wideOf[rh]) w++;
        }
      }
      var hs = scoreFromSeats(s, cap);
      hourly.push({ hour: h, count: c, seats: s, wide: w, score: hs, verdict: verdictOf(hs) });
    }

    var peakIdx = 0;
    for (var k = 1; k < enriched.length; k++) {
      if (enriched[k].windowSeats > enriched[peakIdx].windowSeats) peakIdx = k;
    }

    var totalSeats = 0, totalWide = 0, seenAll = {}, physicalCount = 0;
    for (var t = 0; t < enriched.length; t++) {
      var rt = grp.find(t);
      if (seenAll[rt]) continue;
      seenAll[rt] = true;
      physicalCount++;
      totalSeats += grp.seatOf[rt];
      if (grp.wideOf[rt]) totalWide++;
    }

    return {
      flights: enriched,
      hourly: hourly,
      peakIdx: enriched.length ? peakIdx : -1,
      totalFlights: physicalCount,
      listedFlights: enriched.length,
      totalSeats: totalSeats,
      totalWide: totalWide,
      securityCapacity: cap,
      mode: 'departure'
    };
  }

  // ---------------------------------------------------------------------------
  // Promo code helper (Klook affiliate promo badge — hidden when empty or expired)
  // ---------------------------------------------------------------------------
  function klookPromo(cfg, countryCode, todayStr) {
    if (!cfg) return null;
    var today = String(todayStr || new Date().toISOString().slice(0, 10));
    var pick = function (p) {
      if (!p) return null;
      if (typeof p === 'string') p = { code: p };
      var code = String(p.code || '').trim();
      if (!code) return null;
      var expires = String(p.expires || '').trim();
      if (expires && expires < today) return null; // expired promo is never shown
      return {
        code: code,
        url: String(p.url || '').trim(),
        note: String(p.note || p.label || '').trim(),
        expires: expires
      };
    };
    var promos = cfg.klookPromos;
    if (promos && typeof promos === 'object') {
      var cc = String(countryCode || '').toUpperCase();
      if (cc && promos[cc]) {
        var hit = pick(promos[cc]);
        if (hit) return hit;
      }
      if (promos.DEFAULT) return pick(promos.DEFAULT);
      return null;
    }
    // Legacy single-promo config (cfg.klookPromo)
    return pick(cfg.klookPromo);
  }

  // ---------------------------------------------------------------------------
  // Flight search normalization (flight number, city, time)
  // ---------------------------------------------------------------------------
  /** Lowercase and strip spaces/hyphens: "VJ 875" -> "vj875", "vj 0875" -> "vj0875". */
  function normQuery(q) {
    return String(q || '').toLowerCase().replace(/[\s\-]/g, '');
  }

  /**
   * Normalize a flight code query: strip leading zeros after the 2-character
   * airline code so airport boards that print "VJ 0875" match API codes like
   * "VJ 875".
   *   vj0875 -> vj875, KE0451 -> ke451, OZ 0755 -> oz755
   * Leaves city names, "7c1205" and already-normalized codes unchanged.
   */
  function normFlightCode(q) {
    var s = normQuery(q);
    return s.replace(/^([a-z0-9]{2})0+(\d+)$/, '$1$2');
  }

  /** Digits-only time query: "02:55" -> "0255", "14:3" -> "143". '' when not time-like. */
  function normTimeQuery(q) {
    var s = normQuery(q).replace(/:/g, '');
    return /^\d{1,4}$/.test(s) ? s : '';
  }

  /** Exact flight-code match used to select the typed flight: "VJ0875" === "VJ 875". */
  function flightCodeEquals(flight, query) {
    var q = normFlightCode(query);
    return !!q && normFlightCode(flight) === q;
  }

  /**
   * Whether a flight row matches the free-text query.
   * `haystack` is the normalized searchable text for the row (flight code,
   * place code and city names); `time` is the row's departure/arrival HH:MM.
   * Matches flight code (ignoring leading zeros), place/city text, and time
   * typed as HH:MM or HHMM (e.g. "02:55", "0255", "14:3").
   */
  function flightMatchesQuery(flight, haystack, time, query) {
    var q = normQuery(query);
    if (!q) return true;
    if (String(haystack).indexOf(q) !== -1) return true;
    var qCode = normFlightCode(query);
    if (qCode && normFlightCode(flight).indexOf(qCode) !== -1) return true;
    var qt = normTimeQuery(query);
    if (qt && String(time || '').replace(/:/g, '').indexOf(qt) !== -1) return true;
    return false;
  }

  /**
   * Suggest alternative flights when a free-text query matches nothing.
   * Prefers flights sharing the typed airline prefix ("VN405" -> other VN flights,
   * closest flight number first), then fills up to `limit` with flights nearest to
   * the selected time window (centre minutes, hour or 6-hour band).
   * Returns `[{ idx, reason: 'airline' | 'time' }]` where `idx` indexes `flights`.
   */
  function suggestFlights(flights, query, opts) {
    var options = opts || {};
    var limit = options.limit > 0 ? options.limit : 4;
    var list = Array.isArray(flights) ? flights : [];
    var q = normFlightCode(query);
    var m = /^([a-z0-9]{2})(\d+)$/.exec(q);
    var prefix = m ? m[1] : '';
    var qNum = m ? parseInt(m[2], 10) : null;
    var center = (typeof options.centerMinutes === 'number' && isFinite(options.centerMinutes)) ? options.centerMinutes : null;
    if (center == null && options.hour != null && isFinite(options.hour)) center = Number(options.hour) * 60 + 30;
    if (center == null && options.band != null && isFinite(options.band)) center = Number(options.band) * 60 + 180;

    function flightMinutes(f) {
      if (typeof f.minutes === 'number' && isFinite(f.minutes)) return f.minutes;
      var parsed = parseTimeToMinutes(f.time);
      return parsed == null ? 0 : parsed;
    }
    function codeInfo(f) {
      var cm = /^([a-z0-9]{2})0*(\d+)$/.exec(normQuery(f.flight || ''));
      return { prefix: cm ? cm[1] : '', num: cm ? parseInt(cm[2], 10) : null };
    }
    function timeDistance(f) {
      var t = flightMinutes(f);
      if (center == null) return t;
      return Math.abs(t - center);
    }

    var out = [];
    var used = {};
    if (prefix) {
      var same = [];
      for (var i = 0; i < list.length; i++) {
        var info = codeInfo(list[i]);
        if (info.prefix === prefix && info.num != null) {
          same.push({ idx: i, diff: qNum != null ? Math.abs(info.num - qNum) : 0, time: flightMinutes(list[i]) });
        }
      }
      same.sort(function (a, b) { return a.diff - b.diff || a.time - b.time || a.idx - b.idx; });
      for (var s = 0; s < same.length && out.length < limit; s++) {
        out.push({ idx: same[s].idx, reason: 'airline' });
        used[same[s].idx] = true;
      }
    }
    if (out.length < limit) {
      var rest = [];
      for (var j = 0; j < list.length; j++) {
        if (used[j]) continue;
        rest.push({ idx: j, dist: timeDistance(list[j]), time: flightMinutes(list[j]) });
      }
      rest.sort(function (a, b) { return a.dist - b.dist || a.time - b.time || a.idx - b.idx; });
      for (var r = 0; r < rest.length && out.length < limit; r++) {
        out.push({ idx: rest[r].idx, reason: 'time' });
        used[rest[r].idx] = true;
      }
    }
    return out;
  }

  // ---------------------------------------------------------------------------
  // Time-of-day quick filter bands (6-hour windows: 00, 06, 12, 18)
  // ---------------------------------------------------------------------------
  var TIME_BANDS = [0, 6, 12, 18];

  /** Normalize a band filter value: 0/6/12/18, or null for "All". */
  function normBand(v) {
    if (v == null || v === '' || v === 'all') return null;
    var n = parseInt(v, 10);
    return TIME_BANDS.indexOf(n) >= 0 ? n : null;
  }

  /** True when minutes-since-midnight falls in the 6-hour band starting at bandStart. */
  function inTimeBand(minutes, bandStart) {
    var b = normBand(bandStart);
    if (b == null) return true;
    var h = Math.floor(Number(minutes) / 60);
    return h >= b && h < b + 6;
  }

  // ---------------------------------------------------------------------------
  // Date helpers (airport local date)
  // ---------------------------------------------------------------------------
  function isValidDateStr(s) { return /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')); }

  /** Uppercase ISO-2 country code of a supported arrival airport ('' if unknown). */
  function airportCountry(iata) {
    var ap = AIRPORTS[String(iata || '').toUpperCase()];
    return (ap && ap.country) ? String(ap.country).toUpperCase() : '';
  }

  // ICAO airport location-indicator prefixes for the countries covered by FastTrack Radar.
  var ICAO_PREFIXES = {
    VN: ['VV'], TH: ['VT'], ID: ['WA', 'WI', 'WR', 'WQ', 'WP', 'WB', 'WK'], PH: ['RP'],
    MY: ['WM', 'WB'], LA: ['VL'], KH: ['VD'],
    FR: ['LF'], GB: ['EG'], IT: ['LI'], ES: ['LE'], DE: ['ED'], AE: ['OM'], TR: ['LT'],
    KR: ['RK'], SG: ['WS'], JP: ['RJ', 'RO'], TW: ['RC'], CN: ['Z'], HK: ['VH'], MO: ['VM'], US: ['K', 'PA', 'PH']
  };

  /** True when a place IATA/ICAO belongs to the given home country (used to drop domestic flights). */  function isSameCountryAirport(iata, icao, homeCountry) {
    var home = String(homeCountry || '').toUpperCase();
    if (!home) return false;
    var code = String(iata || '').toUpperCase().trim();
    if (code && AIRPORTS[code] && airportCountry(code) === home) return true;
    var ic = String(icao || '').toUpperCase().trim();
    var prefixes = ICAO_PREFIXES[home];
    if (ic && prefixes) {
      for (var i = 0; i < prefixes.length; i++) {
        if (ic.indexOf(prefixes[i]) === 0) return true;
      }
    }
    return false;
  }

  // v1.0.25 — airports with a Fast Track product linked from the booking card.
  // v1.0.27 — added 7 verified China/Macau gateways: PKX · SHA · SZX · TFU · CKG · HGH (Klook VIP fast-track meet & assist)
  // and MFM (Macau airport official V-Terminal meet & greet with dedicated fast-track immigration channel +
  // official departure Fast Track channel on South Mezzanine, 10:00–20:00).
  // Every other airport is a regular airport: congestion & airport insider still show, but no Fast Track CTA.
  var FAST_TRACK_AIRPORTS = ['DAD', 'CXR', 'PQC', 'SGN', 'HAN', 'BKK', 'DMK', 'HKT', 'CNX', 'DPS', 'CGK', 'MNL', 'CEB', 'CDG', 'LHR', 'FCO', 'BCN', 'FRA', 'DXB', 'IST', 'KUL', 'KTI', 'SAI', 'CRK', 'PKX', 'SHA', 'SZX', 'TFU', 'CKG', 'HGH', 'MFM', 'AMS', 'ZRH', 'MXP', 'MAD', 'PRG', 'VIE', 'YYZ', 'SYD', 'AUH', 'DEL', 'BOM', 'CAI', 'ATH', 'LIS', 'DUB', 'AYT', 'MEX', 'USM', 'MUC', 'VCE', 'KBV', 'DOH', 'MEL', 'BNE', 'HEL', 'CPH', 'BRU'];
  function isFastTrackAirport(iata) { return FAST_TRACK_AIRPORTS.indexOf(String(iata || '').toUpperCase()) >= 0; }

  // v1.0.25 — airline code → [Korean name, English name] for the flight search box
  // (type "인천" / "ICN" / "대한항공" / "Korean Air" / "비엣젯" to filter the flight list)
  var AIRLINE_NAMES = {
    '3U': ['쓰촨항공', 'Sichuan Airlines'],
    '5J': ['세부퍼시픽', 'Cebu Pacific'],
    '6E': ['인디고', 'IndiGo'],
    '7C': ['제주항공', 'Jeju Air'],
    '8M': ['미얀마항공', 'Myanmar Airways International'],
    '9C': ['춘추항공', 'Spring Airlines'],
    'A3': ['에게항공', 'Aegean Airlines'],
    'AA': ['아메리칸항공', 'American Airlines'],
    'AC': ['에어캐나다', 'Air Canada'],
    'AF': ['에어프랑스', 'Air France'],
    'AH': ['알제리항공', 'Air Algérie'],
    'AI': ['에어인디아', 'Air India'],
    'AK': ['에어아시아', 'AirAsia'],
    'AM': ['에어로멕시코', 'Aeromexico'],
    'AT': ['로열에어마록', 'Royal Air Maroc'],
    'AV': ['아비앙카', 'Avianca'],
    'AY': ['핀에어', 'Finnair'],
    'AZ': ['ITA항공', 'ITA Airways'],
    'B6': ['젯블루', 'JetBlue'],
    'BA': ['영국항공', 'British Airways'],
    'BR': ['에바항공', 'EVA Air'],
    'BX': ['에어부산', 'Air Busan'],
    'CA': ['중국국제항공', 'Air China'],
    'CI': ['중화항공', 'China Airlines'],
    'CX': ['캐세이퍼시픽', 'Cathay Pacific'],
    'CZ': ['중국남방항공', 'China Southern'],
    'D7': ['에어아시아 X', 'AirAsia X'],
    'DL': ['델타항공', 'Delta Air Lines'],
    'EI': ['에어링구스', 'Aer Lingus'],
    'EK': ['에미레이트항공', 'Emirates'],
    'ET': ['에티오피아항공', 'Ethiopian Airlines'],
    'EY': ['에티하드항공', 'Etihad Airways'],
    'FD': ['타이에어아시아', 'Thai AirAsia'],
    'GA': ['가루다인도네시아', 'Garuda Indonesia'],
    'GJ': ['롱에어', 'Loong Air'],
    'GK': ['젯스타 재팬', 'Jetstar Japan'],
    'HO': ['주니야오항공', 'Juneyao Air'],
    'HU': ['하이난항공', 'Hainan Airlines'],
    'HX': ['홍콩항공', 'Hong Kong Airlines'],
    'IB': ['이베리아항공', 'Iberia'],
    'ID': ['바틱에어', 'Batik Air'],
    'IT': ['타이거에어 타이완', 'Tigerair Taiwan'],
    'JL': ['일본항공', 'Japan Airlines'],
    'JQ': ['젯스타', 'Jetstar'],
    'JX': ['스타룩스항공', 'STARLUX Airlines'],
    'K6': ['캄보디아 앙코르항공', 'Cambodia Angkor Air'],
    'KE': ['대한항공', 'Korean Air'],
    'KL': ['KLM네덜란드항공', 'KLM'],
    'KQ': ['케냐항공', 'Kenya Airways'],
    'KY': ['쿤밍항공', 'Kunming Airlines'],
    'LA': ['LATAM항공', 'LATAM Airlines'],
    'LH': ['루프트한자', 'Lufthansa'],
    'LJ': ['진에어', 'Jin Air'],
    'LO': ['LOT폴란드항공', 'LOT Polish Airlines'],
    'LX': ['스위스국제항공', 'SWISS'],
    'LY': ['엘알항공', 'El Al'],
    'MF': ['샤먼항공', 'XiamenAir'],
    'MH': ['말레이시아항공', 'Malaysia Airlines'],
    'MM': ['피치항공', 'Peach Aviation'],
    'MS': ['이집트항공', 'EgyptAir'],
    'MU': ['중국동방항공', 'China Eastern'],
    'NH': ['전일본공수', 'All Nippon Airways'],
    'NX': ['에어마카오', 'Air Macau'],
    'NZ': ['뉴질랜드항공', 'Air New Zealand'],
    'OK': ['체코항공', 'Czech Airlines'],
    'OM': ['미야트몽골항공', 'MIAT Mongolian Airlines'],
    'OQ': ['충칭항공', 'Chongqing Airlines'],
    'OS': ['오스트리아항공', 'Austrian Airlines'],
    'OZ': ['아시아나항공', 'Asiana Airlines'],
    'PG': ['방콕항공', 'Bangkok Airways'],
    'PR': ['필리핀항공', 'Philippine Airlines'],
    'QF': ['콴타스항공', 'Qantas'],
    'QG': ['시티링크', 'Citilink'],
    'QH': ['밤부항공', 'Bamboo Airways'],
    'QR': ['카타르항공', 'Qatar Airways'],
    'QV': ['라오항공', 'Lao Airlines'],
    'QZ': ['인도네시아에어아시아', 'Indonesia AirAsia'],
    'RS': ['에어서울', 'Air Seoul'],
    'SC': ['산둥항공', 'Shandong Airlines'],
    'SK': ['스칸디나비아항공', 'SAS'],
    'SN': ['브뤼셀항공', 'Brussels Airlines'],
    'SQ': ['싱가포르항공', 'Singapore Airlines'],
    'SU': ['아에로플로트', 'Aeroflot'],
    'SV': ['사우디아항공', 'Saudia'],
    'TG': ['타이항공', 'Thai Airways'],
    'TK': ['터키항공', 'Turkish Airlines'],
    'TP': ['TAP포르투갈항공', 'TAP Air Portugal'],
    'TR': ['스쿠트', 'Scoot'],
    'TU': ['튀니스항공', 'Tunisair'],
    'TW': ['티웨이항공', "T'way Air"],
    'U2': ['이지젯', 'easyJet'],
    'UA': ['유나이티드항공', 'United Airlines'],
    'UO': ['홍콩익스프레스', 'HK Express'],
    'VJ': ['비엣젯항공', 'VietJet Air'],
    'VN': ['베트남항공', 'Vietnam Airlines'],
    'VS': ['버진애틀랜틱', 'Virgin Atlantic'],
    'VY': ['부엘링', 'Vueling'],
    'VZ': ['타이비엣젯', 'Thai VietJet'],
    'W6': ['위즈에어', 'Wizz Air'],
    'Z2': ['필리핀에어아시아', 'Philippines AirAsia'],
    'ZE': ['이스타항공', 'Eastar Jet'],
    'ZG': ['집에어', 'ZIPAIR'],
    'ZH': ['선전항공', 'Shenzhen Airlines'],
  };
  function airlineNamesFor(code) {
    var n = AIRLINE_NAMES[String(code || '').toUpperCase()];
    return n ? (n[0] + ' ' + n[1]) : '';
  }

  function dateInTz(tz, at) {
    var d = at || new Date();
    try {
      var parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit'
      }).formatToParts(d);
      var map = {};
      parts.forEach(function (p) { map[p.type] = p.value; });
      return map.year + '-' + map.month + '-' + map.day;
    } catch (e) {
      return d.toISOString().slice(0, 10);
    }
  }

  function addDays(dateStr, n) {
    var p = dateStr.split('-').map(Number);
    var d = new Date(Date.UTC(p[0], p[1] - 1, p[2] + n));
    return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate());
  }

  function diffDays(a, b) {
    var pa = a.split('-').map(Number), pb = b.split('-').map(Number);
    return Math.round((Date.UTC(pb[0], pb[1] - 1, pb[2]) - Date.UTC(pa[0], pa[1] - 1, pa[2])) / 86400000);
  }

  // ---------------------------------------------------------------------------
  // Affiliate link builders — only the live Klook partner ID (148895) is attached;
  // partner params are added only when a real ID is configured (never placeholder values).
  // ---------------------------------------------------------------------------
  var KLOOK_LOCALE = { ko: 'ko-KR', en: 'en-US', ja: 'ja-JP', zh: 'zh-CN', 'zh-TW': 'zh-TW', fr: 'fr-FR', es: 'es-ES', de: 'de-DE', ru: 'ru-RU', hi: 'en-IN' };
  var KLOOK_DEFAULT_AID = '148895';
  var KLOOK_DEFAULT_ADID = '1680151';
  // v1.0.50 — localized Klook search words (no more English-only queries)
  var KLOOK_WORDS = {
    ko: { fasttrack: '패스트트랙', transfer: '공항 픽업 차량', esim: '여행 eSIM', lounge: '공항 라운지', food: '맛집', tours: '투어', activities: '가볼만한 곳' },
    en: { fasttrack: 'fast track', transfer: 'airport transfer', esim: 'travel eSIM', lounge: 'airport lounge', food: 'food', tours: 'tours', activities: 'things to do' },
    ja: { fasttrack: 'ファストトラック', transfer: '空港送迎', esim: '海外eSIM', lounge: '空港ラウンジ', food: 'グルメ', tours: 'ツアー', activities: '観光' },
    zh: { fasttrack: '快速通道', transfer: '机场接送', esim: '旅游eSIM', lounge: '机场休息室', food: '美食', tours: '游览', activities: '景点' },
    'zh-TW': { fasttrack: '快速通關', transfer: '機場接送', esim: '旅行eSIM', lounge: '機場貴賓室', food: '美食', tours: '遊覽', activities: '景點' },
    fr: { fasttrack: 'coupe-file', transfer: 'transfert aéroport', esim: 'eSIM voyage', lounge: 'salon d’aéroport', food: 'gastronomie', tours: 'excursions', activities: 'activités' },
    es: { fasttrack: 'acceso rápido', transfer: 'traslado aeropuerto', esim: 'eSIM de viaje', lounge: 'sala de aeropuerto', food: 'comida', tours: 'tours', activities: 'actividades' },
    de: { fasttrack: 'Fast Track', transfer: 'Flughafentransfer', esim: 'Reise-eSIM', lounge: 'Flughafen-Lounge', food: 'Essen', tours: 'Touren', activities: 'Aktivitäten' },
    ru: { fasttrack: 'ускоренное прохождение', transfer: 'трансфер из аэропорта', esim: 'туристическая eSIM', lounge: 'лаунж аэропорта', food: 'еда', tours: 'экскурсии', activities: 'развлечения' },
    hi: { fasttrack: 'फास्ट ट्रैक', transfer: 'एयरपोर्ट ट्रांसफ़र', esim: 'यात्रा eSIM', lounge: 'एयरपोर्ट लाउंज', food: 'खाना', tours: 'टूर', activities: 'घूमने की जगहें' }
  };

  function realId(v) {
    var s = String(v == null ? '' : v).trim();
    if (!s || /^your_/i.test(s)) return '';
    return s;
  }

  /** v1.0.50 — direct Klook search URL (locale + localized query + aid & aff_adid), no redirect hop. */
  function klookDirectUrl(query, lang, ids) {
    ids = ids || {};
    var aid = realId(ids.klook) || KLOOK_DEFAULT_AID;
    var adid = realId(ids.klookAffAdid || ids.aff_adid) || KLOOK_DEFAULT_ADID;
    return 'https://www.klook.com/' + (KLOOK_LOCALE[lang] || 'en-US') + '/search/result/?query=' + encodeURIComponent(query) +
      '&aid=' + encodeURIComponent(aid) + '&aff_adid=' + encodeURIComponent(adid);
  }
  function klookWord(lang, kind) {
    var w = KLOOK_WORDS[lang] || KLOOK_WORDS.en;
    return w[kind] || KLOOK_WORDS.en[kind] || '';
  }
  function klookLocalizedQuery(airport, lang, kind) {
    var city = (airport && airport.city && (airport.city[lang] || airport.city.en)) || '';
    var word = klookWord(lang, kind || 'fasttrack');
    return (city + ' ' + word).trim();
  }

  function affiliateLinks(airport, lang, ids) {
    ids = ids || {};
    var l = lang || 'en';
    var cityLocal = (airport && airport.city && (airport.city[l] || airport.city.en)) || (airport && airport.iata) || '';
    var kq = (cityLocal + ' ' + klookWord(l, 'fasttrack')).trim();
    var q = encodeURIComponent(airport.city.en + ' airport fast track');
    var klookAid = realId(ids.klook) || KLOOK_DEFAULT_AID;
    var klookAdid = realId(ids.klookAffAdid || ids.aff_adid) || KLOOK_DEFAULT_ADID;
    var gygPid = realId(ids.getyourguide);
    var tripId = realId(ids.tripcom);
    var klookLink = klookDirectUrl(kq, l, ids);
    var tripQ = encodeURIComponent(cityLocal + ' ' + klookWord(l, 'activities'));
    return {
      klook: klookLink,
      getyourguide: 'https://www.getyourguide.com/s/?q=' + q + (gygPid ? '&partner_id=' + encodeURIComponent(gygPid) : ''),
      tripcom: 'https://www.trip.com/activities/search/?keyword=' + tripQ + (tripId ? '&AllianceID=' + encodeURIComponent(tripId) + '&SID=fasttrackradar' : '')
    };
  }

  /**
   * Asiana Airlines (OZ) merged into Korean Air (KE) on 2026-12-17 — all OZ flight
   * numbers became KE. Returns the matching KE code ("OZ 123" / "oz0123" -> "KE 123")
   * or '' when the query is not an OZ flight number.
   */
  function asianaToKoreanAir(query) {
    var m = /^oz0*(\d+)$/.exec(normFlightCode(query));
    return m ? 'KE ' + m[1] : '';
  }

  function htmlLang(lang) {
    return { ko: 'ko', en: 'en', ja: 'ja', zh: 'zh-Hans', 'zh-TW': 'zh-Hant', fr: 'fr', es: 'es', de: 'de', ru: 'ru', hi: 'hi' }[lang] || 'en';
  }

  return {
    LANGS: LANGS, AIRPORTS: AIRPORTS, COUNTRIES: COUNTRIES, CITIES: CITIES,
    WINDOW_MINUTES: WINDOW_MINUTES, MAX_DAYS_AHEAD: MAX_DAYS_AHEAD, THRESHOLDS: THRESHOLDS,
    DEP_WINDOW_MINUTES: DEP_WINDOW_MINUTES, SECURITY_CAPACITY_FACTOR: SECURITY_CAPACITY_FACTOR,
    DEP_BUFFER_MIN: DEP_BUFFER_MIN,
    seatsForAircraft: seatsForAircraft,
    isWidebody: isWidebody, securityCapacityOf: securityCapacityOf, arrivalBufferFor: arrivalBufferFor,
    generateDemoFlights: generateDemoFlights, generateDemoDepartures: generateDemoDepartures,
    analyzeFlights: analyzeFlights, analyzeDepartures: analyzeDepartures,
    isCodeshareRow: isCodeshareRow, groupPhysicalFlights: groupPhysicalFlights,
    verdictOf: verdictOf, klookPromo: klookPromo,
    scoreFromSeats: scoreFromSeats, waitFromLoad: waitFromLoad, securityWaitFromLoad: securityWaitFromLoad,
    dateInTz: dateInTz, addDays: addDays, diffDays: diffDays, isValidDateStr: isValidDateStr, airportCountry: airportCountry,
    isSameCountryAirport: isSameCountryAirport,
    parseTimeToMinutes: parseTimeToMinutes, fmtTime: fmtTime,
    TIME_BANDS: TIME_BANDS, normBand: normBand, inTimeBand: inTimeBand,
    normQuery: normQuery, normFlightCode: normFlightCode, normTimeQuery: normTimeQuery,
    flightCodeEquals: flightCodeEquals, flightMatchesQuery: flightMatchesQuery,
    suggestFlights: suggestFlights,
    asianaToKoreanAir: asianaToKoreanAir,
    affiliateLinks: affiliateLinks, htmlLang: htmlLang,
    klookDirectUrl: klookDirectUrl, klookWord: klookWord, klookLocalizedQuery: klookLocalizedQuery, KLOOK_LOCALE: KLOOK_LOCALE, KLOOK_WORDS: KLOOK_WORDS,
    FAST_TRACK_AIRPORTS: FAST_TRACK_AIRPORTS, isFastTrackAirport: isFastTrackAirport,
    AIRLINE_NAMES: AIRLINE_NAMES, airlineNamesFor: airlineNamesFor
  };
})(FTR_AIRPORTS_DATA);

export default FTR_CORE;
