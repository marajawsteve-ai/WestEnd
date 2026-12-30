/* offer-hunt.mjs — hidden/unadvertised offer-page discovery for
   LTD (londontheatredirect.com), TodayTix (todaytix.com), OLT (officiallondontheatre.com)
   Usage: node offer-hunt.mjs ltd|tt|olt|see|merge
   v2: + OLT WP-REST flags (oltRest: on-sale-soon / access-only / embargoed / new-to-OLT) across all
        188 show posts + sitemap-universe stats (sitemapStats) + See Tickets tour-calendar scan (see).
   Public GETs only, gentle pacing, soft-404 aware. Writes offers_<site>.json; merge -> offers_data.js */
import fs from 'fs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36';
const site = process.argv[2] || '';
const SITES = {
  ltd: {
    key: 'ltd', label: 'London Theatre Direct', badge: 'ltd', origin: 'https://www.londontheatredirect.com',
    showPaths: ['musical/wicked-tickets', 'musical/the-lion-king-tickets', 'musical/hamilton-tickets', 'musical/dirty-dancing-london-tickets'],
    candidates: ['offers', 'deals', 'sale', 'discounts', 'cheap-tickets', 'last-minute', 'exclusive', 'exclusive-prices', 'vouchers', 'gift-vouchers', 'promo-codes', 'offer-codes', 'january-sale', 'boxing-day-sale', 'black-friday', 'summer-sale', 'christmas-offers', 'price-promise', 'best-price-guarantee', 'competitions', 'newsletter-offer', 'refer-a-friend', 'student-discounts', 'group-bookings']
  },
  tt: {
    key: 'tt', label: 'TodayTix', badge: 'tt', origin: 'https://www.todaytix.com',
    showPaths: ['london/shows/313', 'london/shows/302', 'london'],
    candidates: ['offers', 'london/offers', 'deals', 'sale', 'lottery', 'london/lottery', 'rush', 'london/rush', 'last-minute', 'london/last-minute', 'discount-codes', 'promo-codes', 'exclusive-offers', 'cheap-tickets', 'london/cheap-tickets', 'gift-cards', 'referral', 'student', 'london/offers/all', 'london/deals', 'tickets-under-50', 'budget-tickets', 'flash-sale', 'seasonal-offers']
  },
  olt: {
    key: 'olt', label: 'Official London Theatre', badge: 'olt', origin: 'https://officiallondontheatre.com',
    showPaths: ['show/wicked-73606', 'show/les-miserables-76782', 'show/hamilton-tickets-366811'],
    candidates: ['offers', 'deals', 'discounts', 'get-into-london-theatre', 'get-into-london-theatre/', 'sale', 'cheap-tickets', 'last-minute', 'winter-offers', 'january-sale', 'tickets', 'offers/tickets', 'discount-tickets', 'kids-week', 'kids-week/', 'family-offers', 'seasonal-offers', 'gift-vouchers', 'promo-codes', 'black-friday', 'cyber-monday', 'two-for-one', 'price-guide']
  }
};

// v2: See Tickets tour-calendar pages (moved off tksonline.seetickets.com -> /n/tour & /c2/tour).
// Each page embeds its whole schedule as `events.push({...})` - parsed by parseSeeEvents().
const SEE_SHOWS = [
  ['Les Miserables', 'https://www.seetickets.com/n/tour/les-miserables/935'],
  ['Hamilton', 'https://www.seetickets.com/n/tour/hamilton/1002'],
  ['The Phantom of the Opera', 'https://www.seetickets.com/c2/tour/the-phantom-of-the-opera/lu-12596'],
  ['Wicked', 'https://www.seetickets.com/c2/tour/wicked/av-13573'],
  ['The Lion King', 'https://www.seetickets.com/c2/tour/disney-s-the-lion-king/av-13537'],
  ['Matilda', 'https://www.seetickets.com/c2/tour/matilda-the-musical/lu-12625'],
  ['The Book of Mormon', 'https://www.seetickets.com/n/tour/the-book-of-mormon/980'],
  ['Mamma Mia!', 'https://www.seetickets.com/n/tour/mamma-mia-/1023'],
  ['Miss Saigon', 'https://www.seetickets.com/n/tour/miss-saigon/1320'],
  ['Jesus Christ Superstar', 'https://www.seetickets.com/c2/tour/jesus-christ-superstar/lu-14267'],
  ['Billy Elliot', 'https://www.seetickets.com/c2/tour/billy-elliot-the-musical/lu-13006'],
  ['Death Note: The Musical', 'https://www.seetickets.com/c2/tour/death-note-the-musical/s-14247'],
  ['Cinderella (Buttons Undone)', 'https://www.seetickets.com/n/tour/cinderella-buttons-undone-/1314'],
  ['High School Musical', 'https://www.seetickets.com/n/tour/high-school-musical/1257'],
  ['New Adventures: Cinderella', 'https://www.seetickets.com/c2/tour/new-adventures-cinderella/t-14235'],
  ['My First Ballet: Cinderella', 'https://www.seetickets.com/c2/tour/my-first-ballet-cinderella/t-14805'],
];

const KW = /offer|deal|sale|discount|promo|voucher|cheap|last.minute|lottery|rush|exclusive|friday|monday|kids.week|two.for.one|get.into|january|boxing|christmas|summer|winter|flash|budget|under.\d+/i;
const MARKERS = /(exclusive|offer ends|ends soon|save up to|up to \d+% off|from £\d+|limited time|for a limited|sale now on|discount|voucher|promo code|offer code|best price|price promise)/gi;
const PRICE = /£\s?\d+(?:\.\d{2})?/g;

const T = () => { const c = new AbortController(); setTimeout(() => c.abort(new Error('timeout')), 9000); return c.signal; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function runPool(items, n, fn) { const out = new Array(items.length); let i = 0;
  const workers = new Array(Math.min(n, items.length)).fill(0).map(async () => { while (i < items.length) { const idx = i++; out[idx] = await fn(items[idx], idx); } });
  await Promise.all(workers); return out; }
const get = async (url, text = true) => {
  try {
    const r = await fetch(url, { signal: T(), headers: { 'user-agent': UA, accept: 'text/html,application/json;q=0.9,*/*;q=0.8' }, redirect: 'follow' });
    const body = text ? await r.text() : '';
    return { st: r.status, url: r.url, len: body.length, body };
  } catch (e) { return { st: 0, url, len: 0, body: '', err: String(e.message || e) }; }
};
const titleOf = b => { const m = /<title[^>]*>([\s\S]{0,200}?)<\/title>/i.exec(b); return m ? m[1].replace(/\s+/g, ' ').trim() : ''; };
const metaDesc = b => { const m = /<meta[^>]+name=["']description["'][^>]+content=["']([^"']{0,220})/i.exec(b) || /<meta[^>]+content=["']([^"']{0,220})["'][^>]+name=["']description["']/i.exec(b); return m ? m[1] : ''; };
const sig = r => `${r.st}:${r.len >> 8}:${(titleOf(r.body) || '').slice(0, 60).toLowerCase()}`;

async function run(siteKey) {
  const DBG = s => { try { fs.appendFileSync('hunt-debug.log', `${new Date().toISOString()} [${siteKey}] ${s}\n`); } catch (e) {} };
  try {
  const S = SITES[siteKey];
  DBG('start');
  const R = { site: siteKey, label: S.label, origin: S.origin, generated: new Date().toISOString(), robots: null, sitemapUrls: 0, discovered: [], pages: [], errors: [] };
  const seen = new Set();

  // robots.txt
  const rb = await get(`${S.origin}/robots.txt`);
  let robotsPaths = [];
  if (rb.st === 200 && /user-agent|disallow|sitemap/i.test(rb.body)) {
    R.robots = { st: rb.st, disallows: (rb.body.match(/Disallow:\s*(\/[^\s]*)/gi) || []).map(x => x.replace(/Disallow:\s*/i, '')).slice(0, 40) };
    robotsPaths = R.robots.disallows.filter(p => KW.test(p));
    const sm = /Sitemap:\s*(\S+)/i.exec(rb.body);
    if (sm) { R.sitemapSeed = sm[1]; }
  }

  // sitemap (seed from robots or default)
  const smUrls = new Set([R.sitemapSeed || `${S.origin}/sitemap.xml`, `${S.origin}/sitemap_index.xml`].filter(Boolean));
  let fetchedMaps = 0;
  for (const smu of [...smUrls]) {
    if (fetchedMaps >= 4) break;
    const smr = await get(smu);
    fetchedMaps++;
    if (smr.st !== 200) continue;
    const locs = [...smr.body.matchAll(/<loc>([^<]+)<\/loc>/gi)].map(m => m[1]).slice(0, 2000);
    for (let l of locs) {
      if (/\.gz($|\?)/i.test(l)) continue;
      if (fetchedMaps < 4 && /sitemap/i.test(l) && locs.length < 60 && !smUrls.has(l)) { smUrls.add(l); continue; }
      const p = l.replace(S.origin, '').replace(/^https?:\/\/[^/]+/, '');
      if (p.length > 2 && KW.test(p) && !seen.has(p) && seen.size < 400) {
        seen.add(p);
        R.discovered.push({ path: p, via: 'sitemap', url: l });
      }
    }
    await sleep(250);
  }
  R.sitemapUrls = fetchedMaps;

  // robots disallow hits (hidden-by-robots pages)
  for (const p of robotsPaths) {
    if (!seen.has(p)) { seen.add(p); R.discovered.push({ path: p, via: 'robots.txt (noindex/disallow)', url: S.origin + p }); }
  }

  // wordlist candidates
  for (const c of S.candidates) {
    if (!seen.has('/' + c)) { seen.add('/' + c); R.discovered.push({ path: '/' + c, via: 'wordlist', url: `${S.origin}/${c}` }); }
  }

  // homepage (ad-linkage reference)
  const home = await get(S.origin + '/');
  const homeBody = home.body || '';

  // soft-404 baseline
  const base404 = await get(`${S.origin}/zz-probe-not-a-real-page-${Date.now() % 100000}`);
  const baseSig = sig(base404);

  // fetch candidates (cap 34)
  const cands = R.discovered.slice(0, 34);
  R.discovered = R.discovered.slice(34);
  for (const d of cands) {
    const r = await get(d.url);
    if (r.st !== 200 || !r.body) { if (r.st) R.errors.push(`${d.path} -> ${r.st}`); await sleep(220); continue; }
    const s = sig(r);
    if (s === baseSig) { R.errors.push(`${d.path} -> soft-404`); await sleep(220); continue; } // soft 404
    if (r.len < 600) { R.errors.push(`${d.path} -> tiny ${r.len}b`); await sleep(220); continue; }
    const title = titleOf(r.body);
    if (/not\s+found|404|no\s+results/i.test(title) && !MARKERS.test(title)) { R.errors.push(`${d.path} -> nf-title`); await sleep(220); continue; }
    const markers = (r.body.match(MARKERS) || []).slice(0, 8);
    const prices = [...new Set((r.body.match(PRICE) || []).slice(0, 12))];
    const linkedFromHome = homeBody.includes(d.path) || homeBody.includes(d.path.replace(/^\//, ''));
    R.pages.push({
      path: d.path, url: d.url, title, meta: metaDesc(r.body), discoveredVia: d.via,
      linkedFromHome, unadvertised: !linkedFromHome,
      markerCount: markers.length, markers: [...new Set(markers.map(m => m.toLowerCase()))].slice(0, 6),
      prices: prices.slice(0, 6), len: r.len,
      interest: markers.length * 2 + (prices.length ? 3 : 0) + (!linkedFromHome ? 2 : 0)
    });
    await sleep(220);
  }
  R.pages.sort((a, b) => b.interest - a.interest);

  // show-page campaign markers (per preset)
  R.showFlags = [];
  for (const sp of S.showPaths.slice(0, 4)) {
    const r = await get(`${S.origin}/${sp}`);
    if (r.st === 200 && r.body) {
      const t = titleOf(r.body);
      const flags = [...new Set((r.body.match(/(exclusive prices|offer ends|ends soon|save up to \d+%|up to \d+% off|from £\d+|flash sale|limited availability)/gi) || []).map(x => x.toLowerCase()))].slice(0, 5);
      if (flags.length) R.showFlags.push({ path: '/' + sp, title: t.slice(0, 110), flags });
    }
    await sleep(220);
  }
  // ---- SEAT EVIDENCE PASS (offers that actually have seats/listings) ----
  try {
    if (siteKey === 'ltd') {
      // collect show slugs from offer pages + campaign shows
      const slugRe = /href="\/([a-z-]+\/[a-z0-9-]+-tickets)"/gi;
      const slugs = new Set();
      for (const p of R.pages) {
        if (!/discounts|last-minute|offers|sale|deals/i.test(p.path)) continue;
        const r2 = await get(S.origin + p.path);
        for (const m of r2.body.matchAll(slugRe)) slugs.add(m[1]);
        await sleep(220);
      }
      for (const sf of R.showFlags) slugs.add(sf.path.replace(/^\//, ''));
      const showList = [...slugs].slice(0, 8);
      R.seats = await runPool(showList, 4, async (slug) => {
        const sp = await get(`${S.origin}/${slug}`);
        const title = titleOf(sp.body).replace(/\s*\|.*$/, '');
        const perfs = [];
        const seenPf = new Set();
        for (const m of sp.body.matchAll(/(\/booking\/(?:[a-z0-9-]+\/)?(\d{2})-(\d{4})\/(\d+))/g)) {
          if (seenPf.has(m[4])) continue; seenPf.add(m[4]);
          perfs.push({ href: m[1], month: m[2], year: m[3], perfId: m[4] });
          if (perfs.length >= 2) break;
        }
        const perfData = await runPool(perfs, 2, async (p) => {
          const av = await get(`https://spdp.londontheatredirect.com/seating-plan/availability?p=${p.perfId}&locale=en-GB`);
          let avj = null; try { avj = JSON.parse(av.body); } catch (e) {}
          const ts = (avj && avj.Ts) || [];
          let cheapest = null; let discounted = 0;
          for (const t of ts) {
            if (cheapest === null || (t.SP || 1e9) < cheapest.SP) cheapest = { SP: t.SP, FP: t.FP, seat: t.Iid, Tid: t.Tid };
            if (typeof t.FP === 'number' && typeof t.SP === 'number' && t.SP < t.FP) discounted++;
          }
          return { perfId: p.perfId, month: p.month, year: p.year, deepLink: S.origin + p.href, seatCount: ts.length, cheapest: cheapest && cheapest.SP, cheapestSeat: cheapest && cheapest.seat, faceValue: cheapest && cheapest.FP, discountedSeats: discounted };
        });
        const live = perfData.filter(p => p.seatCount > 0);
        const best = live.slice().sort((a, b) => (a.cheapest || 1e9) - (b.cheapest || 1e9))[0] || null;
        return { slug, showUrl: `${S.origin}/${slug}`, title, performances: perfData, hasSeats: live.length > 0, bestCheapest: best && best.cheapest, bestDeepLink: best && best.deepLink, bestSeatCount: best && best.seatCount, bestSeat: best && best.cheapestSeat, bestMonth: best && best.month, discountedTotal: perfData.reduce((n, p) => n + (p.discountedSeats || 0), 0) };
      });
      R.seats.sort((a, b) => (a.hasSeats ? 0 : 1) - (b.hasSeats ? 0 : 1) || (a.bestCheapest || 1e9) - (b.bestCheapest || 1e9));
    } else if (siteKey === 'tt') {
      // card-slice the /london hub (show links repeat per card: poster + title — slice to next DIFFERENT slug)
      const hub = await get(`${S.origin}/london`);
      if (hub.st === 200) {
        const re = /href="(\/london\/shows\/[0-9]+-[a-z0-9-]+)"/g;
        const matches = [...hub.body.matchAll(re)];
        const listings = [];
        const seenL = new Set();
        for (let i = 0; i < matches.length; i++) {
          const url = matches[i][1];
          const slug = url.split('/shows/')[1];
          if (seenL.has(slug)) continue;
          seenL.add(slug);
          let j = i + 1;
          while (j < matches.length && matches[j][1].split('/shows/')[1] === slug) j++;
          const card = hub.body.slice(matches[i].index, j < matches.length ? matches[j].index : matches[i].index + 3000);
          const pr = /£(\d+(?:\.\d{2})?)/.exec(card);
          const nm = /\d+-(.+)$/.exec(url);
          listings.push({ show: nm ? nm[1].replace(/-/g, ' ') : slug, url: S.origin + url, from: pr ? Number(pr[1]) : null });
          if (listings.length >= 14) break;
        }
        R.listings = listings.filter(l => l.from !== null).sort((a, b) => a.from - b.from);
      }
    } else if (siteKey === 'olt') {
      // OLT: live-listing evidence from show pages (real 'from £X' prices + book CTA)
      const hub = await get(`${S.origin}/offers`);
      const slugs = [];
      const seenL = new Set();
      if (hub.st === 200) for (const m of hub.body.matchAll(/href="(\/show\/[a-z0-9-]+)/g)) { if (!seenL.has(m[1])) { seenL.add(m[1]); slugs.push(m[1]); } }
      for (const sf of R.showFlags) { const sp2 = '/' + sf.path.replace(/^\//, ''); if (!seenL.has(sp2)) { seenL.add(sp2); slugs.push(sp2); } }
      R.seatDbg = { hubSt: hub.st, slugCount: slugs.length };
      R.listings = await runPool(slugs.slice(0, 8), 4, async (sl) => {
        const r2 = await get(S.origin + sl + '/');
        const froms = [...r2.body.matchAll(/from\s?£(\d+(?:\.\d{2})?)/gi)].map(x => Number(x[1]));
        (R.seatDbg.perSlug = R.seatDbg.perSlug || []).push({ sl, st: r2.st, len: r2.len, fromN: froms.length });
        const from = froms.length ? Math.min(...froms) : null;
        const t = titleOf(r2.body).replace(/\s*\|.*$/, '');
        return { show: t || sl, url: S.origin + sl + '/', from, hasBook: /\b(book|buy)\b.*\b(now|tickets)\b|select.{0,30}(date|performance)/i.test(r2.body) };
      });
      R.listings = R.listings.filter(l => l.from !== null).sort((a, b) => a.from - b.from);
    }
  } catch (e) { R.seatPassErr = String(e && (e.message || e)); }

  // ---- v2 recon: OLT WP-REST flags + sitemap-universe stats ----
  try {
    if (siteKey === 'olt') await enrichOlt(R);
    await enrichSitemaps(siteKey, R);
  } catch (e) { R.enrichErr = String(e && (e.message || e)); }

  fs.writeFileSync(`offers_${siteKey}.json`, JSON.stringify(R, null, 1), 'utf8');
  console.log(`[${siteKey}] pages:${R.pages.length} showFlags:${R.showFlags.length} discovered(unsent):${R.discovered.length} errs:${R.errors.length}`);
  DBG('done');
  } catch (e) { try { fs.appendFileSync('hunt-debug.log', `${new Date().toISOString()} [${siteKey}] CRASH ${e && (e.stack || e.message)}\n`); } catch (e2) {} console.log('CRASH: ' + (e && e.message)); }
}

// ===================== v2 additions =====================
// See Tickets tour-calendar (cheap source) + OLT WP-REST flags + sitemap-universe stats

function parseSeeEvents(html) {
  const re = /events\.push\(\{([\s\S]*?)\}\);/g; const evs = []; let m;
  while ((m = re.exec(html))) {
    const b = m[1];
    const g = k => { const mm = b.match(new RegExp(k + ':\\s*"([^"]*)"')); return mm ? mm[1] : null; };
    const nd = b.match(/date:\s*new Date\((\d+),\s*(\d+),\s*(\d+),\s*(\d+),\s*(\d+)/);
    const av = b.match(/availability:\s*(\d+)/);
    const desc = (g('description') || '').replace(/&#xA3;|&#163;|&pound;/g, '£');
    const price = parseFloat(desc.replace(/[^0-9.]/g, ''));
    evs.push({ id: g('id'), time: g('name'), href: g('href'), offers: /true/i.test(g('offers') || ''), availability: av ? +av[1] : null, price: isNaN(price) ? null : price,
      date: nd ? `${nd[1]}-${String(+nd[2] + 1).padStart(2, '0')}-${String(+nd[3]).padStart(2, '0')}` : null });
  }
  return evs;
}

async function runSee() {
  const R = { site: 'see', label: 'See Tickets (tour calendars)', badge: 'see', origin: 'https://www.seetickets.com', generated: new Date().toISOString(), shows: [], errors: [] };
  for (const [name, url] of SEE_SHOWS) {
    const r = await get(url);
    if (r.st !== 200 || !r.body) { R.errors.push(name + ' -> ' + r.st); await sleep(300); continue; }
    const evs = parseSeeEvents(r.body);
    if (!evs.length) { R.errors.push(name + ' -> no events (soft-404)'); await sleep(300); continue; }
    const priced = evs.filter(e => e.price != null);
    const min = priced.length ? Math.min(...priced.map(e => e.price)) : null;
    const minDates = priced.filter(e => e.price === min).map(e => e.date).sort();
    const dates = priced.map(e => e.date).sort();
    const months = {};
    for (const e of priced) { const k = (e.date || '').slice(0, 7); const mm = months[k] || (months[k] = { n: 0, min: 1e9 }); mm.n++; if (e.price < mm.min) mm.min = e.price; }
    const cheap = priced.slice().sort((a, b) => a.price - b.price || (a.date < b.date ? -1 : 1)).slice(0, 5).map(e => ({ date: e.date, time: e.time, price: e.price, availability: e.availability, offers: e.offers, href: e.href }));
    R.shows.push({ name, url, n: evs.length, min, minDates: minDates.slice(0, 3), first: dates[0], last: dates[dates.length - 1], offersTrue: evs.filter(e => e.offers).length, months, cheap });
    await sleep(300);
  }
  R.shows.sort((a, b) => (a.min == null ? 1e9 : a.min) - (b.min == null ? 1e9 : b.min));
  R.counts = { shows: R.shows.length, errors: R.errors.length };
  fs.writeFileSync('offers_see.json', JSON.stringify(R, null, 1), 'utf8');
  console.log(`[see] shows:${R.shows.length} errs:${R.errors.length}`);
}

// OLT WordPress REST: all `show` posts with ACF flags the site UI never shows
// (on-sale-soon, access-show-only, embargoed placeholders, new-to-OLT, ...) + /olt/v1/shows grid.
async function enrichOlt(R) {
  const o = { wpTotal: null, onSaleSoon: [], accessShowOnly: [], embargoed: [], newToOlt: [], recentlyAdded: [], hideFromTokensFeed: 0, hideFromCampaignGrid: 0, forceSpecialOffer: 0, grid: [] };
  const ent = s => String(s || '').replace(/&#8211;/g, '–').replace(/&#8217;/g, "'").replace(/&#038;/g, '&').replace(/&amp;/g, '&');
  let all = [];
  for (let page = 1; page <= 3; page++) {
    const r = await get(`https://officiallondontheatre.com/wp-json/wp/v2/show?per_page=100&page=${page}&_fields=id,slug,title,link,acf,date,modified`);
    if (r.st !== 200) break;
    try { const j = JSON.parse(r.body); if (!Array.isArray(j) || !j.length) break; all = all.concat(j); if (j.length < 100) break; } catch (e) { break; }
    await sleep(200);
  }
  o.wpTotal = all.length;
  for (const s of all) {
    const a = s.acf || {}; const title = ent((s.title && s.title.rendered) || '');
    if (a.show_on_sale_soon) o.onSaleSoon.push({ slug: s.slug, title, previewsFrom: a.show_previews_from || null, opening: a.show_opening_night || null, closing: a.show_closing_night || null, onSaleFrom: a.show_on_sale_from || null, message: ent(a.show_message_before_onsale || ''), tourIds: (a.show_ticket_tour_ids || []).map(t => t.show_tour_id).filter(Boolean) });
    if (a.show_access_show_only) o.accessShowOnly.push({ slug: s.slug, title, opening: a.show_opening_night || null, closing: a.show_closing_night || null });
    if (/embargo/i.test(s.slug)) o.embargoed.push({ slug: s.slug, title, opening: a.show_opening_night || null, closing: a.show_closing_night || null });
    if (a.show_hide_from_theatre_tokens_feed) o.hideFromTokensFeed++;
    if (a.show_hide_from_campaign_grid) o.hideFromCampaignGrid++;
    if (a.show_force_special_offer) o.forceSpecialOffer++;
    if (a.show_new_to_olt_from) o.newToOlt.push({ slug: s.slug, title, from: a.show_new_to_olt_from, to: a.show_new_to_olt_to || null });
  }
  const cut = new Date(Date.now() - 14 * 864e5).toISOString().slice(0, 10);
  o.recentlyAdded = all.filter(s => (s.date || '') >= cut).sort((a, b) => (b.date || '').localeCompare(a.date || '')).slice(0, 20).map(s => ({ slug: s.slug, title: ent((s.title || {}).rendered || ''), date: s.date }));
  try {
    const g = await get('https://officiallondontheatre.com/wp-json/olt/v1/shows');
    const body = (JSON.parse(g.body).html) || ''; const arts = body.split('<article').slice(1);
    o.grid = arts.map(a => ({ id: (a.match(/data-post-id="(\d+)"/) || [])[1], name: ent((a.match(/data-name="([^"]*)"/) || [])[1]), genres: (a.match(/data-genres="([^"]*)"/) || [])[1] || '', min: +(a.match(/data-min-price="([^"]*)"/) || [])[1] || null, max: +(a.match(/data-max-price="([^"]*)"/) || [])[1] || null, discount: +(a.match(/data-discount="([^"]*)"/) || [])[1] || 0, offerStart: (a.match(/data-offer-start="([^"]*)"/) || [])[1] || '', offerEnd: (a.match(/data-offer-end="([^"]*)"/) || [])[1] || '' })).filter(x => x.name);
  } catch (e) { o.gridErr = String((e && e.message) || e); }
  try { const ev = await get('https://officiallondontheatre.com/wp-json/olt/v1/events'); if (ev.st >= 400) o.eventsErr = ev.st + ' ' + (ev.body || '').slice(0, 160); } catch (e) {}
  R.oltRest = o;
}

// Sitemap-universe stats: how many show pages exist vs what the app tracks; OLT latest-lastmod watch.
async function enrichSitemaps(siteKey, R) {
  try {
    if (siteKey === 'olt') {
      const idx = await get('https://officiallondontheatre.com/sitemap_index.xml');
      const sms = [...new Set([...idx.body.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]).filter(u => /show-sitemap\d+\.xml/.test(u)))];
      const rows = [];
      for (let i = 0; i < sms.length; i += 6) {
        const batch = await Promise.all(sms.slice(i, i + 6).map(u => get(u)));
        for (const r of batch) { if (r.st !== 200) continue; for (const m of r.body.matchAll(/<loc>([^<]+)<\/loc>\s*<lastmod>([^<]+)<\/lastmod>/g)) rows.push({ loc: m[1], lm: m[2] }); }
        await sleep(120);
      }
      rows.sort((a, b) => (b.lm || '').localeCompare(a.lm || ''));
      R.sitemapStats = { showSitemaps: sms.length, showUrls: rows.length, unique: new Set(rows.map(x => x.loc)).size, latest: rows.slice(0, 12) };
    } else if (siteKey === 'tt') {
      const r = await get('https://www.todaytix.com/todaytix.com-sitemap.xml');
      if (r.st === 200) { const locs = [...r.body.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]); const lon = locs.filter(l => /\/london\/shows\//.test(l)); R.sitemapStats = { total: locs.length, londonShows: lon.length }; }
    } else if (siteKey === 'ltd') {
      const r = await get('https://www.londontheatredirect.com/events-sitemap.xml');
      if (r.st === 200) { const events = (r.body.match(/<loc>/g) || []).length; const b = await get('https://www.londontheatredirect.com/booking-sitemap.xml'); R.sitemapStats = { events, booking: b.st === 200 ? (b.body.match(/<loc>/g) || []).length : null }; }
    }
  } catch (e) { R.sitemapErr = String((e && e.message) || e); }
}

function merge() {
  const out = { generated: new Date().toISOString(), source: 'offer-hunt.mjs (robots.txt + sitemap + soft-404-aware path probing)', sites: {} };
  for (const k of ['ltd', 'tt', 'olt']) {
    let d;
    try { d = JSON.parse(fs.readFileSync(`offers_${k}.json`, 'utf8')); } catch (e) { out.sites[k] = { label: SITES[k].label, origin: SITES[k].origin, badge: SITES[k].badge, signals: [], pages: [], note: 'not scanned yet — run: node offer-hunt.mjs ' + k }; continue; }
    // template-noise filter: drop pages sharing the modal marker-set AND modal price-set (Next.js boilerplate)
    const mset = new Map(), pset = new Map();
    for (const p of d.pages || []) { const m = (p.markers || []).join('|'), q = (p.prices || []).join('|'); mset.set(m, (mset.get(m) || 0) + 1); pset.set(q, (pset.get(q) || 0) + 1); }
    const modeM = [...mset.entries()].sort((a, b) => b[1] - a[1])[0];
    const modeP = [...pset.entries()].sort((a, b) => b[1] - a[1])[0];
    const boiler = (modeM && modeM[1] >= 6 ? modeM[0] : null);
    const boilerP = (modeP && modeP[1] >= 6 ? modeP[0] : null);
    let pages = (d.pages || []).filter(p => {
      const isBoiler = boiler && (p.markers || []).join('|') === boiler && boilerP && (p.prices || []).join('|') === boilerP;
      const campaignish = /black.?friday|sale|deal|flash|offer|discount|category|voucher/i.test(p.path + ' ' + p.title);
      return !isBoiler || campaignish;
    });
    const ent = s => String(s || '').replace(/&#x27;|&#39;|&#039;/g, "'").replace(/&#x2019;|&#8217;/g, "'").replace(/&#x201[0-9a-f];/gi, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"');
    const seenP = new Set(); const seenT = new Set();
    pages = pages.sort((a, b) => (b.interest || 0) - (a.interest || 0)).filter(p => { const key = p.path.replace(/\/+$/, ''); const ttl = ent(p.title).toLowerCase().replace(/\s+/g, ' ').trim(); if (seenP.has(key) || (ttl && seenT.has(ttl))) return false; seenP.add(key); if (ttl) seenT.add(ttl); p.title = ent(p.title); p.meta = ent(p.meta); return true; }).slice(0, 12);
    // signals: robots disallows + show campaign flags
    const signals = [];
    if (d.robots && d.robots.disallows && d.robots.disallows.length) signals.push({ kind: 'robots', text: 'robots.txt disallows (hidden/unindexed paths): ' + d.robots.disallows.join(', ') });
    for (const sf of (d.showFlags || [])) if (sf.flags && sf.flags.length) signals.push({ kind: 'campaign', path: sf.path, text: ent(sf.title ? `${sf.title.replace(/\s*\|.*$/, '')} — ${sf.flags.slice(0, 4).join(', ')}` : sf.flags.join(', ')) });
    if (d.seats) d.seats.forEach(x => { x.title = ent(x.title); });
    if (d.listings) d.listings.forEach(l => { l.show = ent(l.show).replace(/\b\w/g, c => c.toUpperCase()); });
    out.sites[k] = { label: SITES[k].label, origin: SITES[k].origin, badge: SITES[k].badge, generated: d.generated, signals: signals.slice(0, 8), pages, seats: d.seats || null, listings: d.listings || null, seatPassErr: d.seatPassErr || null, sitemapStats: d.sitemapStats || null, oltRest: d.oltRest || null, counts: { pages: pages.length, rawPages: (d.pages || []).length, errors: (d.errors || []).length, seatShows: (d.seats || []).filter(s => s.hasSeats).length, listings: (d.listings || []).length } };
  }
  // see tickets tour-calendar shows (cheap source; separate from the 3 tracked providers)
  try { const sd = JSON.parse(fs.readFileSync('offers_see.json', 'utf8')); out.sites.see = { label: sd.label, origin: sd.origin, badge: sd.badge, generated: sd.generated, shows: sd.shows || [], counts: sd.counts || { shows: (sd.shows || []).length } }; } catch (e) { /* run: node offer-hunt.mjs see */ }
  // seat-verified deals (from seat-verify.mjs, if present)
  try { const sd = JSON.parse(fs.readFileSync('seat_deals.json', 'utf8')); out.seatDeals = sd.deals || []; out.seatChecked = sd.generated; out.seatSource = sd.source || 'seat-verify.mjs'; } catch (e) { out.seatDeals = []; }
  fs.writeFileSync('offers_data.js', 'window.OFFERS_DATA = ' + JSON.stringify(out) + ';', 'utf8');
  fs.writeFileSync('offers.json', JSON.stringify(out), 'utf8'); // pure JSON — serve this from the ?offers= endpoint
  const total = Object.values(out.sites).reduce((n, s) => n + ((s.pages && s.pages.length) || 0) + ((s.signals && s.signals.length) || 0), 0) + (out.seatDeals || []).length;
  console.log(`merged -> offers_data.js (findings: ${total})`);
}

if (site === 'merge') merge();
else if (site === 'see') runSee();
else if (SITES[site]) run(site);
else { console.log('usage: node offer-hunt.mjs ltd|tt|olt|see|merge'); process.exit(1); }
