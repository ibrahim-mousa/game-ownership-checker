import { log, SCAN_DEBOUNCE } from '../config.js';
import { matchProduct } from '../matching/match.js';
import { setState, state } from '../state.js';
import { cardTitle, isProductCard, store } from '../stores/index.js';
import { badgeCard, makeBadge } from './badge.js';

export function extractAppId(el) {
  const read = (node) => {
    if (!node || !node.getAttribute) return null;
    const v = node.getAttribute('data-steam-appid') || node.getAttribute('data-appid');
    return v && /^\d+$/.test(v) ? Number(v) : null;
  };
  const own = read(el);
  if (own) return own;

  const nested = el.querySelector?.('[data-steam-appid],[data-appid]');
  if (nested) {
    const v = read(nested);
    if (v) return v;
  }
  const link = el.querySelector?.('a[href*="steampowered.com/app/"]');
  if (link) {
    const m = link.getAttribute('href').match(/\/app\/(\d+)/);
    if (m) return Number(m[1]);
  }
  return null;
}

/**
 * Counts what is on the page right now, rather than accumulating.
 *
 * Humble rebuilds its cards on resize, so an accumulating total counted the
 * same games again every time the layout changed -- the panel doubled while
 * the badges stayed put. Reading the DOM cannot drift.
 */
function refreshStats() {
  const count = selector => [...document.querySelectorAll(selector)]
    .filter(el => !store.uncounted || !el.closest(store.uncounted)).length;
  const stats = {
    seen: count('[data-steamowned-product="1"]'),
    owned: count('.steamowned-badge:not(.steamowned-badge--preview)'),
    hidden: count('.steamowned-hide'),
  };
  // Redrawing the panel changes the page, and that starts another scan. Without
  // this check the two would keep each other going forever.
  if (Object.keys(stats).some(k => stats[k] !== state.stats[k])) setState({ stats });
}

export function scan() {
  if (!state.index) return;
  let fresh = 0;

  for (const adapter of store.adapters) {
    for (const cardSel of adapter.cards) {
      document.querySelectorAll(cardSel).forEach(card => {
        // Humble re-renders cards in place, which can wipe a badge without
        // replacing the card element. Re-do the ones that lost theirs.
        const done = card.dataset.steamowned === '1';
        const lostBadge = card.dataset.steamownedBadged === '1' && !card.querySelector('.steamowned-badge');
        if (done && !lostBadge) return;

        const title = cardTitle(card, adapter);
        if (!title) return;

        card.dataset.steamowned = '1';

        // Not a product (genre/publisher/promo tile) -- never badge it.
        if (!isProductCard(card)) return;

        // A preview repeats a card that is already counted.
        if (adapter.variant !== 'preview') {
          card.dataset.steamownedProduct = '1';
          if (!done) fresh++;
        }

        const match = matchProduct(state.index, title, extractAppId(card));
        if (match) {
          badgeCard(card, adapter, match);
          card.dataset.steamownedBadged = '1';
        }
      });
    }
  }

  if (store.productPath.test(location.pathname)) {
    for (const selector of [store.heading].flat()) scanHeading(document.querySelector(selector));
  }
  refreshStats();

  if (fresh) log(`scanned ${fresh} new item(s); ${state.stats.owned}/${state.stats.seen} owned on this page`);
}

/** A game's own page gets a badge next to its title. */
function scanHeading(heading) {
  if (!heading || heading.dataset.steamowned) return;

  const title = (store.readHeading ? store.readHeading(heading) : heading.textContent).trim();
  if (!title) return;
  heading.dataset.steamowned = '1';
  heading.dataset.steamownedProduct = '1';

  const match = matchProduct(state.index, title, extractAppId(document.body));
  if (!match) return;

  const badge = makeBadge(match, 'inline');
  heading.insertAdjacentElement('afterend', badge);
}

/**
 * Removes every mark this script has put on the page: badges, the data-
 * attributes that stop cards being re-processed, and the display treatments.
 * Shared so the two callers cannot drift -- they already had to be kept in
 * step by hand every time a new marker was added.
 */
export function clearPageMarks() {
  document.querySelectorAll('.steamowned-badge').forEach(el => el.remove());
  document.querySelectorAll('[data-steamowned]').forEach(el => {
    delete el.dataset.steamowned;
    delete el.dataset.steamownedBadged;
    delete el.dataset.steamownedProduct;
  });
  document.querySelectorAll('.steamowned-match').forEach(el => {
    el.classList.remove('steamowned-match', 'steamowned-dim', 'steamowned-hide');
  });
  setState({ stats: { seen: 0, owned: 0, hidden: 0 } });
}

export function rescanAll() {
  clearPageMarks();
  scan();
}

let scanTimer = null;
function scheduleScan() {
  clearTimeout(scanTimer);
  scanTimer = setTimeout(scan, SCAN_DEBOUNCE);
}

export function startObserver() {
  new MutationObserver(scheduleScan).observe(document.body, { childList: true, subtree: true });

  // Humble is a SPA. On navigation, clear everything and start over - React
  // reuses nodes, so a stale badge can otherwise outlive the product it named.
  let lastPath = location.pathname;
  setInterval(() => {
    if (location.pathname === lastPath) return;
    lastPath = location.pathname;
    rescanAll();
  }, 700);
}
