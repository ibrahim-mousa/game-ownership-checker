import { disconnectLibrary, refresh } from './actions.js';
import { probeRequest } from './browser.js';
import { LOG, URL_GAMES_XML, VERSION } from './config.js';
import { matchProduct } from './matching/match.js';
import { normalize, stripEditions } from './matching/titles.js';
import { VOID_TAGS } from './page/badge.js';
import { extractAppId, pick, rescanAll } from './page/scan.js';
import { state } from './state.js';
import { runConnectionTest } from './steam/connection-test.js';
import { ADAPTERS, cardHref, isProductCard } from './stores/humble.js';

export const api = {
  version: VERSION,
  get record() { return state.record; },
  sync: () => refresh({ interactive: false }),
  rescan: rescanAll,
  reset: disconnectLibrary,
  normalize,
  match: (title, appid) => state.index ? matchProduct(state.index, title, appid) : null,
  /** Raw request probe; logs everything the manager returns. */
  async debugFetch(url = URL_GAMES_XML) {
    const r = await probeRequest(url);
    console.log(LOG, r.kind, r);
    return r;
  },

  /** Tests both Steam hosts and prints a verdict. */
  debugAll: () => runConnectionTest(),

  /** Reports every badge in the page: where it is, and whether it renders. */
  badges() {
    const rows = Array.from(document.querySelectorAll('.steamowned-badge')).map(el => {
      const rect = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      const host = el.parentElement;
      return {
        label: el.textContent.trim().slice(0, 24),
        host: host ? host.tagName.toLowerCase() + (host.className ? '.' + String(host.className).split(/\s+/)[0] : '') : '(detached)',
        hostVoid: host ? VOID_TAGS.test(host.tagName) : null,
        w: Math.round(rect.width),
        h: Math.round(rect.height),
        visible: rect.width > 0 && rect.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none',
        position: cs.position,
        zIndex: cs.zIndex,
        hostOverflow: host ? getComputedStyle(host).overflow : null,
      };
    });
    console.table(rows);
    const shown = rows.filter(r => r.visible).length;
    console.log(LOG, `${rows.length} badge(s) in the DOM, ${shown} actually rendering`);
    return rows;
  },

  diagnose() {
    const rows = [];
    for (const adapter of ADAPTERS) {
      for (const sel of adapter.cards) {
        const nodes = document.querySelectorAll(sel);
        if (!nodes.length) { rows.push({ adapter: adapter.name, selector: sel, cards: 0, titled: 0, sample: '' }); continue; }
        let titled = 0, products = 0, sample = '';
        nodes.forEach(n => {
          const t = pick(n, adapter.titles);
          if (t && t.textContent.trim()) {
            titled++;
            if (isProductCard(n)) products++;
            if (!sample) sample = t.textContent.trim();
          }
        });
        rows.push({ adapter: adapter.name, selector: sel, cards: nodes.length, titled, products, sample });
      }
    }
    console.table(rows);
    console.log(LOG, 'library:', state.record ? state.record.games.length + ' games' : 'not connected',
      '| badged on this page:', state.stats.owned, '/', state.stats.seen);
    return rows;
  },
  unmatched() {
    if (!state.index) return [];
    const rows = [];
    const seen = new Set();

    for (const adapter of ADAPTERS) {
      for (const sel of adapter.cards) {
        document.querySelectorAll(sel).forEach(card => {
          const titleEl = pick(card, adapter.titles);
          const title = titleEl && titleEl.textContent.trim();
          if (!title || seen.has(title)) return;
          if (!isProductCard(card)) return; // tiles are excluded by design
          if (matchProduct(state.index, title, extractAppId(card))) return;

          seen.add(title);
          rows.push({
            title,
            normalized: normalize(title),
            deEditioned: stripEditions(normalize(title)),
            href: cardHref(card).slice(0, 60),
          });
        });
      }
    }
    console.table(rows);
    console.log(LOG, rows.length, 'distinct unmatched product(s)');
    return rows;
  },
};
