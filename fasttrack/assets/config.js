/*
 * FastTrack Radar — site configuration
 * Edit the values below, commit and push. Everything else picks them up automatically.
 */
window.FTR_CONFIG = {
  // Affiliate IDs — replace the placeholder strings with your real IDs.
  //  Klook:        https://affiliate.klook.com  → AID number   (appended as ?aid=...)
  //  GetYourGuide: https://partner.getyourguide.com → partner_id (appended as ?partner_id=...)
  //  Trip.com:     Trip.com affiliate program → AllianceID
  affiliateIds: {
    klook: 'YOUR_KLOOK_AFFILIATE_ID',
    getyourguide: 'YOUR_GETYOURGUIDE_PARTNER_ID',
    tripcom: 'YOUR_TRIPCOM_AFFILIATE_ID'
  },

  // Google AdSense publisher ID, e.g. 'ca-pub-1234567890123456' (leave empty while waiting for approval).
  adsenseClient: '',

  // Base URL of the serverless API (AeroDataBox proxy).
  //   ''  → same-origin "api/arrivals" (works when deployed on Vercel; on GitHub Pages the app
  //          automatically falls back to the built-in demo schedule generator).
  //   'https://your-project.vercel.app' → call the Vercel function from GitHub Pages.
  apiBase: ''
};
