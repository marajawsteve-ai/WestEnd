West End Ticket Finder — v3 bundle (hidden offers + See Tickets tour calendars + OLT flags)

Files (put all in ONE folder, then open the HTML):

1. west_end_ticket_finder_hidden_offers.html   — the main app (updated UI; byte-identical to the
   "...hidden_offers2.html" you re-uploaded). Open it in Chrome to browse; it loads offers_data.js
   from the same folder.
2. offers_data.js   — fresh full scan snapshot (generated 2026-12-29T22:43Z):
   sites ltd + tt + olt + see, oltRest flags, sitemapStats, 28 seatDeals.
3. offer-hunt.mjs   — scanner (v2). Usage: node offer-hunt.mjs ltd|tt|olt|see|merge
4. offers_scanner.py — Python version of the same scanner for the api/seats backend (v2).
5. seat-verify.mjs  — seat verification via the live apiBase (writes seat_deals.json, merged into
   offers_data.js by `node offer-hunt.mjs merge`).

How to refresh the data yourself:
  node offer-hunt.mjs ltd
  node offer-hunt.mjs tt
  node offer-hunt.mjs olt
  node offer-hunt.mjs see
  node seat-verify.mjs all      (optional — refreshes seatDeals)
  node offer-hunt.mjs merge     (rebuilds offers_data.js)

What's new in this snapshot (hidden pages you were asking about):
- See Tickets tour calendars (sites.see, 16 shows): My First Ballet Cinderella £14.40, Mamma Mia! £21,
  Hamilton £24, Book of Mormon £24, Miss Saigon £24, Matilda £24.60, Les Mis £30 ...
- OLT WP-REST hidden flags (sites.olt.oltRest): ON SALE SOON (Charlie and the Chocolate Factory),
  3 EMBARGOED placeholder shows (titles embargoed until January), 36 ACCESS SHOWS, grid discounts.
- Sitemap universe stats: OLT 12,553 show URLs (67 sitemaps), TodayTix 2,426 London shows,
  LTD 4,086 events / 49,360 booking links.
- 28 seat-verified deals (LTD 13, TodayTix 7, OLT 8).
