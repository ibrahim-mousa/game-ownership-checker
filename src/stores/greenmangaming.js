// Green Man Gaming runs on AngularJS, which fills in parts of a page after it has
// loaded. Until then a tile has no name, and the scan leaves it for the next round.

/**
 * Two games can have the same name here, like the old and the new "Resident
 * Evil 4". Only the address of the old one says so: resident-evil-4-2005-pc.
 * Steam has that year in the name: "Resident Evil 4 (2005)".
 */
function withYear(name, address) {
  const year = address.match(/-((?:19|20)\d\d)\b/)?.[1];
  return name && year && !name.includes(year) ? `${name} (${year})` : name;
}

/** The name as text, or else from the picture. */
const readTitle = (el, card) =>
  withYear(el.textContent.trim() || el.getAttribute('alt') || '', card.querySelector('a[href]')?.getAttribute('href') ?? '');

export const greenmangaming = {
  host: 'www.greenmangaming.com',

  // /games/<slug>/, with a language in front if it is not English: /de/games/<slug>/
  productPath: /^(?:https?:\/\/[^/]+)?\/(?:[a-z]{2}\/)?games\/[^/]+\/?$/i,

  // The title is on the page twice. Which one you see depends on the window's width.
  heading: ['.hidden-lg #pdp-title h1', '.visible-lg #pdp-title h1'],
  readHeading: heading => withYear(heading.textContent.trim(), location.pathname),

  // Badged, but not counted: that second title, the tiles a carousel repeats to go round
  // and round, and the search window, which keeps its results after you close it.
  uncounted: '.visible-lg, .cloned, #algolia-search-modal',

  // Carousels keep a place for every tile, so a hidden one would leave a hole.
  neverHideIn: '.whirligig-carousel-container, .mini-carousel, .owl-carousel',

  namesakes: {
    'final fantasy vii': 39140,     // from 2013, Steam now has a newer one by this name
  },

  adapters: [
    {
      name: 'tile',                 // on every page, in the search results and next to a game
      cards:  ['.module'],
      titles: ['.prod-name', 'img[alt]'], // where there is a name, the picture's text is just "Image"
      anchor: ['.image-content', '[ng-controller]'],
      readTitle,
    },
    {
      name: 'banner',               // the big pictures at the top of the home page
      cards:  ['.whirligig-carousel-container .product-block'],
      titles: ['.prod-name'],
      anchor: ['.game-info'],
      readTitle,
    },
    {
      name: 'ranking',              // "Bestsellers" and "Most wishlisted" on the home page
      cards:  ['.list-products li'],
      titles: ['.prod-name'],
      anchor: ['.item-discount', '.item-nodiscount'],
      readTitle,
    },
  ],
};
