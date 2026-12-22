// Humble rewrites its markup regularly, so every hook is a list of candidates
// tried in order. Run `steamowned.diagnose()` in the console to see what is matching
// on the current page.
//
// The [data-testid] hooks are the December 2026 redesign. Prefer them: the
// class names there are generic utilities that say nothing about the content.

export const ADAPTERS = [
  {
    name: 'store-grid',           // store front, search results, wishlist, carousels
    cards:  ['[data-testid="product-card"]', 'li.entity-block-container', '.entity-block-container'],
    // Ranked lists put the rank inside the title link ("1Enshrouded"), so the
    // element right after the rank has to be tried before the whole link.
    titles: ['[data-testid="product-count"] + *',
             '[data-testid="product-card-footer"] [data-testid="product-link"]',
             'span.entity-title', '.entity-title'],
    anchor: ['[data-testid="product-thumbnail"]', '.entity-image-container', '.entity-image'],
  },
  {
    name: 'bundle-tier',          // /games/<bundle>, /books/<bundle>, /software/<bundle>
    cards:  ['[data-testid="bundle-item-card"]', '.tier-item-view', '.dd-item-details', '.js-tier-item', '.tier-item'],
    titles: ['.line-clamp-2', '.item-title', '.dd-image-box-caption', '.tier-item-details .item-title', 'h3'],
    anchor: ['[data-testid="product-thumbnail"]', '.dd-image-box-figure', '.item-image', '.tier-item-image'],
  },
  {
    name: 'product-row',          // list-style rows used on some bundle layouts
    cards:  ['.deliverance-item', '.selector-content'],
    titles: ['.item-title', 'h3'],
    anchor: [],
  },
];

/**
 * Genre, publisher, sale and bundle tiles reuse the same card markup as games:
 * "Puzzle", "Ubisoft", "Deals Under $5" and whole bundles all arrive as titled
 * cards. Badging those would be a false positive against any Steam game with a
 * matching name, so they have to be excluded before matching.
 *
 * The discriminator is the link: only games point at /store/<slug>. Tiles can
 * point anywhere (/games/<bundle>, /store/promo/<publisher>, even
 * /humble-holiday-sale-2026), so this lists what a game looks like, not what a
 * tile does. Cards with no link at all are allowed through -- bundle items
 * have none, and the matcher is the safety net.
 */
export const PRODUCT_PATH = /^(?:https?:\/\/[^/]+)?\/store\/(?!(?:search|browse|promo|subscription)\/?$)[^/]+\/?$/i;

export function cardHref(card) {
  const link = card.querySelector && card.querySelector('a[href]');
  return link ? (link.getAttribute('href') || '') : '';
}

export function isProductCard(card) {
  const href = cardHref(card);
  if (!href) return true;

  // Judge the PATH only. Carousels append tracking parameters to ordinary
  // product links, so rejecting anything containing "?" skipped every card
  // in them -- while still letting through what it was meant to catch,
  // since /store/search is a bad path regardless of its query.
  return PRODUCT_PATH.test(href.split('#')[0].split('?')[0]);
}
