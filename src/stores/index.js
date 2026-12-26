import { fanatical } from './fanatical.js';
import { gog } from './gog.js';
import { greenmangaming } from './greenmangaming.js';
import { humble } from './humble.js';

// One entry per store. A new one also needs its @match line in header.txt.
const STORES = [humble, gog, fanatical, greenmangaming];

/** The store you are browsing. */
export const store = STORES.find(s => s.host === location.hostname);

/** The name on a card, or '' if it has none. */
export function cardTitle(card, adapter) {
  for (const sel of adapter.titles) {
    const el = card.querySelector(sel);
    if (el) return (adapter.readTitle ? adapter.readTitle(el, card) : el.textContent).trim();
  }
  return '';
}

/** Where a card links to. On some pages the card is the link itself. */
export function cardHref(card) {
  return card.getAttribute('href') || card.querySelector('a[href]')?.getAttribute('href') || '';
}

/**
 * Stores reuse the same cards for things that are not games: genres,
 * publishers, sales. Badging those would be a false positive against any Steam
 * game with a matching name, so they have to be excluded before matching.
 *
 * The discriminator is the link: a game links to its own page, and each store's
 * productPath says what that looks like. Cards with no link at all are allowed
 * through -- Humble's bundle items have none, and the matcher is the safety net.
 */
export function isProductCard(card) {
  const href = cardHref(card);
  if (!href) return true;

  // Judge the PATH only. Carousels append tracking parameters to ordinary
  // product links, so rejecting anything containing "?" skipped every card
  // in them -- while still letting through what it was meant to catch,
  // since /store/search is a bad path regardless of its query.
  return store.productPath.test(href.split('#')[0].split('?')[0]);
}
