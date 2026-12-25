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

  // The carousel would keep turning to the empty slide.
  neverHideIn: '.big-spot-v2',

  // Steam has another game by each of these names, often the remake. The number is
  // GOG's game on Steam, or null if Steam doesn't have it. Found in December 2026
  // by comparing GOG's whole catalogue with Steam's, by maker and year. Listed are
  // the ones where Steam's other game has 100 reviews or more.
  namesakes: {
    'resident evil': 4249100,     // from 1997: "Resident Evil (1996)", not the remaster
    'resident evil 2': 4249110,   // from 1999: "Resident Evil 2 (1998)", not the remake
    'resident evil 3': 4249120,   // from 2000: "Resident Evil 3 Nemesis (1999)", not the remake
    'xiii': 1170760,              // from 2003: "XIII - Classic", not the remake
    'screamer': 697580,           // from 1995, not the one from 2026
    'flashback': 961620,          // the original's new version, not the remake from 2013
    'nightshade': 1028500,        // from 1992, not the visual novel
    'redline': 328460,            // from 1999, not "Red Line"
    'theatre of war': 1649340,    // from 1992, not the one from 2007
    'tornado': 2557370,           // the flight simulator, not "Tornado!"
    'hellfire': 2237190,          // by Toaplan
    'return': 1537080,            // by Dead Unicorn, not "Return."
    'the guest': 402040,          // by Team Gotham
    'the gap': 1458300,           // by Label This
    'leylines': 585820,           // by Crystal Shard, not "Ley Lines"
    'never give up': 609420,      // by Massive Monster, not "Never give up!"
    'revenant': null,             // from 1999
    'clash': null,                // from 1998
    'last resort': null,          // from 1992
    'echelon': null,              // from 1988
  },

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
