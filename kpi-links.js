/**
 * kpi-links.js
 * Makes the 4 top KPI dashboard cards clickable into the provider's booking /
 * date-and-time page, and adds direct action chips inside each card.
 * Include in index.html after the main inline script:
 *   <link rel="stylesheet" href="kpi-links.css">
 *   <script src="kpi-links.js" defer></script>
 */
(function () {
  "use strict";

  function buildLtdUrl(perfId, dateKey, show) {
    const parts = String(dateKey || "").split("-");
    if (parts.length === 3 && perfId) {
      return `https://www.londontheatredirect.com/booking/performance/${parts[1]}-${parts[0]}/${perfId}`;
    }
    return show && show.ltdPath
      ? `https://www.londontheatredirect.com/${show.ltdPath}`
      : "https://www.londontheatredirect.com/";
  }

  function buildTtUrl(eventId, occ) {
    if (!eventId) return "https://www.todaytix.com/london";
    if (!occ) return `https://www.todaytix.com/london/shows/${eventId}`;
    const params = new URLSearchParams({
      product_id: String(eventId),
      content_product_id: String(eventId),
      product_type: "show",
      qt: "2",
      showtime_id: String(occ.id || ""),
      slot: occ.slot || "",
      date: occ.dateKey || "",
    });
    return `https://www.todaytix.com/booking/seating-plan?${params.toString()}`;
  }

  function buildOltUrl(baseUrl, dateKey) {
    const base = baseUrl || "https://officiallondontheatre.com/";
    if (!dateKey) return base;
    const sep = base.includes("?") ? "&" : "?";
    return `${base}${sep}date=${encodeURIComponent(dateKey)}#date=${encodeURIComponent(dateKey)}`;
  }

  function toDateKeyLondon(isoOrStr) {
    if (!isoOrStr) return "";
    const s = String(isoOrStr);
    const d = new Date(s);
    if (!Number.isNaN(d.getTime()) && /T|Z|[+-]\d{2}:?\d{2}/.test(s)) {
      return new Intl.DateTimeFormat("en-CA", {
        timeZone: "Europe/London",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(d);
    }
    const m = s.match(/(\d{4}-\d{2}-\d{2})/);
    return m ? m[1] : "";
  }

  function toSlotLondon(isoOrStr) {
    if (!isoOrStr) return "";
    const s = String(isoOrStr);
    const d = new Date(s);
    if (!Number.isNaN(d.getTime()) && /T|Z|[+-]\d{2}:?\d{2}/.test(s)) {
      return new Intl.DateTimeFormat("en-GB", {
        timeZone: "Europe/London",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      }).format(d);
    }
    const m = s.match(/\b(\d{1,2}:\d{2})\b/);
    return m ? m[1].padStart(5, "0") : "";
  }

  function findShowConfig() {
    const sel = document.getElementById("showSelect");
    const val = sel ? sel.value : "wicked";
    const presets = {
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
    if (val === "custom") {
      return {
        ltdPath: (document.getElementById("customLtdPath")?.value || "").trim(),
        ttId: (document.getElementById("customTtId")?.value || "").trim(),
        oltSlug: (document.getElementById("customOltSlug")?.value || "").trim(),
      };
    }
    return presets[val] || presets.wicked;
  }

  function renderChips(card, links) {
    let row = card.querySelector(".kpi-book-row");
    if (!links || links.length === 0) {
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
    links.forEach((item, idx) => {
      const a = document.createElement("a");
      a.className = "kpi-book-link" + (idx === 0 ? " primary" : "");
      a.href = item.url;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      a.textContent = item.label;
      a.addEventListener("click", (e) => e.stopPropagation());
      row.appendChild(a);
    });

    card.dataset.primaryUrl = links[0].url;
    card.classList.add("is-clickable");
    card.setAttribute("role", "link");
    card.setAttribute("tabindex", "0");
    card.title = `Open ${links[0].label}`;
  }

  function syncKpiLinks() {
    const kpiGrid = document.querySelector(".kpi-grid");
    if (!kpiGrid) return;
    const cards = kpiGrid.querySelectorAll(".kpi-card");
    if (cards.length < 4) return;

    const [overallCard, ltdCard, ttCard, oltCard] = cards;
    const show = findShowConfig();

    // Parse best available links from the rendered 3-Way Comparison table first (slot-aware)
    let bestLtdLink = null;
    let bestTtLink = null;
    let bestOltLink = null;

    const compareRows = Array.from(document.querySelectorAll("#compareTableBody tr"));
    let bestOverallPrice = Infinity;
    let bestOverallLink = null;
    let bestOverallLabel = "Book Cheapest Slot";

    for (const tr of compareRows) {
      const tds = tr.querySelectorAll("td");
      if (tds.length < 7) continue;
      const parsePrice = (txt) => {
        const m = /£\s*([\d.,]+)/.exec(txt || "");
        return m ? parseFloat(m[1].replace(/,/g, "")) : NaN;
      };
      const ltdP = parsePrice(tds[1].textContent);
      const ttP = parsePrice(tds[2].textContent);
      const oltP = parsePrice(tds[3].textContent);
      const anchors = Array.from(tds[6].querySelectorAll("a"));

      const ltdA = anchors.find((a) => a.textContent.trim().startsWith("LTD"));
      const ttA = anchors.find((a) => a.textContent.trim().startsWith("TT"));
      const oltA = anchors.find((a) => a.textContent.trim().startsWith("OLT"));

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

    // Fallback URLs from show presets
    const fallbackLtd = show.ltdPath
      ? `https://www.londontheatredirect.com/${show.ltdPath}`
      : "https://www.londontheatredirect.com/";
    const fallbackTt = show.ttId
      ? `https://www.todaytix.com/london/shows/${show.ttId}`
      : "https://www.todaytix.com/london";
    const fallbackOlt = show.oltSlug
      ? `https://officiallondontheatre.com/show/${show.oltSlug}/`
      : "https://officiallondontheatre.com/";

    // Try to extract exact OLT date from kpiOltSub ("From Tue, 19 Jan 2027 ...")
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

    // Card 1: Best Site Win Rate -> jumps to cheapest overall slot + quick provider links
    const overallLinks = [];
    if (bestOverallLink) overallLinks.push({ label: bestOverallLabel, url: bestOverallLink });
    overallLinks.push({ label: "OLT Dates", url: oltDatedUrl });
    overallLinks.push({ label: "LTD", url: bestLtdLink || fallbackLtd });
    renderChips(overallCard, overallLinks);

    // Card 2: LTD Cheapest Seat
    const ltdTopLink = document.querySelector("#seatsTableBody tr a.book-chip")?.href || bestLtdLink || fallbackLtd;
    renderChips(ltdCard, [
      { label: "Book LTD Slot →", url: ltdTopLink },
      { label: "Show Page", url: fallbackLtd },
    ]);

    // Card 3: TodayTix Lowest
    const ttTopLink = bestTtLink || fallbackTt;
    renderChips(ttCard, [
      { label: "Book TodayTix Slot →", url: ttTopLink },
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
      if (!card || !card.dataset.primaryUrl) return;
      window.open(card.dataset.primaryUrl, "_blank", "noopener,noreferrer");
    });

    kpiGrid.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      const card = e.target.closest(".kpi-card.is-clickable");
      if (!card || !card.dataset.primaryUrl) return;
      e.preventDefault();
      window.open(card.dataset.primaryUrl, "_blank", "noopener,noreferrer");
    });
  }

  function init() {
    wireCardNavigation();
    syncKpiLinks();

    const targets = [
      document.getElementById("compareTableBody"),
      document.getElementById("seatsTableBody"),
      document.getElementById("kpiOverallSub"),
      document.getElementById("kpiLtdSub"),
      document.getElementById("kpiTtSub"),
      document.getElementById("kpiOltSub"),
      document.getElementById("showSelect"),
    ].filter(Boolean);

    const observer = new MutationObserver(() => syncKpiLinks());
    targets.forEach((el) => observer.observe(el, { childList: true, subtree: true, characterData: true }));
    document.getElementById("showSelect")?.addEventListener("change", () => setTimeout(syncKpiLinks, 50));
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
