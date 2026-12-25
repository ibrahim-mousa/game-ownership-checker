// Fanatical draws its pages in the browser and names its elements after its own
// parts, so the class names below say what they are.

export const fanatical = {
  host: 'www.fanatical.com',

  // /en/game/<slug>. Bundles, books and gift cards have folders of their own.
  productPath: /^(?:https?:\/\/[^/]+)?\/[a-z-]+\/(?:game|dlc)\/[^/]+\/?$/i,

  heading: 'h1.product-name',

  // Names of up to 7 letters get something added there, in the language you read
  // the site in: "Stray - Steam Game". The path above the title ends with the plain
  // name, but for an edition it only says "Super Deluxe Edition".
  readHeading(heading) {
    const name = document.querySelector('.breadcrumb-item.active')?.textContent;
    return heading.textContent.startsWith(`${name} - `) ? name : heading.textContent;
  },

  // Sliders show a few cards per page, and the next ones don't move up. Those
  // cards stay, so the popup they open has to stay as well.
  neverHideIn: '.SiteSlider, .HitCardPopup',

  adapters: [
    {
      name: 'grid',                 // lists, search, sales and most carousels: the name is only in the cover's alt text
      cards:  ['.HitCard'],
      titles: ['.product-cover-container img[alt]'],
      anchor: ['.product-cover-container'],
      // The same in every language.
      readTitle: img => img.getAttribute('alt').replace(/^Product cover for /, ''),
    },
    {
      name: 'popup',                // opens over a card while you point at it, and covers its badge
      cards:  ['.HitCardPopup'],
      titles: ['.HitCardPopup__title'],
      anchor: [],
      variant: 'preview',
    },
    {
      name: 'bundle',               // the games inside a bundle, and those you can pick for your own
      cards:  ['.PickAndMixCard', '.PickAndMixListCard', '.bundle-game-card'],
      titles: ['.card-product-name', '.PickAndMixListCard__name'],
      anchor: ['.cover-container', '.PickAndMixListCard__cover'],
      // Courses can be called the same as a game. They have no platform logo.
      readTitle: (name, card) => card.querySelector('.drm-container') ? name.textContent : '',
    },
    {
      name: 'featured',             // the big panels on the home and sale pages
      cards:  ['.CarouselCard'],
      titles: ['.CarouselCard__coverContainer__overlay'],
      anchor: ['.CarouselCard__coverContainer'],
    },
    {
      name: 'review',               // "Fanatical Gamers Recommend", and suggestions on other pages
      cards:  ['.fan-favourite-card', '.fan-favourite-card-3-panel', '.fan-favourite-card-recommendations'],
      titles: ['.game-name', '.name-container'],
      anchor: ['.cover-container'],
    },
    {
      name: 'related',              // DLC and related games on a game's page
      cards:  ['.related-product-card'],
      titles: ['.name-container'],
      anchor: [],                   // the picture is not shown in narrow windows
    },
    {
      name: 'wishlist',
      cards:  ['.wishlist-card'],
      titles: ['.item-name'],
      anchor: ['.image-container'],
    },
    {
      name: 'best-of',              // "Best games of 2026", in wide and narrow windows
      cards:  ['.ts-item', '.product-list-card'],
      titles: ['.ts-title', '.list-card-name'],
      anchor: ['.product-cover-container'],
    },
  ],
};
