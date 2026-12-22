import { log, SCAN_DEBOUNCE } from '../config.js';
import { matchProduct } from '../matching/match.js';
import { setState, state } from '../state.js';
import { ADAPTERS, isProductCard, PRODUCT_PATH } from '../stores/humble.js';
import { badgeCard, makeBadge } from './badge.js';

export function pick(root, selectors) {
  for (const sel of selectors) {
    const el = root.querySelector(sel);
    if (el) return el;
  }
  return null;
}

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
  const stats = {
    seen: document.querySelectorAll('[data-steamowned-product="1"]').length,
    owned: document.querySelectorAll('.steamowned-badge').length,
    hidden: document.querySelectorAll('.steamowned-hide').length,
  };
  // Redrawing the panel changes the page, and that starts another scan. Without
  // this check the two would keep each other going forever.
  if (Object.keys(stats).some(k => stats[k] !== state.stats[k])) setState({ stats });
}

export function scan() {
  if (!state.index) return;
  let fresh = 0;

  for (const adapter of ADAPTERS) {
    for (const cardSel of adapter.cards) {
      document.querySelectorAll(cardSel).forEach(card => {
        // Humble re-renders cards in place, which can wipe a badge without
        // replacing the card element. Re-do the ones that lost theirs.
        const done = card.dataset.steamowned === '1';
        const lostBadge = card.dataset.steamownedBadged === '1' && !card.querySelector('.steamowned-badge');
        if (done && !lostBadge) return;

        const titleEl = pick(card, adapter.titles);
        const title = titleEl && titleEl.textContent.trim();
        if (!title) return;

        card.dataset.steamowned = '1';

        // Not a product (genre/publisher/promo tile) -- never badge it.
        if (!isProductCard(card)) return;

        card.dataset.steamownedProduct = '1';
        if (!done) fresh++;

        const match = matchProduct(state.index, title, extractAppId(card));
        if (match) {
          badgeCard(card, adapter, match);
          card.dataset.steamownedBadged = '1';
        }
      });
    }
  }

  scanProductPage();
  refreshStats();

  if (fresh) log(`scanned ${fresh} new item(s); ${state.stats.owned}/${state.stats.seen} owned on this page`);
}

/** Single-product store pages get one badge next to the title. */
function scanProductPage() {
  if (!PRODUCT_PATH.test(location.pathname)) return;

  const heading = document.querySelector('.product-detail-view h1, .human-name, h1.heading-medium, h1, main h2');
  if (!heading || heading.dataset.steamowned) return;

  const title = heading.textContent.trim();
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
