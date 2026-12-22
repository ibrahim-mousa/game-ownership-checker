// GOG has two generations of pages. The home page, catalogue and sales are the
// newer one and carry selenium-id attributes; a game's own page is the older one
// and only has class names.

// "<name> - cover art image", in each of GOG's languages.
const COVER_ART = / - cover art image$| Cover-Art-Bild$|^Image de couverture de | - obraz okładki$| изображение обложки$| 封面艺术图像$/;

// The name can come after a "DLC" or "MOD" label.
const TITLES = ['[selenium-id="productTitleLabel"] + *', '[selenium-id="productTitle"]', '.product-tile__title'];

export const gog = {
  host: 'www.gog.com',

  // /game/<slug>, usually with the language in front: /en/game/<slug>
  productPath: /^(?:https?:\/\/[^/]+)?\/(?:[a-z]{2}\/)?game\/[^/]+\/?$/i,

  heading: '.productcard-basics__title',

  adapters: [
    {
      name: 'tile',                 // home page, catalogue, search, sales, and the lists on a game's page
      cards:  ['.product-tile'],
      titles: TITLES,
      anchor: ['.product-tile__image-wrapper', '.product-tile__cover'],
    },
    {
      name: 'preview',              // opens over a tile while you point at it, and covers its badge
      cards:  ['product-tile-extended'],
      titles: TITLES,
      anchor: ['.product-tile-extended__slider-wrapper'],
      variant: 'preview',
    },
    {
      name: 'banner',               // the rotating banners on the home page
      cards:  ['.big-spot-v2'],
      titles: ['.big-spot-v2__title'],
      anchor: [],
      neverHide: true,              // the carousel would keep turning to the empty slide
    },
    {
      name: 'ranking',              // "Top wishlisted" on the home page: the name is only in the picture's alt text
      cards:  ['.ranking-product-tile'],
      titles: ['img[alt]'],
      anchor: ['.ranking-product-tile__image-wrapper'],
      readTitle: img => img.getAttribute('alt').replace(COVER_ART, ''),
    },
  ],
};
