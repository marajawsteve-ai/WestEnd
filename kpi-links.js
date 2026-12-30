/**
 * kpi-links.js
 * Makes the 4 top KPI dashboard cards clickable into the selected show's
 * booking / date-and-time page, and adds direct action chips inside each card.
 */
(function () {
  "use strict";

  const PRESETS = {
    "wicked": { ltdPath: "musical/wicked-tickets", ttId: "313", oltSlug: "wicked-73606" },
    "lion-king": { ltdPath: "musical/the-lion-king-tickets", ttId: "302", oltSlug: "disneys-the-lion-king-92712" },
    "hamilton": { ltdPath: "musical/hamilton-tickets", ttId: "20561", oltSlug: "hamilton-tickets-366811" },
    "les-mis": { ltdPath: "musical/les-miserables-tickets", ttId: "300", oltSlug: "les-miserables-76782" },
    "phantom": { ltdPath: "musical/the-phantom-of-the-opera-tickets", ttId: "308", oltSlug: "the-phantom-of-the-opera-98504" },
    "mamma-mia": { ltdPath: "musical/mamma-mia-tickets", ttId: "304", oltSlug: "mamma-mia-148257" },
    "matilda": { ltdPath: "musical/matilda-the-musical-tickets", ttId: "305", oltSlug: "matilda-the-musical-116048" },
    "six": { ltdPath: "musical/six-the-musical-tickets", ttId: "18456", oltSlug: "six-vaudeville-theatre-111428236" },
    "bttf": { ltdPath: "musical/back-to-the-future-the-musical-tickets", ttId: "21015", oltSlug: "back-to-the-future-the-musical-111424290" },
    "book-of-mormon": { ltdPath: "musical/the-book-of-mormon-tickets", ttId: "309", oltSlug: "the-book-of-mormon-157833" },
  };

  function getShowConfig() {
    const sel = document.getElementById("showSelect");
    const val = sel ? sel.value : "wicked";
    if (val === "custom") {
      return {
        id: "custom",
        ltdPath: (document.getElementById("customLtdPath")?.value || "").trim(),
        ttId: (document.getElementById("customTtId")?.value || "").trim(),
        oltSlug: (document.getElementById("customOltSlug")?.value || "").trim(),
      };
    }
    const base = PRESETS[val] || PRESETS.wicked;
    return { id: val, ...base };
  }

  function buildOltUrl(baseUrl, dateKey) {
    const base = baseUrl || "https://officiallondontheatre.com/";
    if (!dateKey) return base;
    const sep = base.includes("?") ? "&" : "?";
    return `${base}${sep}date=${encodeURIComponent(dateKey)}#date=${encodeURIComponent(dateKey)}`;
  }

  function urlMatchesShow(url, show) {
    if (!url || !show) return false;
    const u = String(url).toLowerCase();
    if (show.oltSlug && u.includes(show.oltSlug.toLowerCase())) return true;
    if (show.ltdPath && u.includes(show.ltdPath.toLowerCase())) return true;
    if (show.ttId && new RegExp(`(?:shows/|product_id=)${show.ttId}(?:\D|$)`).test(u)) return true;
    return false;
  }

  function isValidBookingHref(href) {
    if (!href) return false;
    try {
      const parsed = new URL(href, window.location.href);
      return parsed.protocol === "https:" || parsed.protocol === "http:";
    } catch {
      return false;
    }
  }

  function parsePrice(txt) {
    const m = /£\s*([\d.,]+)/.exec(txt || "");
    return m ? parseFloat(m[1].replace(/,/g, "")) : NaN;
  }

  function renderChips(card, links) {
    const validLinks = (links || []).filter((item) => item && isValidBookingHref(item.url));
    let row = card.querySelector(".kpi-book-row");
    if (validLinks.length === 0) {
      if (row) row.remove();
      card.classList.remove("is-clickable");
      card.removeAttribute("role");
      card.removeAttribute("tabindex");
      card.dataset.primaryUrl = "";
      return;
    }

    if (!row) {
      row = document.createElement("div");
      row.className = "kpi-book-row";
      card.appendChild(row);
    }

    row.innerHTML = "";
    validLinks.forEach((item, idx) => {
      const a = document.createElement("a");
      a.className = "kpi-book-link" + (idx === 0 ? " primary" : "");
      a.href = item.url;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      a.textContent = item.label;
      a.addEventListener("click", (e) => e.stopPropagation());
      row.appendChild(a);
    });

    card.dataset.primaryUrl = validLinks[0].url;
    card.classList.add("is-clickable");
    card.setAttribute("role", "link");
    card.setAttribute("tabindex", "0");
    card.title = `Open ${validLinks[0].label}`;
  }

  function syncKpiLinks() {
    const kpiGrid = document.querySelector(".kpi-grid");
    if (!kpiGrid) return;
    const cards = kpiGrid.querySelectorAll(".kpi-card");
    if (cards.length < 4) return;

    const [overallCard, ltdCard, ttCard, oltCard] = cards;
    const show = getShowConfig();

    const fallbackLtd = show.ltdPath
      ? `https://www.londontheatredirect.com/${show.ltdPath}`
      : "https://www.londontheatredirect.com/";
    const fallbackTt = show.ttId
      ? `https://www.todaytix.com/london/shows/${show.ttId}`
      : "https://www.todaytix.com/london";
    const fallbackOlt = show.oltSlug
      ? `https://officiallondontheatre.com/show/${show.oltSlug}/`
      : "https://officiallondontheatre.com/";

    // Only accept table links that belong to the currently selected show
    let bestLtdLink = null;
    let bestTtLink = null;
    let bestOltLink = null;

    let bestOverallPrice = Infinity;
    let bestOverallLink = null;
    let bestOverallLabel = null;

    const compareRows = Array.from(document.querySelectorAll("#compareTableBody tr"));
    for (const tr of compareRows) {
      const tds = tr.querySelectorAll("td");
      if (tds.length < 7) continue;

      const ltdP = parsePrice(tds[1].textContent);
      const ttP = parsePrice(tds[2].textContent);
      const oltP = parsePrice(tds[3].textContent);
      const anchors = Array.from(tds[6].querySelectorAll("a"));

      const ltdA = anchors.find((a) => a.textContent.trim().startsWith("LTD") && urlMatchesShow(a.href, show));
      const ttA = anchors.find((a) => a.textContent.trim().startsWith("TT") && urlMatchesShow(a.href, show));
      const oltA = anchors.find((a) => a.textContent.trim().startsWith("OLT") && urlMatchesShow(a.href, show));

      if (ltdA && !bestLtdLink) bestLtdLink = ltdA.href;
      if (ttA && !bestTtLink) bestTtLink = ttA.href;
      if (oltA && !bestOltLink) bestOltLink = oltA.href;

      const candidates = [
        { p: ltdP, a: ltdA, tag: "LTD" },
        { p: ttP, a: ttA, tag: "TodayTix" },
        { p: oltP, a: oltA, tag: "OLT" },
      ].filter((c) => Number.isFinite(c.p) && c.a);

      for (const c of candidates) {
        if (c.p < bestOverallPrice) {
          bestOverallPrice = c.p;
          bestOverallLink = c.a.href;
          bestOverallLabel = `Book ${c.tag} (${c.a.textContent.trim()})`;
        }
      }
    }

    // Check LTD seats table link only if it matches the selected show
    const seatRowLink = document.querySelector("#seatsTableBody tr a.book-chip")?.href || null;
    const ltdSlotLink = (seatRowLink && urlMatchesShow(seatRowLink, show))
      ? seatRowLink
      : (bestLtdLink || fallbackLtd);

    // Exact OLT date from kpiOltSub ("From Tue, 19 Jan 2027 ...")
    const oltSubText = document.getElementById("kpiOltSub")?.textContent || "";
    const oltDateMatch = /From\s+[A-Za-z]{3},\s+(\d{1,2}\s+[A-Za-z]{3}\s+\d{4})/.exec(oltSubText);
    let oltDatedUrl = bestOltLink || fallbackOlt;
    if (oltDateMatch) {
      const parsed = new Date(oltDateMatch[1] + " UTC");
      if (!Number.isNaN(parsed.getTime())) {
        const isoDate = parsed.toISOString().slice(0, 10);
        oltDatedUrl = buildOltUrl(fallbackOlt, isoDate);
      }
    }

    // Card 1: Best Site Win Rate
    const overallLinks = [];
    if (bestOverallLink) {
      overallLinks.push({ label: bestOverallLabel, url: bestOverallLink });
    } else {
      overallLinks.push({ label: "OLT Dates", url: oltDatedUrl });
    }
    overallLinks.push({ label: "LTD Show", url: fallbackLtd });
    overallLinks.push({ label: "TodayTix", url: fallbackTt });
    renderChips(overallCard, overallLinks);

    // Card 2: LTD Cheapest Seat
    renderChips(ltdCard, [
      { label: ltdSlotLink === fallbackLtd ? "LTD Show Page →" : "Book LTD Slot →", url: ltdSlotLink },
      { label: "Show Page", url: fallbackLtd },
    ]);

    // Card 3: TodayTix Lowest
    const ttTarget = bestTtLink || fallbackTt;
    renderChips(ttCard, [
      { label: ttTarget === fallbackTt ? "TodayTix Show →" : "Book TodayTix Slot →", url: ttTarget },
      { label: "Show Page", url: fallbackTt },
    ]);

    // Card 4: Official London Theatre (OLT)
    renderChips(oltCard, [
      { label: "Book OLT Date →", url: oltDatedUrl },
      { label: "All Dates", url: fallbackOlt },
    ]);
  }

  function wireCardNavigation() {
    const kpiGrid = document.querySelector(".kpi-grid");
    if (!kpiGrid || kpiGrid.dataset.kpiNavWired) return;
    kpiGrid.dataset.kpiNavWired = "1";

    kpiGrid.addEventListener("click", (e) => {
      if (e.target.closest("a")) return;
      const card = e.target.closest(".kpi-card.is-clickable");
      if (!card || !isValidBookingHref(card.dataset.primaryUrl)) return;
      window.open(card.dataset.primaryUrl, "_blank", "noopener,noreferrer");
    });

    kpiGrid.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      const card = e.target.closest(".kpi-card.is-clickable");
      if (!card || !isValidBookingHref(card.dataset.primaryUrl)) return;
      e.preventDefault();
      window.open(card.dataset.primaryUrl, "_blank", "noopener,noreferrer");
    });
  }

  function clearStaleLinksOnScanStart() {
    const kpiGrid = document.querySelector(".kpi-grid");
    if (!kpiGrid) return;
    kpiGrid.querySelectorAll(".kpi-card").forEach((card) => {
      renderChips(card, []);
    });
  }

  function init() {
    wireCardNavigation();
    syncKpiLinks();

    // Clear stale show links as soon as the user switches shows or starts a new scan
    document.getElementById("showSelect")?.addEventListener("change", () => {
      clearStaleLinksOnScanStart();
      setTimeout(syncKpiLinks, 60);
    });
    document.getElementById("scanBtn")?.addEventListener("click", () => {
      clearStaleLinksOnScanStart();
    });

    const targets = [
      document.getElementById("compareTableBody"),
      document.getElementById("seatsTableBody"),
      document.getElementById("kpiOverallSub"),
      document.getElementById("kpiLtdSub"),
      document.getElementById("kpiTtSub"),
      document.getElementById("kpiOltSub"),
    ].filter(Boolean);

    const observer = new MutationObserver(() => syncKpiLinks());
    targets.forEach((el) => observer.observe(el, { childList: true, subtree: true, characterData: true }));
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
