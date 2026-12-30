/**
 * offers-freshness.js
 * Standalone freshness badge & ?offers=refresh helper for West End Ticket Finder.
 * Drop into the repo root alongside index.html and include with:
 *   <link rel="stylesheet" href="offers-freshness.css">
 *   <script src="offers-freshness.js" defer></script>
 */
(function () {
  'use strict';

  const API_REFRESH_URL = 'https://cheapflightfinder.app/api/seats?offers=refresh';
  const STALE_HOURS = 24;

  function ensureBadgeElement() {
    let badge = document.getElementById('offersAgeBadge');
    if (badge) return badge;

    const stamp = document.getElementById('offersStamp');
    badge = document.createElement('span');
    badge.id = 'offersAgeBadge';
    badge.className = 'offers-age-badge';
    badge.style.display = 'none';

    if (stamp && stamp.parentNode) {
      stamp.insertAdjacentElement('afterend', badge);
    } else {
      const offersTab = document.getElementById('tab-offers');
      if (offersTab) offersTab.prepend(badge);
    }
    return badge;
  }

  function updateOffersAgeBadge(isoTimestamp) {
    const el = ensureBadgeElement();
    if (!el) return;

    const parsed = Date.parse(isoTimestamp || '');
    if (Number.isNaN(parsed)) {
      el.style.display = 'none';
      el.removeAttribute('title');
      return;
    }

    const ageHours = (Date.now() - parsed) / 36e5;
    const isStale = ageHours > STALE_HOURS;
    const label = ageHours < 1
      ? `${Math.max(1, Math.round(ageHours * 60))}m old`
      : `${ageHours.toFixed(1)}h old`;

    el.textContent = isStale ? `Stale · ${label}` : `Fresh · ${label}`;
    el.title = `Snapshot generated: ${new Date(parsed).toUTCString()}`;
    el.classList.toggle('is-stale', isStale);
    el.classList.toggle('is-fresh', !isStale);
    el.style.display = 'inline-flex';
  }

  async function refreshOffersFromApi() {
    try {
      const res = await fetch(API_REFRESH_URL, { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (data && data.generated) {
        updateOffersAgeBadge(data.generated);
      }
      return data;
    } catch (err) {
      console.warn('[offers-freshness] Live refresh check failed:', err);
      return null;
    }
  }

  function init() {
    if (window.OFFERS_DATA && window.OFFERS_DATA.generated) {
      updateOffersAgeBadge(window.OFFERS_DATA.generated);
    }

    // Re-check when the user clicks any refresh button inside #tab-offers
    document.addEventListener('click', (e) => {
      const btn = e.target && e.target.closest('button');
      if (!btn) return;
      const inOffers = btn.closest('#tab-offers');
      const text = (btn.textContent || '').toLowerCase();
      if (inOffers && text.includes('refresh')) {
        // Give the app's own handler a moment to run, or verify via ?offers=refresh
        setTimeout(() => {
          if (window.OFFERS_DATA && window.OFFERS_DATA.generated) {
            updateOffersAgeBadge(window.OFFERS_DATA.generated);
          }
        }, 600);
        refreshOffersFromApi();
      }
    });
  }

  window.updateOffersAgeBadge = updateOffersAgeBadge;
  window.refreshOffersFromApi = refreshOffersFromApi;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
