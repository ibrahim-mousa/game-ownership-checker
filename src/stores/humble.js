// Humble rewrites its markup regularly, so every hook is a list of candidates
// tried in order. Run `steamowned.diagnose()` in the console to see what is matching
// on the current page.
//
// The [data-testid] hooks are the December 2026 redesign. Prefer them: the
// class names there are generic utilities that say nothing about the content.

export const humble = {
  host: 'www.humblebundle.com',

  // Tiles can point anywhere (/games/<bundle>, /store/promo/<publisher>, even
  // /humble-holiday-sale-2026), so this says what a game looks like, not what a
  // tile does.
  productPath: /^(?:https?:\/\/[^/]+)?\/store\/(?!(?:search|browse|promo|subscription)\/?$)[^/]+\/?$/i,

  // Your own games: the panel offers them as a file here.
  libraryPath: '/home/library',

  // The title on a game's own page.
  heading: '.product-detail-view h1, .human-name, h1.heading-medium, h1, main h2',

  adapters: [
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
  ],
};
