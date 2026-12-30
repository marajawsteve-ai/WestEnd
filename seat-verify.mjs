/* seat-verify.mjs — turns "hidden offer pages" into SEAT-VERIFIED deals.
   Usage: node seat-verify.mjs ltd|ttolt|all    (resumable; writes seat_deals.json)
   1) fetch key offer/campaign pages, extract candidate show links
   2) verify live seats/prices via the cheapflightfinder apiBase (?show/?p/?todaytix/?olt)
   3) seat_deals.json is embedded into offers_data.js by offer-hunt.mjs merge */
import fs from 'fs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36';
const API = 'https://cheapflightfinder.app/api/seats';
const TT_NAMES = { 313: 'Wicked', 302: 'The Lion King', 20561: 'Hamilton', 300: 'Les Misérables', 308: 'The Phantom of the Opera', 304: 'Mamma Mia!', 305: 'Matilda', 18456: 'SIX', 21015: 'Back to the Future', 309: 'The Book of Mormon' };
const T = () => { const c = new AbortController(); setTimeout(() => c.abort(new Error('timeout')), 15000); return c.signal; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const out = [];
const log = s => { out.push(s); fs.writeFileSync('seat_verify_out.txt', out.join('\n'), 'utf8'); };
const get = async (url, text = true) => { try { const r = await fetch(url, { signal: T(), headers: { 'user-agent': UA, accept: 'text/html,application/json;q=0.9,*/*;q=0.8' } }); const body = text ? await r.text() : ''; return { st: r.status, body, len: body.length }; } catch (e) { return { st: 0, body: '', len: 0, err: String(e.message || e) }; } };
const jget = async (url) => { const r = await get(url); let j = null; try { j = JSON.parse(r.body); } catch (e) {} return { st: r.st, j }; };

try {
  const MODE = process.argv[2] || 'all';
  const deals = [];
  const seenDeals = new Set();
  try { const prev = JSON.parse(fs.readFileSync('seat_deals.json', 'utf8')); for (const d of (prev.deals || [])) { const k = d.provider + ':' + (d.path || d.eventId || d.slug); if (!seenDeals.has(k)) { deals.push(d); seenDeals.add(k); } } log(`resumed with ${deals.length} existing deals`); } catch (e) {}
  const D = { generated: new Date().toISOString(), source: 'seat-verify.mjs (live seats/prices via apiBase)', deals };
  const flush = () => { D.generated = new Date().toISOString(); fs.writeFileSync('seat_deals.json', JSON.stringify(D, null, 1), 'utf8'); };

  // ---------- LTD ----------
  const needLtd = MODE === 'all' || MODE === 'ltd';
  if (needLtd) {
    const ltdShowPaths = new Map();
    for (const src of ['discounts', 'last-minute']) {
      const r = await get('https://www.londontheatredirect.com/' + src);
      log(`ltd /${src}: ${r.st} len=${r.len}`);
      const re = /href="\/(musical|play|comedy|concert|ballet|pantomime|opera|other)\/([a-z0-9-]+)"/gi;
      let m, n = 0;
      while ((m = re.exec(r.body)) && n < 10) { const p = `${m[1]}/${m[2]}`; if (!ltdShowPaths.has(p)) { ltdShowPaths.set(p, '/' + src); n++; } }
      await sleep(300);
    }
    for (const p of ['musical/wicked-tickets', 'musical/hamilton-tickets', 'musical/dirty-dancing-london-tickets', 'musical/the-lion-king-tickets']) if (!ltdShowPaths.has(p)) ltdShowPaths.set(p, 'campaign flag');
    const ordered = [...ltdShowPaths.entries()].sort((a, b) => (b[1].startsWith('campaign') ? 1 : 0) - (a[1].startsWith('campaign') ? 1 : 0));
    log('LTD candidates (' + ordered.length + '): ' + ordered.slice(0, 13).map(x => x[0]).join(', '));

    for (const [path, via] of ordered.slice(0, 13)) {
      if (seenDeals.has('ltd:' + path)) { log(`  skip ${path} (verified)`); continue; }
      const disc = await jget(`${API}?show=${encodeURIComponent(path)}`);
      const perfIds = (disc.j && disc.j.performanceIds) || [];
      if (!perfIds.length) { log(`  ${path}: no performanceIds (${disc.st})`); continue; }
      for (const pid of perfIds.slice(0, 3)) {
        const pr = await jget(`${API}?p=${pid}`);
        const j = pr.j;
        if (!j || !j.seats) { log(`  ${path} p=${pid}: no seats (${pr.st})`); await sleep(120); continue; }
        const date = j.performanceDate || '';
        if (date && new Date(date) < new Date()) { await sleep(120); continue; }
        const seats = j.seats.filter(s => typeof s.SP === 'number' && s.SP > 0);
        if (seats.length < 3) { log(`  ${path} p=${pid}: only ${seats.length} priced seats, skipping perf`); await sleep(120); continue; }
        seats.sort((a, b) => a.SP - b.SP);
        const minSP = seats[0].SP, maxFP = Math.max(...seats.map(s => (typeof s.FP === 'number' ? s.FP : 0)));
        const belowFace = seats.filter(s => typeof s.FP === 'number' && s.SP < s.FP).length;
        const offerFlagged = seats.filter(s => /offer/i.test(String(s.CC || ''))).length;
        const prLabels = [...new Set(seats.map(s => (s.Pr || '').trim()).filter(Boolean))].slice(0, 3);
        const p50 = seats[Math.floor(seats.length / 2)].SP;
        const cheap = seats[0];
        const [mm, yy] = date.split('T')[0].split('-').slice(0, 2);
        const ev = prLabels.length ? 'seat promo flags: ' + prLabels.join(', ')
          : belowFace ? `${belowFace} of ${seats.length} seats below face value (max face £${maxFP})`
          : offerFlagged ? `${offerFlagged} seats carry an offer flag (e.g. nofee-offer)`
          : `listed on LTD ${via} page`;
        deals.push({
          provider: 'ltd', badge: 'ltd', show: path.split('/').pop().replace(/-tickets$/, '').replace(/-london$/, '').replace(/-/g, ' '),
          path, via, offerEvidence: ev,
          minPrice: minSP, currency: 'GBP', quantity: seats.length, unit: 'seats available',
          perfDate: date, performanceId: pid, bookUrl: `https://www.londontheatredirect.com/booking/performance/${mm}-${yy}/${pid}`,
          extras: {
            belowFace, offerFlagged, prLabels, median: p50,
            cheapestSeat: { id: cheap.Iid, area: cheap.A, row: cheap.R, seatNo: cheap.N, classFlags: String(cheap.CC || '').slice(0, 60), promo: cheap.Pr || '' }
          }
        });
        log(`  ${path} p=${pid} ${date}: ${seats.length} seats, min £${minSP.toFixed(2)} (median £${p50.toFixed(2)}), belowFace=${belowFace}, offerFlag=${offerFlagged}`);
        flush();
        await sleep(120);
        break;
      }
      await sleep(120);
    }
  }

  // ---------- TodayTix + OLT ----------
  const needTtOlt = MODE === 'all' || MODE === 'ttolt';
  if (needTtOlt) {
    const ttIds = new Map();
    const lon = await get('https://www.todaytix.com/london');
    {
      const re = /\/london\/shows\/(\d+)/g; let m, n = 0;
      while ((m = re.exec(lon.body)) && n < 8) { if (!ttIds.has(m[1])) { ttIds.set(m[1], '/london listing'); n++; } }
      // try to pull names from anchors: /london/shows/<id>...>text<
      const re2 = /\/london\/shows\/(\d+)[^>]*>([^<]{3,70})</g;
      while ((m = re2.exec(lon.body))) { if (!TT_NAMES[m[1]] && m[2].trim() && !/^(See|Book|View|\s*$)/i.test(m[2].trim())) TT_NAMES[m[1]] = m[2].trim().slice(0, 60); }
    }
    for (const id of ['313', '302', '20561', '18456']) if (!ttIds.has(id)) ttIds.set(id, 'preset');
    log('TT candidates: ' + [...ttIds.keys()].join(', ') + ' | names resolved: ' + Object.keys(TT_NAMES).length);
    for (const [id, via] of [...ttIds.entries()].slice(0, 7)) {
      if (seenDeals.has('tt:' + id)) { log(`  skip tt ${id}`); continue; }
      const r = await jget(`${API}?todaytix=${id}`);
      const occ = (r.j && r.j.occurrences) || [];
      const live = occ.filter(o => (o.quantityAvailable || 0) > 0 && (!o.startsAt || new Date(o.startsAt) > new Date()));
      if (!live.length) { log(`  tt ${id}: no live occurrences`); continue; }
      const prices = live.map(o => o.priceGBP).filter(p => typeof p === 'number' && p > 0);
      if (!prices.length) { log(`  tt ${id}: no valid prices`); continue; }
      const minP = Math.min(...prices);
      const promos = [...new Set(live.flatMap(o => (o.promotions || []).map ? o.promotions : [o.promotions]).flat().filter(Boolean).map(x => (typeof x === 'string' ? x : JSON.stringify(x).slice(0, 60))))].slice(0, 3);
      live.sort((a, b) => new Date(a.startsAt) - new Date(b.startsAt));
      const show = TT_NAMES[id] || ('TodayTix #' + id);
      deals.push({
        provider: 'tt', badge: 'tt', show, via,
        offerEvidence: promos.length ? 'promotion: ' + promos.join(', ') : `${live.length} live showtimes`,
        minPrice: minP, currency: 'GBP', quantity: live.reduce((n, o) => n + (o.quantityAvailable || 0), 0),
        unit: `tickets across ${live.length} showtimes`, perfDate: live[0].startsAt, eventId: id,
        bookUrl: `https://www.todaytix.com/london/shows/${id}`,
        extras: { occurrences: live.length, promos }
      });
      log(`  tt ${id} (${show}): ${live.length} live occ, min £${minP}, promos=${JSON.stringify(promos)}`);
      flush();
      await sleep(120);
    }

    const oltSlugs = new Map();
    for (const src of ['get-into-london-theatre', 'offers/tickets', 'sale', 'offers']) {
      const r = await get('https://officiallondontheatre.com/' + src);
      log(`olt /${src}: ${r.st} len=${r.len}`);
      const re = /href="https?:\/\/officiallondontheatre\.com\/show\/([a-z0-9-]+)\/?"/gi;
      let m, n = 0;
      while ((m = re.exec(r.body)) && n < 8) { if (!oltSlugs.has(m[1])) { oltSlugs.set(m[1], '/' + src); n++; } }
      await sleep(300);
    }
    for (const [s, v] of [['wicked-73606', 'preset'], ['les-miserables-76782', 'preset'], ['hamilton-tickets-366811', 'preset']]) if (!oltSlugs.has(s)) oltSlugs.set(s, v);
    for (const [slug, via] of [...oltSlugs.entries()].slice(0, 8)) {
      if (seenDeals.has('olt:' + slug)) { log(`  skip olt ${slug}`); continue; }
      const r = await jget(`${API}?olt=${encodeURIComponent(slug)}`);
      const dates = (r.j && r.j.dates) || [];
      const live = dates.filter(d => d.date && new Date(d.date) >= new Date() && typeof d.priceGBP === 'number' && d.priceGBP > 0);
      if (!live.length) { log(`  olt ${slug}: no upcoming priced dates`); continue; }
      const minP = Math.min(...live.map(d => d.priceGBP));
      live.sort((a, b) => a.date.localeCompare(b.date));
      deals.push({
        provider: 'olt', badge: 'olt', show: slug.replace(/-\d+$/, '').replace(/-/g, ' '), via,
        offerEvidence: `listed on OLT ${via} page (Get Into London Theatre / Kids Week campaigns)`,
        minPrice: minP, currency: 'GBP', quantity: live.length, unit: 'priced dates',
        perfDate: live[0].date, slug, bookUrl: `https://officiallondontheatre.com/show/${slug}/`,
        extras: { pricedDates: live.length }
      });
      log(`  olt ${slug}: ${live.length} priced dates, min £${minP}`);
      flush();
      await sleep(120);
    }
  }

  deals.sort((a, b) => (b.provider === 'ltd' ? 0 : 1) - (a.provider === 'ltd' ? 0 : 1) || a.minPrice - b.minPrice);
  flush();
  log(`DONE — ${deals.length} seat-verified deals`);
  console.log('deals: ' + deals.length);
} catch (e) { log('FATAL ' + (e && e.stack || e)); console.log('FATAL: ' + e.message); }



