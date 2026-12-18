# FastTrack Radar ✈️

**Airport arrival congestion score (0–100) & Fast Track recommendation** — a clean, fast, mobile-first prototype covering **20 major international airports where Fast Track is sold**, in **7 languages** (한국어 · English · 日本語 · 中文 · Français · Español · Deutsch).

- **Live (GitHub Pages):** <https://kibaek0113-hash.github.io/txdenton/fasttrack/>
- **Source:** <https://github.com/kibaek0113-hash/txdenton/tree/main/fasttrack> (folder `fasttrack/` in the `txdenton` repo; the built static site is published to the `gh-pages` branch under `fasttrack/` — existing `guide/`, `ai/`, `news/`, `nav/`, `transit/` routes are untouched).
- **Example:** `?airport=DAD&lang=ko` · `?airport=CXR&lang=ko` · `?airport=BKK&lang=en` · `?airport=CDG&lang=fr`

> Note: the GitHub connection available in this workspace can push to `txdenton` but is not allowed to create new repositories (`Resource not accessible by integration`), so the prototype lives in `txdenton/fasttrack/` instead of a standalone `fasttrack-radar` repo. When you want a standalone repo later, create an empty `fasttrack-radar` repo on GitHub and push the contents of this folder to it — everything is self-contained.

> On GitHub Pages the site runs in **demo schedule mode** (static hosting has no serverless function — the browser falls back to the same deterministic generator built into `assets/core.js`). Deploy the `fasttrack/` folder on Vercel and set `AERODATABOX_API_KEY` to switch to **live AeroDataBox flight schedules**.

---

## 1. What it does

1. Pick **airport** (20 airports, grouped by country), **arrival date** (airport-local today → +10 days), optionally **flight number** or **arrival hour**.
2. For every arrival the app computes the **preceding 60-minute window** (all flights landing within 60 minutes before that flight, inclusive), adds **estimated seats by aircraft type**, applies the **airport immigration capacity weight**, and produces:
   - **Congestion score 0–100**
   - **Verdict**: Smooth (<30) · Moderate (30–54) · Busy (55–74) · **Very Busy — Fast Track Recommended** (75+)
   - **Estimated immigration wait** (minutes) and a **Fast Track Recommendation Card** right below the search/results with **Klook / GetYourGuide / Trip.com** booking buttons (affiliate placeholders).
3. **Hourly congestion chart** (0–23h, click a bar to filter), **flight-by-flight list** (tap any flight to recalculate for its exact window), FAQ, disclaimer, language switcher, shareable URLs (`?airport=DAD&date=2026-12-19&lang=ko`).
4. **SEO**: localized `<title>`/meta description, canonical + hreflang alternates for 7 languages, Open Graph/Twitter tags, JSON-LD `WebApplication` + `FAQPage`, `robots.txt`, `sitemap.xml` (147 airport × language URLs).
5. **Ad slots**: two clearly marked non-intrusive placeholders between the recommendation card, chart and flight list — ready for AdSense.

### Supported airports (20)

| Region | Airports (IATA / ICAO) |
| --- | --- |
| Vietnam | DAD (VVDN) Da Nang · CXR (VVCR) Nha Trang Cam Ranh · PQC (VVPQ) Phu Quoc · SGN (VVTS) Ho Chi Minh City · HAN (VVNB) Hanoi |
| Thailand | BKK (VTBS) Suvarnabhumi · DMK (VTBD) Don Mueang · HKT (VTSP) Phuket · CNX (VTCC) Chiang Mai |
| Indonesia / Philippines | DPS (WADD) Bali · CGK (WIII) Jakarta · MNL (RPLL) Manila · CEB (RPVM) Cebu |
| Europe / Middle East | CDG (LFPG) Paris · LHR (EGLL) London Heathrow · FCO (LIRF) Rome · BCN (LEBL) Barcelona · FRA (EDDF) Frankfurt · DXB (OMDB) Dubai · IST (LTFM) Istanbul |

Each airport in `assets/airports.js` carries: IATA/ICAO code, country, IANA timezone, **immigration capacity weight** (`capacity`, estimated arriving passengers handled per hour), localized city/airport names in 7 languages, and demo route metadata used by the schedule generator.

---

## 2. Project layout

```
index.html            Single-page app shell (SEO meta, JSON-LD, sections)
about.html            About page: how the score works, 20 supported airports, contact
privacy.html          Privacy Policy (cookies, AdSense/DART cookie, affiliate, analytics)
terms.html            Terms of Use & accuracy disclaimer
assets/airports.js    20 airports + 7-language names + demo route pools (UMD)
assets/i18n.js        All UI strings, verdicts, FAQ, disclaimer in 7 languages (UMD)
assets/core.js        Shared engine: seat estimator, demo schedule generator,
                      congestion scoring, date helpers, affiliate URL builder (UMD)
assets/config.js      Affiliate IDs · AdSense client · API base  ← edit here
assets/app.js         UI rendering, routing (URL params), API fetch + local fallback
assets/styles.css     Mobile-first design system (no external fonts/CSS)
api/arrivals.js       Vercel serverless function: AeroDataBox proxy + cache + demo fallback
vercel.json           Vercel config (maxDuration, asset cache headers)
tests/core.test.js    14 unit tests (node --test, zero dependencies)
robots.txt, sitemap.xml, favicon.svg
```

Zero build step, zero runtime dependencies — plain HTML/CSS/JS.

---

## 3. Backend API: `/api/arrivals`

```
GET /api/arrivals?airport=DAD&date=2026-12-19
```

Returns:

```json
{
  "airport": "DAD",
  "date": "2026-12-19",
  "source": "aerodatabox",        // or "demo"
  "reason": "no_api_key",         // only in demo mode: no_api_key | api_error | no_upstream_flights | static
  "generatedAt": "2026-12-18T03:30:00.000Z",
  "flights": [
    { "flight": "VJ 624", "airline": "VJ", "origin": "ICN", "minutes": 580,
      "time": "09:40", "aircraft": "Airbus A321neo", "seats": 220 }
  ]
}
```

- **Live source:** AeroDataBox via RapidAPI. The function calls
  `GET https://aerodatabox.p.rapidapi.com/flights/airports/iata/{IATA}/{date}T00:00/{date}T11:59`
  and the 12:00–23:59 window (AeroDataBox's max window is 12 h) with
  `direction=Arrival&withLeg=true&withCancelled=false&withCodeshared=false&withCargo=false&withPrivate=false`.
  Seat counts are estimated from `aircraft.model/code` (`core.seatsForAircraft`).
- **International arrivals only:** flights whose `departure.airport.countryCode` matches the arrival airport's country (`AIRPORTS[iata].country`, e.g. `VN` for DAD) are domestic and are excluded from the list and congestion score, because domestic passengers do not pass through passport control. Flights with a missing/unknown departure country are kept.
- **Caching:** two layers so 1,000 visitors trigger ~1 upstream call per airport+date:
  - CDN/edge: `Cache-Control: public, s-maxage=28800, stale-while-revalidate=86400` (8 h) plus `CDN-Cache-Control` / `Vercel-CDN-Cache-Control` (8 h)
  - Warm-lambda memory: `Map` keyed by `airport|date`, 8 h TTL. Failures are cached only 5 minutes to avoid hammering a failing upstream.
- **Demo fallback:** when `AERODATABOX_API_KEY` is missing → `source:"demo", reason:"no_api_key"`; when AeroDataBox errors/rate-limits → `source:"demo", reason:"api_error"`; when upstream returns 0 flights → `reason:"no_upstream_flights"`.
  Demo schedules are **deterministic** per `airport + date` (seeded PRNG, realistic carrier/route pools, hourly wave patterns, aircraft mix) so the same date always shows the same flights for everyone.
  The UI shows a subtle amber banner: *"Demo schedule mode — connect AeroDataBox API key for live flights."* (localized).

### Where to plug in `AERODATABOX_API_KEY`

1. Create a free RapidAPI account and subscribe to **AeroDataBox** (<https://rapidapi.com/aerodatabox/api/aerodatabox>). Copy your `X-RapidAPI-Key`.
2. **Vercel (recommended for live data + the serverless API):**
   - Go to <https://vercel.com/new> → import `kibaek0113-hash/txdenton` → before deploying, open **Root Directory** → **Edit** → select `fasttrack` → Framework Preset: **Other**, no build command → **Deploy**.
   - Project → **Settings → Environment Variables** → add
     `AERODATABOX_API_KEY = <your RapidAPI key>` (Production, Preview, Development) → **Redeploy**.
   - Check: `https://<your-project>.vercel.app/api/arrivals?airport=DAD&date=<tomorrow>` should return `"source":"aerodatabox"`.
   - This creates a new Vercel project and does not touch the existing `txdenton.vercel.app` relay deployment.
3. **Keep GitHub Pages as the public URL while hosting the API on Vercel (optional):**
   edit `assets/config.js` → `apiBase: 'https://<your-project>.vercel.app'` and push. GitHub Pages will then call the Vercel function (CORS is enabled with `Access-Control-Allow-Origin: *`). If the call fails, the app silently falls back to the client-side demo generator.

---

## 4. Where to plug in affiliate IDs (Klook / GetYourGuide / Trip.com)

Open **`assets/config.js`** and replace the placeholders:

```js
window.FTR_CONFIG = {
  affiliateIds: {
    klook: 'YOUR_KLOOK_AFFILIATE_ID',             // → ?aid=...
    getyourguide: 'YOUR_GETYOURGUIDE_PARTNER_ID', // → ?partner_id=...
    tripcom: 'YOUR_TRIPCOM_AFFILIATE_ID'          // → AllianceID=...&SID=fasttrackradar
  },
  adsenseClient: '',   // e.g. 'ca-pub-1234567890123456'
  apiBase: ''          // '' = same-origin /api/arrivals
};
```

Links are built in `core.affiliateLinks(airport, lang, ids)` (`assets/core.js`) as search URLs for `"<City> airport fast track"` with the airport's localized landing page on Klook (e.g. `klook.com/ko-KR/search/result/?query=...&aid=...`). To point at specific product pages per airport instead, add a `links` field to the airport object in `assets/airports.js` and use it in `affiliateLinks()`. All booking buttons already open in a new tab with `rel="noopener sponsored nofollow"`.

**AdSense:** once your site is approved, paste your publisher ID into `adsenseClient` (`assets/config.js`), load the AdSense script once in `index.html`, and replace the two `<div class="ad-slot">` placeholders with `<ins class="adsbygoogle">` units. The slots sit between the recommendation card, chart and flight list, away from the buttons to stay policy-friendly.

---

## 5. Tuning the congestion model

All in `assets/core.js` (top):

```js
var WINDOW_MINUTES = 60;   // preceding arrival window
var SCORE_K = 1.6;         // score = 100 * (1 - e^(-load * K)), load = window seats / airport capacity
var THRESHOLDS = { busy: 55, veryBusy: 75, moderate: 30 };
var MAX_DAYS_AHEAD = 10;
```

- `capacity` per airport (passengers/hour) lives in `assets/airports.js`.
- Estimated queue wait: `5 + load * 52` minutes, clamped 5–90.
- Aircraft seat table: `seatsForAircraft()` in `assets/core.js` (also maps AeroDataBox aircraft codes such as `A359`, `B789`, `B77W`, `A21N`).

---

## 6. Local run & tests

```bash
npm test          # 14 unit tests: data, i18n parity, demo generator, scoring, API handler, domestic-arrival filter
```

- Static preview: open `index.html` via any static server (e.g. `python3 -m http.server`) — it tries `api/arrivals`, gets a 404, and uses the built-in demo generator.
- Serverless preview: `npx vercel dev` (uses `api/arrivals.js`).

---

## 7. Disclaimers

Congestion scores and wait times are estimates from published flight schedules (AeroDataBox; demo schedules are synthetic). Actual queues vary with delays, desk staffing and passenger mix. Some low-cost carriers may be missing from upstream data. This site may earn commissions through affiliate links.
