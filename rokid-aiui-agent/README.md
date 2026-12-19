# FastTrack Radar — AIUI agent for Rokid Glasses

AIUI Studio agent that answers "how busy is this airport?" on Rokid Glasses.

- **Departure security / check-in congestion** and **arrival immigration congestion** for 100+ airports, estimated with the same 0–100 model as [fasttrackradar.com](https://www.fasttrackradar.com) from that airport's scheduled flights for its local date.
- Recommended arrival time before departure (2h – 3h depending on congestion).
- Live departure-hall wait for Korean airports (data.go.kr: IIAC T1/T2, KAC domestic), live/modelled TSA wait for 9 US airports, and recent traveler field reports.
- Spoken summary via `speechSynthesis` and a compact monochrome-green card sized for Rokid Glasses.

## Structure

```
app.json              cut-lifetime conversational card agent (INTERNET permission)
pages/index/index.ink the card page (def + schema.data tool definition, logic, UI, styles)
lib/ftr.js            airport resolution, FastTrack Radar API calls, congestion snapshot
lib/core.js           FastTrack Radar congestion model (from the website)
lib/airports.js       airport metadata for 100+ airports (10 languages)
lib/i18n.js           UI labels: en, ko, ja, zh-Hans, zh-Hant
```

## Data sources (public JSON, CORS enabled)

- `GET https://www.fasttrackradar.com/api/departures?airport=ICN&date=YYYY-MM-DD`
- `GET https://www.fasttrackradar.com/api/arrivals?airport=ICN&date=YYYY-MM-DD`
- `GET https://www.fasttrackradar.com/api/kr-congestion?airport=ICN`
- `GET https://www.fasttrackradar.com/api/tsa-wait?airport=JFK`
- `GET https://www.fasttrackradar.com/api/reports?airport=DAD&mode=arrival`
