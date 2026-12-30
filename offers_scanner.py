#!/usr/bin/env python3
"""offers_scanner.py — hidden/unadvertised offer-page scanner (Python port of offer-hunt.mjs)
for the cheapflightfinder.app /api/seats backend (Flask/FastAPI + Caddy + Cloudflare).

v2 additions (parity with offer-hunt.mjs): OLT WP-REST flags (oltRest), sitemap-universe stats
(sitemapStats), and See Tickets tour-calendar scan (site 'see', scan_see()).
Browser-like HEADERS so See Tickets' Cloudflare doesn't 403 urllib.

Usage inside your API (see bottom of file for exact integration snippets):

    from offers_scanner import get_cached
    data, age_seconds = get_cached()          # rescans if older than TTL, else returns cache

Stdlib only (urllib + re + concurrent.futures). ~20-25s for a full 3-site scan,
instant on cache hits. Public GETs only, gentle pacing, soft-404 aware.
"""
import json
import re
import threading
import time
import urllib.request
import urllib.error
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone, timedelta

UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36")
# v2: browser-like header set (See Tickets' Cloudflare returns 403 to bare urllib requests)
HEADERS = {
    "User-Agent": UA,
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
    "Accept-Language": "en-GB,en;q=0.9",
    "Sec-Fetch-Dest": "document", "Sec-Fetch-Mode": "navigate", "Sec-Fetch-Site": "none", "Sec-Fetch-User": "?1",
    "Upgrade-Insecure-Requests": "1",
    "sec-ch-ua": '"Google Chrome";v="159", "Not/A)Brand";v="8", "Chromium";v="159"',
    "sec-ch-ua-mobile": "?0", "sec-ch-ua-platform": '"Windows"',
}

SITES = {
    "ltd": {
        "key": "ltd", "label": "London Theatre Direct", "badge": "ltd",
        "origin": "https://www.londontheatredirect.com",
        "showPaths": ["musical/wicked-tickets", "musical/the-lion-king-tickets",
                      "musical/hamilton-tickets", "musical/dirty-dancing-london-tickets"],
        "candidates": ["offers", "deals", "sale", "discounts", "cheap-tickets", "last-minute",
                        "exclusive", "exclusive-prices", "vouchers", "gift-vouchers",
                        "promo-codes", "offer-codes", "january-sale", "boxing-day-sale",
                        "black-friday", "summer-sale", "christmas-offers", "price-promise",
                        "best-price-guarantee", "competitions", "newsletter-offer",
                        "refer-a-friend", "student-discounts", "group-bookings"],
    },
    "tt": {
        "key": "tt", "label": "TodayTix", "badge": "tt",
        "origin": "https://www.todaytix.com",
        "showPaths": ["london/shows/313", "london/shows/302", "london"],
        "candidates": ["offers", "london/offers", "deals", "sale", "lottery", "london/lottery",
                        "rush", "london/rush", "last-minute", "london/last-minute",
                        "discount-codes", "promo-codes", "exclusive-offers", "cheap-tickets",
                        "london/cheap-tickets", "gift-cards", "referral", "student",
                        "london/offers/all", "london/deals", "tickets-under-50",
                        "budget-tickets", "flash-sale", "seasonal-offers"],
    },
    "olt": {
        "key": "olt", "label": "Official London Theatre", "badge": "olt",
        "origin": "https://officiallondontheatre.com",
        "showPaths": ["show/wicked-73606", "show/les-miserables-76782", "show/hamilton-tickets-366811"],
        "candidates": ["offers", "deals", "discounts", "get-into-london-theatre",
                        "get-into-london-theatre/", "sale", "cheap-tickets", "last-minute",
                        "winter-offers", "january-sale", "tickets", "offers/tickets",
                        "discount-tickets", "kids-week", "kids-week/", "family-offers",
                        "seasonal-offers", "gift-vouchers", "promo-codes", "black-friday",
                        "cyber-monday", "two-for-one", "price-guide"],
    },
}

# v2: See Tickets tour-calendar pages (moved off tksonline.seetickets.com -> /n/tour & /c2/tour).
# Each embeds its whole schedule as events.push({...}) - parsed by _parse_see_events().
SEE_SHOWS = [
    ("Les Miserables", "https://www.seetickets.com/n/tour/les-miserables/935"),
    ("Hamilton", "https://www.seetickets.com/n/tour/hamilton/1002"),
    ("The Phantom of the Opera", "https://www.seetickets.com/c2/tour/the-phantom-of-the-opera/lu-12596"),
    ("Wicked", "https://www.seetickets.com/c2/tour/wicked/av-13573"),
    ("The Lion King", "https://www.seetickets.com/c2/tour/disney-s-the-lion-king/av-13537"),
    ("Matilda", "https://www.seetickets.com/c2/tour/matilda-the-musical/lu-12625"),
    ("The Book of Mormon", "https://www.seetickets.com/n/tour/the-book-of-mormon/980"),
    ("Mamma Mia!", "https://www.seetickets.com/n/tour/mamma-mia-/1023"),
    ("Miss Saigon", "https://www.seetickets.com/n/tour/miss-saigon/1320"),
    ("Jesus Christ Superstar", "https://www.seetickets.com/c2/tour/jesus-christ-superstar/lu-14267"),
    ("Billy Elliot", "https://www.seetickets.com/c2/tour/billy-elliot-the-musical/lu-13006"),
    ("Death Note: The Musical", "https://www.seetickets.com/c2/tour/death-note-the-musical/s-14247"),
    ("Cinderella (Buttons Undone)", "https://www.seetickets.com/n/tour/cinderella-buttons-undone-/1314"),
    ("High School Musical", "https://www.seetickets.com/n/tour/high-school-musical/1257"),
    ("New Adventures: Cinderella", "https://www.seetickets.com/c2/tour/new-adventures-cinderella/t-14235"),
    ("My First Ballet: Cinderella", "https://www.seetickets.com/c2/tour/my-first-ballet-cinderella/t-14805"),
]

KW = re.compile(r"offer|deal|sale|discount|promo|voucher|cheap|last.minute|lottery|rush|"
                r"exclusive|friday|monday|kids.week|two.for.one|get.into|january|boxing|"
                r"christmas|summer|winter|flash|budget|under.\d+", re.I)
MARKERS = re.compile(r"exclusive|offer ends|ends soon|save up to|up to \d+% off|from £\d+|"
                     r"limited time|for a limited|sale now on|discount|voucher|promo code|"
                     r"offer code|best price|price promise", re.I)
PRICE = re.compile(r"£\s?\d+(?:\.\d{2})?")
TITLE = re.compile(r"<title[^>]*>([\s\S]{0,200}?)</title>", re.I)
META = re.compile(r"<meta[^>]+name=[\"']description[\"'][^>]+content=[\"']([^\"']{0,220})", re.I)


def _get(url, timeout=9, max_bytes=2_000_000):
    """Fetch a URL, return dict(st, url, len, body). Never raises."""
    try:
        req = urllib.request.Request(url, headers=HEADERS)
        with urllib.request.urlopen(req, timeout=timeout) as r:
            body = r.read(max_bytes).decode("utf-8", "replace")
            return {"st": r.status, "url": url, "len": len(body), "body": body}
    except urllib.error.HTTPError as e:
        try:
            return {"st": e.code, "url": url, "len": 0, "body": e.read(50_000).decode("utf-8", "replace")}
        except Exception:
            return {"st": e.code, "url": url, "len": 0, "body": ""}
    except Exception as e:
        return {"st": 0, "url": url, "len": 0, "body": "", "err": str(getattr(e, "message", e))}


def _title(b):
    m = TITLE.search(b or "")
    return re.sub(r"\s+", " ", m.group(1)).strip() if m else ""


def _meta(b):
    m = META.search(b or "")
    return m.group(1) if m else ""


def _sig(r):
    return f"{r['st']}:{r['len'] >> 8}:{_title(r['body'])[:60].lower()}"


def _ent(s):
    s = str(s or "")
    for pat, rep in [("&#x27;", "'"), ("&#39;", "'"), ("&#039;", "'"),
                     ("&#x2019;", "'"), ("&#8217;", "'"), ("&amp;", "&"),
                     ("&quot;", '"'), ("&nbsp;", " ")]:
        s = s.replace(pat, rep)
    s = re.sub(r"&#x201[0-9a-fA-F];", " ", s)
    return s


def scan_site(site_key, include_sitemaps=True):
    S = SITES[site_key]
    R = {"label": S["label"], "origin": S["origin"], "badge": S["badge"],
         "generated": datetime.now(timezone.utc).isoformat(),
         "robots": None, "sitemapUrls": 0, "discovered": [], "pages": [], "errors": []}
    seen = set()

    # ---- robots.txt ----
    rb = _get(S["origin"] + "/robots.txt")
    if rb["st"] == 200 and re.search(r"user-agent|disallow|sitemap", rb["body"], re.I):
        disallows = [m.lstrip() for m in re.findall(r"(?i)Disallow:\s*(\/[^\s]*)", rb["body"])][:40]
        R["robots"] = {"st": rb["st"], "disallows": disallows}
        for p in [d for d in disallows if KW.search(d)]:
            if p not in seen:
                seen.add(p)
                R["discovered"].append({"path": p, "via": "robots.txt (noindex/disallow)",
                                        "url": S["origin"] + p})

    # ---- sitemaps ----
    if include_sitemaps:
        sm_seed = None
        m = re.search(r"(?i)Sitemap:\s*(\S+)", rb["body"] or "")
        if m:
            sm_seed = m.group(1)
        sm_urls = [sm_seed or (S["origin"] + "/sitemap.xml"), S["origin"] + "/sitemap_index.xml"]
        sm_urls = [u for u in sm_urls if u]
        fetched = 0
        i = 0
        while i < len(sm_urls) and fetched < 4:
            smr = _get(sm_urls[i]); i += 1; fetched += 1
            if smr["st"] != 200:
                continue
            locs = re.findall(r"<loc>([^<]+)</loc>", smr["body"], re.I)[:2000]
            for l in locs:
                if re.search(r"\.gz($|\?)", l, re.I):
                    continue
                if fetched < 4 and "sitemap" in l.lower() and len(locs) < 60 and l not in sm_urls:
                    sm_urls.append(l)
                    continue
                p = re.sub(r"^https?://[^/]+", "", l)
                if len(p) > 2 and KW.search(p) and p not in seen and len(seen) < 400:
                    seen.add(p)
                    R["discovered"].append({"path": p, "via": "sitemap", "url": l})
        R["sitemapUrls"] = fetched

    # ---- wordlist ----
    for c in S["candidates"]:
        p = "/" + c
        if p not in seen:
            seen.add(p)
            R["discovered"].append({"path": p, "via": "wordlist", "url": f"{S['origin']}/{c}"})

    # ---- homepage linkage + soft-404 baseline ----
    home = _get(S["origin"] + "/")
    home_body = home["body"] or ""
    base_sig = _sig(_get(f"{S['origin']}/zz-probe-not-a-real-page-{int(time.time()) % 100000}"))

    # ---- fetch candidates in parallel (cap 34) ----
    cands = R["discovered"][:34]
    R["discovered"] = R["discovered"][34:]
    with ThreadPoolExecutor(max_workers=6) as ex:
        results = list(ex.map(_get, [d["url"] for d in cands]))
    for d, r in zip(cands, results):
        if r["st"] != 200 or not r["body"]:
            if r["st"]:
                R["errors"].append(f"{d['path']} -> {r['st']}")
            continue
        if _sig(r) == base_sig:
            R["errors"].append(f"{d['path']} -> soft-404")
            continue
        if r["len"] < 600:
            R["errors"].append(f"{d['path']} -> tiny {r['len']}b")
            continue
        title = _title(r["body"])
        if re.search(r"not\s+found|404|no\s+results", title, re.I) and not MARKERS.search(title):
            R["errors"].append(f"{d['path']} -> nf-title")
            continue
        markers = list(dict.fromkeys(m.lower() for m in MARKERS.findall(r["body"])))[:8]
        prices = list(dict.fromkeys(PRICE.findall(r["body"])))[:12]
        linked = d["path"] in home_body or d["path"].lstrip("/") in home_body
        R["pages"].append({
            "path": d["path"], "url": d["url"], "title": _ent(title), "meta": _ent(_meta(r["body"])),
            "discoveredVia": d["via"], "linkedFromHome": linked, "unadvertised": not linked,
            "markerCount": len(markers), "markers": markers[:6], "prices": prices[:6],
            "len": r["len"],
            "interest": len(markers) * 2 + (3 if prices else 0) + (0 if linked else 2),
        })
    R["pages"].sort(key=lambda p: -p["interest"])

    # ---- preset show-page campaign flags ----
    R["showFlags"] = []
    with ThreadPoolExecutor(max_workers=4) as ex:
        sh = list(ex.map(_get, [f"{S['origin']}/{sp}" for sp in S["showPaths"][:4]]))
    for sp, r in zip(S["showPaths"][:4], sh):
        if r["st"] == 200 and r["body"]:
            flags = list(dict.fromkeys(f.lower() for f in re.findall(
                r"exclusive prices|offer ends|ends soon|save up to \d+%|up to \d+% off|"
                r"from £\d+|flash sale|limited availability", r["body"], re.I)))[:5]
            if flags:
                R["showFlags"].append({"path": "/" + sp, "title": _title(r["body"])[:110], "flags": flags})
    # ---- v2 enrichment: OLT WP-REST flags + sitemap-universe stats ----
    try:
        if site_key == "olt":
            _enrich_olt(R)
        _enrich_sitemaps(site_key, R)
    except Exception as e:
        R["enrichErr"] = str(e)
    return R


# ===================== v2 additions =====================

_SEE_EV = re.compile(r"events\.push\(\{([\s\S]*?)\}\);") 


def _parse_see_events(html):
    evs = []
    for m in _SEE_EV.finditer(html or ""):
        b = m.group(1)

        def g(k):
            mm = re.search(k + r':\s*"([^"]*)"', b)
            return mm.group(1) if mm else None

        nd = re.search(r"date:\s*new Date\((\d+),\s*(\d+),\s*(\d+),\s*(\d+),\s*(\d+)", b)
        av = re.search(r"availability:\s*(\d+)", b)
        desc = (g("description") or "").replace("&#xA3;", "£").replace("&#163;", "£").replace("&pound;", "£")
        try:
            price = float(re.sub(r"[^0-9.]", "", desc)) if desc else None
        except Exception:
            price = None
        evs.append({"id": g("id"), "time": g("name"), "href": g("href"),
                    "offers": bool(re.search(r"true", g("offers") or "", re.I)),
                    "availability": int(av.group(1)) if av else None, "price": price,
                    "date": "%s-%02d-%02d" % (nd.group(1), int(nd.group(2)) + 1, int(nd.group(3))) if nd else None})
    return evs


def scan_see():
    """See Tickets tour-calendar scan — returns the `see` site block for OFFERS_DATA."""
    R = {"site": "see", "label": "See Tickets (tour calendars)", "badge": "see",
         "origin": "https://www.seetickets.com", "generated": datetime.now(timezone.utc).isoformat(),
         "shows": [], "errors": []}
    for name, url in SEE_SHOWS:
        r = _get(url)
        if r["st"] != 200 or not r["body"]:
            R["errors"].append(f"{name} -> {r['st']}")
            continue
        evs = _parse_see_events(r["body"])
        if not evs:
            R["errors"].append(f"{name} -> no events (soft-404)")
            continue
        priced = [e for e in evs if e["price"] is not None]
        mn = min(e["price"] for e in priced) if priced else None
        min_dates = sorted(e["date"] for e in priced if e["price"] == mn)
        dates = sorted(e["date"] for e in priced)
        months = {}
        for e in priced:
            k = (e["date"] or "")[:7]
            mm = months.setdefault(k, {"n": 0, "min": 1e9})
            mm["n"] += 1
            if e["price"] < mm["min"]:
                mm["min"] = e["price"]
        cheap = [{"date": e["date"], "time": e["time"], "price": e["price"],
                  "availability": e["availability"], "offers": e["offers"], "href": e["href"]}
                 for e in sorted(priced, key=lambda x: (x["price"], x["date"]))[:5]]
        R["shows"].append({"name": name, "url": url, "n": len(evs), "min": mn,
                           "minDates": min_dates[:3], "first": dates[0] if dates else None,
                           "last": dates[-1] if dates else None,
                           "offersTrue": sum(1 for e in evs if e["offers"]),
                           "months": months, "cheap": cheap})
        time.sleep(0.3)
    R["shows"].sort(key=lambda s: (s["min"] is None, s["min"] or 0))
    R["counts"] = {"shows": len(R["shows"]), "errors": len(R["errors"])}
    return R


def _enrich_olt(R):
    """OLT WordPress REST: all show posts with ACF flags the UI never shows + /olt/v1/shows grid."""
    o = {"wpTotal": None, "onSaleSoon": [], "accessShowOnly": [], "embargoed": [], "newToOlt": [],
         "recentlyAdded": [], "hideFromTokensFeed": 0, "hideFromCampaignGrid": 0, "forceSpecialOffer": 0, "grid": []}

    def ent(s):
        return (str(s or "").replace("&#8211;", "–").replace("&#8217;", "'")
                .replace("&#038;", "&").replace("&amp;", "&"))

    all_shows = []
    for page in (1, 2, 3):
        r = _get("https://officiallondontheatre.com/wp-json/wp/v2/show?per_page=100&page=%d" % page
                 + "&_fields=id,slug,title,link,acf,date,modified", max_bytes=4_000_000)
        if r["st"] != 200:
            break
        try:
            j = json.loads(r["body"])
        except Exception:
            break
        if not isinstance(j, list) or not j:
            break
        all_shows.extend(j)
        if len(j) < 100:
            break
    o["wpTotal"] = len(all_shows)
    for s in all_shows:
        a = s.get("acf") or {}
        title = ent((s.get("title") or {}).get("rendered") or "")
        if a.get("show_on_sale_soon"):
            o["onSaleSoon"].append({"slug": s.get("slug"), "title": title,
                                     "previewsFrom": a.get("show_previews_from"), "opening": a.get("show_opening_night"),
                                     "closing": a.get("show_closing_night"), "onSaleFrom": a.get("show_on_sale_from"),
                                     "message": ent(a.get("show_message_before_onsale") or ""),
                                     "tourIds": [t.get("show_tour_id") for t in (a.get("show_ticket_tour_ids") or [])
                                                 if isinstance(t, dict) and t.get("show_tour_id")]})
        if a.get("show_access_show_only"):
            o["accessShowOnly"].append({"slug": s.get("slug"), "title": title,
                                          "opening": a.get("show_opening_night"), "closing": a.get("show_closing_night")})
        if re.search(r"embargo", s.get("slug") or "", re.I):
            o["embargoed"].append({"slug": s.get("slug"), "title": title,
                                     "opening": a.get("show_opening_night"), "closing": a.get("show_closing_night")})
        if a.get("show_hide_from_theatre_tokens_feed"):
            o["hideFromTokensFeed"] += 1
        if a.get("show_hide_from_campaign_grid"):
            o["hideFromCampaignGrid"] += 1
        if a.get("show_force_special_offer"):
            o["forceSpecialOffer"] += 1
        if a.get("show_new_to_olt_from"):
            o["newToOlt"].append({"slug": s.get("slug"), "title": title,
                                   "from": a.get("show_new_to_olt_from"), "to": a.get("show_new_to_olt_to")})
    cut = (datetime.now(timezone.utc) - timedelta(days=14)).strftime("%Y-%m-%d")
    recent = sorted([s for s in all_shows if (s.get("date") or "") >= cut],
                    key=lambda s: s.get("date") or "", reverse=True)[:20]
    o["recentlyAdded"] = [{"slug": s.get("slug"), "title": ent((s.get("title") or {}).get("rendered") or ""),
                            "date": s.get("date")} for s in recent]
    try:
        g = _get("https://officiallondontheatre.com/wp-json/olt/v1/shows")
        body = (json.loads(g["body"]) or {}).get("html") or ""
        grid = []
        for a in body.split("<article")[1:]:
            def attr(k):
                mm = re.search(k + r'="([^"]*)"', a)
                return mm.group(1) if mm else ""
            nm = ent(attr("data-name"))
            if not nm:
                continue
            try:
                mn = float(attr("data-min-price") or 0)
            except Exception:
                mn = None
            try:
                mx = float(attr("data-max-price") or 0)
            except Exception:
                mx = None
            try:
                dc = float(attr("data-discount") or 0)
            except Exception:
                dc = 0
            grid.append({"id": attr("data-post-id"), "name": nm, "genres": attr("data-genres"), "min": mn,
                         "max": mx, "discount": dc, "offerStart": attr("data-offer-start"), "offerEnd": attr("data-offer-end")})
        o["grid"] = grid
    except Exception as e:
        o["gridErr"] = str(e)
    try:
        ev = _get("https://officiallondontheatre.com/wp-json/olt/v1/events")
        if ev["st"] >= 400:
            o["eventsErr"] = "%s %s" % (ev["st"], (ev["body"] or "")[:160])
    except Exception:
        pass
    R["oltRest"] = o


def _enrich_sitemaps(site_key, R):
    """Sitemap-universe stats: how many show pages exist vs what the app tracks; OLT lastmod watch."""
    try:
        if site_key == "olt":
            idx = _get("https://officiallondontheatre.com/sitemap_index.xml", max_bytes=2_000_000)
            sms = list(dict.fromkeys(u for u in re.findall(r"<loc>([^<]+)</loc>", idx["body"] or "")
                                     if re.search(r"show-sitemap\d+\.xml", u)))
            rows = []
            for i in range(0, len(sms), 6):
                batch = sms[i:i + 6]
                with ThreadPoolExecutor(max_workers=6) as ex:
                    res = list(ex.map(_get, batch))
                for r in res:
                    if r["st"] != 200:
                        continue
                    for m in re.finditer(r"<loc>([^<]+)</loc>\s*<lastmod>([^<]+)</lastmod>", r["body"] or ""):
                        rows.append({"loc": m.group(1), "lm": m.group(2)})
                time.sleep(0.12)
            rows.sort(key=lambda x: x.get("lm") or "", reverse=True)
            R["sitemapStats"] = {"showSitemaps": len(sms), "showUrls": len(rows),
                                 "unique": len(set(x["loc"] for x in rows)), "latest": rows[:12]}
        elif site_key == "tt":
            r = _get("https://www.todaytix.com/todaytix.com-sitemap.xml", max_bytes=12_000_000)
            if r["st"] == 200:
                locs = re.findall(r"<loc>([^<]+)</loc>", r["body"] or "")
                lon = [l for l in locs if "/london/shows/" in l]
                R["sitemapStats"] = {"total": len(locs), "londonShows": len(lon)}
        elif site_key == "ltd":
            r = _get("https://www.londontheatredirect.com/events-sitemap.xml", max_bytes=8_000_000)
            if r["st"] == 200:
                events = len(re.findall(r"<loc>", r["body"] or ""))
                b = _get("https://www.londontheatredirect.com/booking-sitemap.xml", max_bytes=16_000_000)
                R["sitemapStats"] = {"events": events,
                                     "booking": len(re.findall(r"<loc>", b["body"] or "")) if b["st"] == 200 else None}
    except Exception as e:
        R["sitemapErr"] = str(e)


def merge(raw_sites):
    """Apply the same noise/dedup shaping as offer-hunt.mjs merge()."""
    out = {"generated": datetime.now(timezone.utc).isoformat(),
           "source": "offers_scanner.py (robots.txt + sitemap + soft-404-aware path probing)",
           "sites": {}}
    for k in ("ltd", "tt", "olt"):
        d = raw_sites.get(k)
        if not d:
            out["sites"][k] = {"label": SITES[k]["label"], "origin": SITES[k]["origin"],
                               "badge": SITES[k]["badge"], "signals": [], "pages": [],
                               "note": "not scanned"}
            continue
        pages = list(d.get("pages") or [])
        # boilerplate modal filter
        mset, pset = {}, {}
        for p in pages:
            mk = "|".join(p.get("markers") or [])
            pr = "|".join(p.get("prices") or [])
            mset[mk] = mset.get(mk, 0) + 1
            pset[pr] = pset.get(pr, 0) + 1
        boiler = max(mset.items(), key=lambda x: x[1])[0] if mset else None
        boiler_p = max(pset.items(), key=lambda x: x[1])[0] if pset else None
        def keep(p):
            is_boiler = (boiler and mset.get(boiler, 0) >= 6 and "|".join(p.get("markers") or []) == boiler
                         and boiler_p and pset.get(boiler_p, 0) >= 6
                         and "|".join(p.get("prices") or []) == boiler_p)
            campaignish = re.search(r"black.?friday|sale|deal|flash|offer|discount|category|voucher",
                                    p.get("path", "") + " " + p.get("title", ""), re.I)
            return (not is_boiler) or bool(campaignish)
        pages = [p for p in pages if keep(p)]
        # dedup path + title
        seen_p, seen_t, deduped = set(), set(), []
        for p in sorted(pages, key=lambda x: -x.get("interest", 0)):
            key = p["path"].rstrip("/")
            ttl = re.sub(r"\s+", " ", _ent(p.get("title", ""))).strip().lower()
            if key in seen_p or (ttl and ttl in seen_t):
                continue
            seen_p.add(key)
            if ttl:
                seen_t.add(ttl)
            p["title"] = _ent(p.get("title", ""))
            p["meta"] = _ent(p.get("meta", ""))
            deduped.append(p)
        pages = deduped[:12]
        # signals
        signals = []
        rob = d.get("robots") or {}
        if rob.get("disallows"):
            signals.append({"kind": "robots",
                           "text": "robots.txt disallows (hidden/unindexed paths): "
                                   + ", ".join(rob["disallows"])})
        for sf in d.get("showFlags") or []:
            if sf.get("flags"):
                t = _ent(sf.get("title", ""))
                name = re.sub(r"\s*\|.*$", "", t) if t else ""
                signals.append({"kind": "campaign", "path": sf.get("path"),
                                "text": f"{name} — {', '.join(sf['flags'][:4])}" if name
                                        else ", ".join(sf["flags"])})
        out["sites"][k] = {"label": SITES[k]["label"], "origin": SITES[k]["origin"],
                           "badge": SITES[k]["badge"], "generated": d.get("generated"),
                           "signals": signals[:8], "pages": pages,
                           "sitemapStats": d.get("sitemapStats"), "oltRest": d.get("oltRest"),
                           "counts": {"pages": len(pages),
                                      "rawPages": len(d.get("pages") or []),
                                      "errors": len(d.get("errors") or [])}}
    see = raw_sites.get("see")
    if see:
        out["sites"]["see"] = {"label": see.get("label"), "origin": see.get("origin"), "badge": see.get("badge"),
                               "generated": see.get("generated"), "shows": see.get("shows") or [],
                               "counts": see.get("counts") or {"shows": len(see.get("shows") or [])}}
    return out


def scan_all(include_sitemaps=True):
    raw = {}
    with ThreadPoolExecutor(max_workers=3) as ex:
        futs = {k: ex.submit(scan_site, k, include_sitemaps) for k in ("ltd", "tt", "olt")}
        for k, f in futs.items():
            raw[k] = f.result()
    try:
        raw["see"] = scan_see()
    except Exception as e:
        raw["see"] = {"label": "See Tickets (tour calendars)", "origin": "https://www.seetickets.com",
                      "badge": "see", "shows": [], "errors": [str(e)], "counts": {"shows": 0}}
    data = merge(raw)
    try:
        deals, seat_errs = verify_seats()
        data["seatDeals"] = deals
        data["seatChecked"] = datetime.now(timezone.utc).isoformat()
    except Exception as e:
        data["seatDeals"] = []
        data["seatPassErr"] = str(e)
    return data


# ---------------- in-process cache (TTL) ----------------
_CACHE = {"data": None, "ts": 0.0}
_LOCK = threading.Lock()
TTL_SECONDS = 45 * 60  # rescan at most every 45 min


def get_cached(ttl=TTL_SECONDS, force=False):
    """Return (data, age_seconds). Rescans inline if stale (first caller waits ~20s)."""
    with _LOCK:
        age = time.time() - _CACHE["ts"] if _CACHE["data"] else None
        if (not force) and _CACHE["data"] is not None and age is not None and age < ttl:
            return _CACHE["data"], int(age)
        data = scan_all()
        _CACHE["data"] = data
        _CACHE["ts"] = time.time()
        return data, 0


def warm():
    """Call from cron/scheduled task to keep the cache hot."""
    get_cached(force=True)


if __name__ == "__main__":
    data, age = get_cached(force=True)
    print(json.dumps(data)[:400])
    print(f"total pages: {sum(len(s.get('pages', [])) for s in data['sites'].values())}")


# ============================================================================
# INTEGRATION — add this branch INSIDE your existing /api/seats handler,
# BEFORE the ?p / ?show / ?todaytix / ?olt routing (it already returns 400
# with "Provide ?p=id, ?show=path, ?todaytix=id, or ?olt=slug").
#
# ---- Flask ----
#   from flask import request, jsonify
#   import offers_scanner
#
#   @app.route("/api/seats")
#   def seats():
#       if request.args.get("offers"):
#           force = request.args.get("offers") == "refresh"
#           data, age = offers_scanner.get_cached(force=force)
#           resp = jsonify(data)
#           resp.headers["Access-Control-Allow-Origin"] = "*"
#           resp.headers["Cache-Control"] = "public, max-age=300"
#           return resp
#       # ... your existing ?p= / ?show= / ?todaytix= / ?olt= logic below ...
#
# ---- FastAPI ----
#   from fastapi import FastAPI, Request
#   from fastapi.responses import JSONResponse
#   import offers_scanner
#
#   @app.get("/api/seats")
#   async def seats(request: Request):
#       if request.query_params.get("offers"):
#           force = request.query_params.get("offers") == "refresh"
#           data, age = offers_scanner.get_cached(force=force)
#           return JSONResponse(data, headers={
#               "Access-Control-Allow-Origin": "*",
#               "Cache-Control": "public, max-age=300"})
#       # ... existing param routing below ...
#
# Notes:
#  * First call after a cold start runs the full scan (~20-25s). Keep the cache
#    warm with a cron hit:  curl -s "https://cheapflightfinder.app/api/seats?offers=refresh"
#  * The app's "Try live refresh" button calls  {apiBase}?offers=all  — the branch
#    above answers that (any non-empty value matches; "refresh" forces a rescan).
#  * Response shape must be the OFFERS_DATA object: {generated, source, sites:{ltd,tt,olt}}.
#    scan_all()/get_cached() already produce exactly that shape.
# ============================================================================


# ============================================================================
# SEAT-VERIFIED DEALS (Python port of seat-verify.mjs) — produces seatDeals
# Uses your own apiBase (?show / ?p / ?todaytix / ?olt) for live verification.
# ============================================================================
import json as _json
import re as _re

API_BASE = "https://cheapflightfinder.app/api/seats"   # or http://localhost:PORT/api/seats on the server
TT_NAMES_PY = {313: "Wicked", 302: "The Lion King", 20561: "Hamilton", 300: "Les Misérables",
               308: "The Phantom of the Opera", 304: "Mamma Mia!", 305: "Matilda",
               18456: "SIX", 21015: "Back to the Future", 309: "The Book of Mormon"}
LTD_FLAGGED = ["musical/wicked-tickets", "musical/hamilton-tickets",
               "musical/dirty-dancing-london-tickets", "musical/the-lion-king-tickets"]


def _apiget(url):
    r = _get(url)
    try:
        return r, _json.loads(r["body"])
    except Exception:
        return r, None


def verify_seats(api_base=API_BASE, mode="all"):
    """Return (deals, errors) — the seatDeals array for OFFERS_DATA."""
    deals, errors = [], []

    def add(d):
        deals.append(d)

    # ---- LTD ----
    if mode in ("all", "ltd"):
        paths = []
        for src in ("discounts", "last-minute"):
            r = _get("https://www.londontheatredirect.com/" + src)
            for m in _re.finditer(r'href="/(musical|play|comedy|concert|ballet|pantomime|opera|other)/([a-z0-9-]+)"', r["body"] or ""):
                p = f"{m.group(1)}/{m.group(2)}"
                if p not in paths and len(paths) < 10:
                    paths.append(p)
        for p in LTD_FLAGGED:
            if p not in paths:
                paths.insert(0, p)
        for path in paths[:10]:
            _, disc = _apiget(f"{api_base}?show={urllib.parse.quote(path)}")
            perf_ids = (disc or {}).get("performanceIds") or []
            for pid in perf_ids[:3]:
                _, pr = _apiget(f"{api_base}?p={pid}")
                if not pr or not pr.get("seats"):
                    continue
                date = pr.get("performanceDate") or ""
                if date and date[:10] < time.strftime("%Y-%m-%d"):
                    continue
                seats = [s for s in pr["seats"] if isinstance(s.get("SP"), (int, float)) and s["SP"] > 0]
                if len(seats) < 3:
                    continue
                seats.sort(key=lambda s: s["SP"])
                minsp, maxfp = seats[0]["SP"], max((s.get("FP") or 0) for s in seats)
                below = sum(1 for s in seats if isinstance(s.get("FP"), (int, float)) and s["SP"] < s["FP"])
                oflag = sum(1 for s in seats if "offer" in str(s.get("CC") or "").lower())
                labels = list({str(s.get("Pr") or "").strip() for s in seats if str(s.get("Pr") or "").strip()})[:3]
                mm, yy = (date[:10].split("-") + ["", ""])[:2] if date else ("", "")
                add({"provider": "ltd", "badge": "ltd",
                     "show": path.split("/")[-1].replace("-tickets", "").replace("-", " "),
                     "path": path, "via": "live scan",
                     "offerEvidence": ("seat promo flags: " + ", ".join(labels)) if labels else
                                      (f"{below} of {len(seats)} seats below face value (max face £{maxfp:.0f})" if below else
                                       (f"{oflag} seats carry an offer flag" if oflag else "live scan")),
                     "minPrice": minsp, "currency": "GBP", "quantity": len(seats), "unit": "seats available",
                     "perfDate": date, "performanceId": pid,
                     "bookUrl": f"https://www.londontheatredirect.com/booking/performance/{mm}-{yy}/{pid}",
                     "extras": {"belowFace": below, "offerFlagged": oflag, "prLabels": labels,
                                "median": seats[len(seats)//2]["SP"],
                                "cheapestSeat": {"id": seats[0].get("Iid"), "area": seats[0].get("A"),
                                                 "classFlags": str(seats[0].get("CC") or "")[:60]}}})
                break

    # ---- TodayTix ----
    if mode in ("all", "ttolt"):
        lon = _get("https://www.todaytix.com/london")
        tt_ids = []
        for m in _re.finditer(r"/london/shows/(\d+)", lon["body"] or ""):
            if m.group(1) not in [str(i) for i in tt_ids] and len(tt_ids) < 8:
                tt_ids.append(int(m.group(1)))
        for i in (313, 302, 20561, 18456):
            if i not in tt_ids:
                tt_ids.insert(0, i)
        names = dict(TT_NAMES_PY)
        for m in _re.finditer(r"/london/shows/(\d+)[^>]*>([^<]{3,70})<", lon["body"] or ""):
            if int(m.group(1)) not in names and not _re.match(r"^(See|Book|View)", m.group(2).strip()):
                names[int(m.group(1))] = m.group(2).strip()[:60]
        for eid in tt_ids[:7]:
            _, r = _apiget(f"{api_base}?todaytix={eid}")
            occ = (r or {}).get("occurrences") or []
            live = [o for o in occ if (o.get("quantityAvailable") or 0) > 0
                    and (not o.get("startsAt") or o["startsAt"] > time.strftime("%Y-%m-%dT%H:%M:%S"))]
            prices = [o["priceGBP"] for o in live if isinstance(o.get("priceGBP"), (int, float)) and o["priceGBP"] > 0]
            if not live or not prices:
                continue
            promos = list({str(p) for o in live for p in ((o.get("promotions") or []) or []) if p})[:3]
            live.sort(key=lambda o: o.get("startsAt") or "")
            add({"provider": "tt", "badge": "tt", "show": names.get(eid, f"TodayTix #{eid}"),
                 "via": "live scan",
                 "offerEvidence": ("promotion: " + ", ".join(promos)) if promos else f"{len(live)} live showtimes",
                 "minPrice": min(prices), "currency": "GBP",
                 "quantity": sum(o.get("quantityAvailable") or 0 for o in live),
                 "unit": f"tickets across {len(live)} showtimes", "perfDate": live[0].get("startsAt"),
                 "eventId": str(eid), "bookUrl": f"https://www.todaytix.com/london/shows/{eid}",
                 "extras": {"occurrences": len(live), "promos": promos}})

        # ---- OLT ----
        slugs = []
        for src in ("get-into-london-theatre", "offers/tickets", "sale", "offers"):
            r = _get("https://officiallondontheatre.com/" + src)
            for m in _re.finditer(r'href="https?://officiallondontheatre\.com/show/([a-z0-9-]+)/?"', r["body"] or ""):
                if m.group(1) not in slugs and len(slugs) < 12:
                    slugs.append(m.group(1))
        for s in ("wicked-73606", "les-miserables-76782", "hamilton-tickets-366811"):
            if s not in slugs:
                slugs.append(s)
        for slug in slugs[:8]:
            _, r = _apiget(f"{api_base}?olt={urllib.parse.quote(slug)}")
            dates = (r or {}).get("dates") or []
            live = [d for d in dates if d.get("date", "0") >= time.strftime("%Y-%m-%d")
                    and isinstance(d.get("priceGBP"), (int, float)) and d["priceGBP"] > 0]
            if not live:
                continue
            live.sort(key=lambda d: d["date"])
            add({"provider": "olt", "badge": "olt", "show": _re.sub(r"-\d+$", "", slug).replace("-", " "),
                 "via": "live scan",
                 "offerEvidence": "listed on OLT campaign pages (Get Into London Theatre / Kids Week)",
                 "minPrice": min(d["priceGBP"] for d in live), "currency": "GBP",
                 "quantity": len(live), "unit": "priced dates", "perfDate": live[0]["date"],
                 "slug": slug, "bookUrl": f"https://officiallondontheatre.com/show/{slug}/",
                 "extras": {"pricedDates": len(live)}})

    deals.sort(key=lambda d: (d["provider"] != "ltd", d["minPrice"]))
    return deals, errors
