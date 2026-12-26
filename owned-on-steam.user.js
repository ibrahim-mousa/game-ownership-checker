// ==UserScript==
// @name         Owned on Steam
// @namespace    https://github.com/ibrahim-mousa/game-ownership-checker
// @version      3.10.0
// @description  Badges games you already own on Steam while you browse game stores. No Steam API key required.
// @author       Ibrahim Mousa
// @license      MIT
// @homepageURL  https://github.com/ibrahim-mousa/game-ownership-checker
// @supportURL   https://github.com/ibrahim-mousa/game-ownership-checker/issues
// @downloadURL  https://raw.githubusercontent.com/ibrahim-mousa/game-ownership-checker/master/owned-on-steam.user.js
// @updateURL    https://raw.githubusercontent.com/ibrahim-mousa/game-ownership-checker/master/owned-on-steam.user.js
// @match        https://www.humblebundle.com/*
// @match        https://www.gog.com/*
// @match        https://www.fanatical.com/*
// @match        https://www.greenmangaming.com/*
// @connect      steamcommunity.com
// @connect      store.steampowered.com
// @connect      api.steampowered.com
// @connect      raw.githubusercontent.com
// @grant        GM_xmlhttpRequest
// @grant        GM.xmlHttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_deleteValue
// @grant        GM_addStyle
// @grant        unsafeWindow
// @run-at       document-idle
// @noframes
// ==/UserScript==

/*
 * Built from src/ in https://github.com/ibrahim-mousa/game-ownership-checker.
 * Don't edit this file: change the files in src/, then run `pnpm build`.
 *
 * How this works
 * --------------
 * Your Steam library is read through your existing Steam browser session:
 *
 *   https://steamcommunity.com/my/games?tab=all           -> appids + names
 *   https://store.steampowered.com/dynamicstore/userdata/ -> owned appid set
 *
 * GM_xmlhttpRequest sends your steamcommunity.com / steampowered.com cookies,
 * so this works on PRIVATE libraries and needs no API key and no profile URL.
 * The only requirement is being signed in to Steam in the same browser.
 *
 * Nothing is sent anywhere. The library is stored locally by your userscript
 * manager and only ever compared against titles on the page.
 */

(function () {
  'use strict';

  const VERSION       = '3.10.0'; // filled in by the build, from header.txt
  const STORE_KEY     = 'steamowned.library.v1';
  const UPDATE_KEY    = 'steamowned.update.v1';
  const SETTINGS_KEY  = 'steamowned.settings.v1';
  const UPDATE_EVERY  = 24 * 60 * 60 * 1000;
  const LOG           = '[HB Steam]';
  const STALE_AFTER   = 24 * 60 * 60 * 1000; // background refresh after a day
  const SCAN_DEBOUNCE = 250;
  const REQ_TIMEOUT   = 30000;

  // l=english: the page names games in its own language, and stores are matched in English.
  const URL_GAMES_HTML = 'https://steamcommunity.com/my/games?tab=all&l=english';
  const URL_GAMES_XML  = 'https://steamcommunity.com/my/games?tab=all&xml=1';
  const URL_COMMUNITY = 'https://steamcommunity.com/';
  const URL_DEEP_PATH = 'https://steamcommunity.com/login/home/';
  const URL_MY_REDIR  = 'https://steamcommunity.com/my/';
  const URL_USERDATA  = 'https://store.steampowered.com/dynamicstore/userdata/';
  const URL_OWNED_API = 'https://api.steampowered.com/IPlayerService/GetOwnedGames/v1/';
  const URL_LOGIN     = 'https://steamcommunity.com/login/home/'; // not the store's: the library is read from here
  const URL_ISSUES    = 'https://github.com/ibrahim-mousa/game-ownership-checker/issues/new';
  const URL_SCRIPT    = 'https://raw.githubusercontent.com/ibrahim-mousa/game-ownership-checker/master/owned-on-steam.user.js';

  const log  = (...a) => console.log(LOG, ...a);
  const warn = (...a) => console.warn(LOG, ...a);

  const GMAPI = (typeof GM !== 'undefined') ? GM : null;

  // Violentmonkey/Tampermonkey sandbox the script when any @grant is used, so
  // plain `window` is a proxy. This is the window the page itself uses.
  const pageWindow = (typeof unsafeWindow !== 'undefined') ? unsafeWindow : globalThis;

  async function storageGet(key) {
    try {
      if (typeof GM_getValue === 'function') return await GM_getValue(key, null);
      if (GMAPI && GMAPI.getValue) return await GMAPI.getValue(key, null);
    } catch (e) { warn('storage read failed, falling back to localStorage', e); }
    try { return localStorage.getItem(key); } catch { return null; }
  }

  async function storageSet(key, value) {
    try {
      if (typeof GM_setValue === 'function') return await GM_setValue(key, value);
      if (GMAPI && GMAPI.setValue) return await GMAPI.setValue(key, value);
    } catch (e) { warn('storage write failed, falling back to localStorage', e); }
    try { localStorage.setItem(key, value); } catch { /* out of quota */ }
  }

  async function storageDel(key) {
    try {
      if (typeof GM_deleteValue === 'function') return await GM_deleteValue(key);
      if (GMAPI && GMAPI.deleteValue) return await GMAPI.deleteValue(key);
    } catch (e) { warn('storage delete failed', e); }
    try { localStorage.removeItem(key); } catch { /* ignore */ }
  }

  function getXhr() {
    if (typeof GM_xmlhttpRequest === 'function') return GM_xmlhttpRequest;
    if (GMAPI && GMAPI.xmlHttpRequest) return GMAPI.xmlHttpRequest.bind(GMAPI);
    return null;
  }

  function hostOf(url) {
    try { return new URL(url).host; } catch { return url; }
  }

  /**
   * Managers report cross-origin failures through `onerror` with almost no
   * context, so squeeze out whatever the response object carries. A blocked
   * @connect permission looks like status 0 with an empty readyState; a real
   * network failure usually carries an `error` string.
   */
  function describeFailure(kind, r, host) {
    const bits = [];
    if (r) {
      if (r.error)               bits.push('error=' + r.error);
      if (r.status)              bits.push('status=' + r.status + (r.statusText ? ' ' + r.statusText : ''));
      else if (r.status === 0)   bits.push('status=0 (request never left the browser)');
      if (r.readyState != null)  bits.push('readyState=' + r.readyState);
      if (r.finalUrl)            bits.push('finalUrl=' + r.finalUrl);
    }
    return `${kind} ${host}` + (bits.length ? ` - ${bits.join(', ')}` : '') +
           '. Run steamowned.debugFetch() in the console for the full response.';
  }

  /**
   * Like request(), but never rejects: it always resolves to a plain report.
   * Used by the connection test, where a failure IS the result we want to see.
   */
  function probeRequest(url) {
    const host = hostOf(url);
    const xhr = getXhr();
    if (!xhr) {
      return Promise.resolve({ host, url, kind: 'no-api', ok: false, status: null,
        detail: 'GM_xmlhttpRequest is unavailable' });
    }
    return new Promise(resolve => {
      const report = kind => r => resolve({
        host, url, kind,
        ok: kind === 'onload' && r && r.status > 0,
        status: r ? r.status : null,
        statusText: r ? r.statusText : null,
        readyState: r ? r.readyState : null,
        finalUrl: r ? r.finalUrl : null,
        error: r ? r.error : null,
        body: (r && r.responseText) ? r.responseText.slice(0, 400) : null,
        raw: r,
      });
      xhr({
        method: 'GET', url, timeout: REQ_TIMEOUT, anonymous: false,
        onload: report('onload'), onerror: report('onerror'),
        ontimeout: report('ontimeout'), onabort: report('onabort'),
      });
    });
  }

  function request(url) {
    const xhr = getXhr();
    if (!xhr) {
      return Promise.reject(new Error(
        'GM_xmlhttpRequest is unavailable. Re-install the script so the manager grants it.'));
    }
    const host = hostOf(url);
    return new Promise((resolve, reject) => {
      xhr({
        method: 'GET',
        url,
        timeout: REQ_TIMEOUT,
        // Explicit: the whole design depends on the request carrying the user's
        // Steam session. Managers differ on the default.
        anonymous: false,
        headers: { Accept: 'text/xml,application/xml,application/json,text/html;q=0.9,*/*;q=0.8' },
        onload: r => resolve({ status: r.status, text: r.responseText || '', finalUrl: r.finalUrl || '' }),
        onerror: r => {
          warn('raw failure object for', host, r);
          reject(new Error(describeFailure('Could not reach', r, host)));
        },
        ontimeout: r => reject(new Error(describeFailure('Timed out reaching', r, host))),
        onabort:   r => reject(new Error(describeFailure('Request aborted for', r, host))),
      });
    });
  }

  /** Hands the browser a text file to download. */
  function saveFile(name, text) {
    // \ufeff tells Excel the text is UTF-8; without it, accents turn into garbage.
    const url = URL.createObjectURL(new Blob(['\ufeff', text], { type: 'text/csv' }));
    Object.assign(document.createElement('a'), { href: url, download: name }).click();
    setTimeout(() => URL.revokeObjectURL(url), 60000); // some browsers read it after the click
  }

  function addStyle(css) {
    if (typeof GM_addStyle === 'function') { try { return GM_addStyle(css); } catch { /* fall through */ } }
    const el = document.createElement('style');
    el.textContent = css;
    (document.head || document.documentElement).appendChild(el);
    return el;
  }

  // Fanatical draws its pages in the browser and names its elements after its own
  // parts, so the class names below say what they are.

  const fanatical = {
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

  // GOG has two generations of pages. The home page, catalogue and sales are the
  // newer one and carry selenium-id attributes; a game's own page is the older one
  // and only has class names.

  // "<name> - cover art image", in each of GOG's languages.
  const COVER_ART = / - cover art image$| Cover-Art-Bild$|^Image de couverture de | - obraz okładki$| изображение обложки$| 封面艺术图像$/;

  // The name can come after a "DLC" or "MOD" label.
  const TITLES = ['[selenium-id="productTitleLabel"] + *', '[selenium-id="productTitle"]', '.product-tile__title'];

  const gog = {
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

  const greenmangaming = {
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

  // Humble rewrites its markup regularly, so every hook is a list of candidates
  // tried in order. Run `steamowned.diagnose()` in the console to see what is matching
  // on the current page.
  //
  // The [data-testid] hooks are the December 2026 redesign. Prefer them: the
  // class names there are generic utilities that say nothing about the content.

  const humble = {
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

  // One entry per store. A new one also needs its @match line in header.txt.
  const STORES = [humble, gog, fanatical, greenmangaming];

  /** The store you are browsing. */
  const store = STORES.find(s => s.host === location.hostname);

  /** The name on a card, or '' if it has none. */
  function cardTitle(card, adapter) {
    for (const sel of adapter.titles) {
      const el = card.querySelector(sel);
      if (el) return (adapter.readTitle ? adapter.readTitle(el, card) : el.textContent).trim();
    }
    return '';
  }

  /** Where a card links to. On some pages the card is the link itself. */
  function cardHref(card) {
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
  function isProductCard(card) {
    const href = cardHref(card);
    if (!href) return true;

    // Judge the PATH only. Carousels append tracking parameters to ordinary
    // product links, so rejecting anything containing "?" skipped every card
    // in them -- while still letting through what it was meant to catch,
    // since /store/search is a bad path regardless of its query.
    return store.productPath.test(href.split('#')[0].split('?')[0]);
  }

  // The matcher only does what it can justify: appid, exact title, and edition
  // suffixes. Anything else a human decides here, so every non-obvious match in
  // this script is one a reviewer can check.
  //
  //   key    the store's title, run through normalize()
  //   value  a Steam appid (number, most precise), or a normalized Steam title
  //
  // To add one: open the store's page, run steamowned.unmatched() in the console and
  // copy the `normalized` column as the key. Find the appid in the Steam store
  // URL (store.steampowered.com/app/<APPID>/). Add a comment saying why.
  // Please add a case to test/matcher.test.js too.

  const ALIASES = {
    // Multi-copy bundles: owning the game covers the pack.
    'among us 4 pack': 945360,                 // store.steampowered.com/app/945360
    'ultimate chicken horse 4 pack': 386940,   // .../app/386940

    // Steam keeps the year in the name and adds "40th Anniversary Edition",
    // which no amount of suffix-stripping reconciles with Humble's wording.
    'microsoft flight simulator 2020 premium deluxe edition': 1250410,

    // Steam still lists the 2015 season as five episodes; Humble sells it whole.
    'life is strange complete season': 319630, // "Life is Strange - Episode 1"

    // Humble drops the subtitle Steam keeps.
    'the witcher 3': 292030,                   // "The Witcher 3: Wild Hunt - Complete Edition"

    // The reverse: GetOwnedGames reports this app as "Dying Light 2: Reloaded
    // Edition", dropping the "Stay Human" that both stores keep. The library
    // name can lag the store name, and no normalisation bridges a missing word.
    'dying light 2 stay human': 534380,
    'dying light 2 stay human reloaded edition': 534380,

    // GOG drops the subtitle Steam keeps.
    'fallout': 38400,                          // "Fallout: A Post Nuclear Role Playing Game"
    'fallout 2': 38410,                        // "Fallout 2: A Post Nuclear Role Playing Game"
    'fallout tactics': 38420,                  // "Fallout Tactics: Brotherhood of Steel"
    'the witcher enhanced edition': 20900,     // "The Witcher: Enhanced Edition Director's Cut"

    // The same games under another name on GOG.
    'assassins creed directors cut': 15100,    // "Assassin's Creed: Director's Cut Edition"
    'bioshock remastered': 409710,             // "BioShock: Legacy Edition"
    'bioshock 2 remastered': 409720,           // "BioShock 2: Legacy Edition"
    'doom 2016': 379720,                       // "DOOM"
    'gothic': 65540,                           // "Gothic 1 Classic"
    'xiii remake': 1154790,                    // "XIII"
    'zeus poseidon acropolis': 566050,         // "Zeus + Poseidon"

    // The same games under another name on Fanatical.
    'mafia i definitive edition': 1030840,     // "Mafia: Definitive Edition"
    'resident evil hd remaster': 304240,       // "Resident Evil"
    'resident evil 2 biohazard re 2': 883710,  // "Resident Evil 2"

    // The same games under another name on Green Man Gaming.
    'aliens vs predator classic 2000': 3730,   // "Aliens versus Predator Classic 2000"
    'final fantasy v 2d pixel remaster': 1173810,  // "FINAL FANTASY V"
    'final fantasy vi 2d pixel remaster': 1173820, // "FINAL FANTASY VI"
    'final fantasy xv': 637650,                // "FINAL FANTASY XV WINDOWS EDITION"
    'just cause 4 reloaded edition': 517630,   // "Just Cause 4 Reloaded"
    'life is strange complete season episodes 1 5': 319630, // see above
    'resident evil 0 hd remaster': 339340,     // "Resident Evil 0"
    'resident evil 7': 418370,                 // "Resident Evil 7 Biohazard"
    // "ROW" is "rest of world": it only says where the edition is sold.
    'dragon quest xi s echoes of an elusive age definitive edition row edition': 1295510,

    // Steam added the year when the remaster came out: "... Edition (2009)".
    'the elder scrolls iv oblivion game of the year edition': 22330,
    'the elder scrolls iv oblivion game of the year edition deluxe': 900883,
    'system shock 2': 238210,                  // "System Shock 2 (1999)"
  };

  // Multi-character romans only. Single letters (I, V, X) are left alone so
  // "Mega Man X" never collides with "Mega Man 10".
  const ROMAN = {
    ii: 2, iii: 3, iv: 4, vi: 6, vii: 7, viii: 8, ix: 9, xi: 11, xii: 12,
    xiii: 13, xiv: 14, xv: 15, xvi: 16, xvii: 17, xviii: 18, xix: 19, xx: 20,
  };

  // Words that qualify an edition rather than name a game.
  const EDITION_ADJ =
    '(?:goty|game of the year|digital|deluxe|definitive|enhanced|complete|ultimate|' +
    'standard|premium|collectors?|anniversary|extended|special|gold|platinum|' +
    'legendary|day one|super|royal|ultra|essentials|extras|founders|supporter|' +
    'limited|reloaded|directors cut|remastered|remaster|redux)';

  /**
   * A trailing edition suffix, e.g. "... Super Deluxe Edition".
   *
   * Qualifiers stack, so the adjective is allowed to repeat -- matching only one
   * leaves "borderlands 4 super", which matches nothing.
   *
   * A bare adjective is only stripped when it is unambiguous ("GOTY",
   * "Remastered", "Digital Deluxe"). Requiring the word "Edition" otherwise is
   * what stops "Persona 5 Royal" collapsing to "Persona 5" and "Portal
   * Reloaded" to "Portal" -- those are game names, not editions.
   */
  const EDITION_TAIL = new RegExp(
    '\\s+(?:the\\s+)?(?:' +
      '(?:' + EDITION_ADJ + '\\s+)*' + EDITION_ADJ + '\\s+(?:edition|cut|version|pack|bundle)' +
      '|goty|game of the year|remastered|remaster|redux|digital deluxe' +
    ')$'
  );

  // Called like an edition, but the name without the suffix is a newer game.
  const NOT_AN_EDITION = new Set([
    'system shock enhanced edition',   // from 1994; "System Shock" is the remake
    'layers of fear digital deluxe',   // from 2016; "Layers of Fear" is from 2023
    'worms reloaded game of the year edition', // not "Worms" in a "Reloaded" edition
  ]);

  // Products that are never the base game.
  const NON_GAME = /\b(soundtrack|ost|artbook|art book|season pass|expansion pass|wallpapers?|comic|digital book|strategy guide|manual)\b/;

  /** Lowercase + de-accent + tidy symbols, but keeps ':' and '-' for subtitle splitting. */
  function preClean(str) {
    return String(str)
      // Must run before NFKD: it decomposes ™ into the letters "TM" and ℠ into "SM",
      // which would otherwise weld themselves onto the previous word.
      .replace(/[™®©℠]/g, ' ')  // (tm) (r) (c) (sm)
      .replace(/[\u2018\u2019\u02bc\u00b4]/g, "'") // curly apostrophes
      .replace(/[\u201c\u201d]/g, '"')            // curly quotes
      .replace(/[\u2010-\u2015]/g, '-')            // hyphen / en dash / em dash
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')            // combining marks (accents)
      .toLowerCase();
  }

  /** Strips everything that is not a letter or digit. */
  function tighten(str) {
    return str
      .replace(/&/g, ' and ')
      .replace(/'/g, '')          // "meier's" -> "meiers", so a dropped apostrophe still matches
      .replace(/[^a-z0-9]+/g, ' ')
      .trim()
      .replace(/\s+/g, ' ');
  }

  function normalize(str) {
    return tighten(preClean(str));
  }

  function stripEditions(norm) {
    let out = norm;
    for (let i = 0; i < 3; i++) {
      const next = out.replace(EDITION_TAIL, '');
      if (next === out) break;
      out = next.trim();
    }
    return out;
  }

  function romanize(norm) {
    return norm.replace(/\b([ivx]{2,})\b/g, (m) => (ROMAN[m] != null ? String(ROMAN[m]) : m));
  }

  /**
   * Library entries that are not ownership of the game.
   *
   * GetOwnedGames is called with include_played_free_games=1, so demos, open
   * betas and playtests arrive as apps in their own right. Having played the
   * "Street Fighter 6 Open Beta" is not owning Street Fighter 6.
   *
   * Deliberately specific: a bare /beta|alpha|trial/ would throw away real games
   * such as Alpha Protocol.
   */
  const NON_OWNERSHIP =
    /\b(?:demo|playtest|play test|open beta|closed beta|beta test|public test|test server|dedicated server|benchmark)\b/i;

  /**
   * Every spelling of one normalised string that means the same title.
   *
   * Covers roman numerals, and spacing: stores disagree about where the spaces
   * go, so Steam's "HunterX" is Humble's "Hunter X". Two titles that differ only
   * in whitespace are the same product -- whitespace is no more meaningful here
   * than the punctuation normalize() already removes.
   */
  function spellings(norm) {
    const out = new Set();
    for (const form of [norm, romanize(norm)]) {
      if (!form) continue;
      out.add(form);
      const squashed = form.replace(/ /g, '');
      if (squashed && squashed !== form) out.add(squashed);
    }
    return Array.from(out);
  }

  /** Spellings of the title as written. */
  function exactKeys(title) {
    return spellings(normalize(title));
  }

  /**
   * Spellings of what remains once an edition suffix is removed. Kept apart from
   * exactKeys so a "Deluxe Edition" match can never be reported as certain --
   * owning Borderlands 2 is not owning Borderlands 2 GOTY.
   */
  function editionKeys(title) {
    const base = normalize(title);
    const stripped = stripEditions(base);
    if (!stripped || stripped === base || NOT_AN_EDITION.has(base)) return [];
    return spellings(stripped);
  }

  function buildIndex(record) {
    const appIds = new Set((record.ownedAppIds || []).map(Number));
    const full = new Map();    // exact title -> steam name
    const edition = new Map(); // title minus its edition suffix -> steam name
    let skipped = 0;

    for (const [appid, name] of record.games) {
      appIds.add(Number(appid));

      // A demo or open beta is a separate free app, not the game.
      if (NON_OWNERSHIP.test(name)) { skipped++; continue; }

      for (const k of exactKeys(name)) if (!full.has(k)) full.set(k, name);
      for (const k of editionKeys(name)) if (!edition.has(k)) edition.set(k, name);
    }

    if (skipped) log(`ignored ${skipped} demo/beta/playtest entries`);
    return { appIds, full, edition, size: record.games.length };
  }

  /**
   * Tiers, most trustworthy first:
   *   1. appid    -> certain
   *   2. exact    -> the same title on both sides
   *   3. alias    -> curated
   *   4. edition  -> same game, different edition
   *
   * Deliberately no fuzzy/subtitle matching. Anything normalisation cannot
   * bridge belongs in ALIASES, where a human has checked it.
   */
  /** First key that is present in `map`, or null. */
  function lookup(map, keys) {
    for (const key of keys) {
      if (map.has(key)) return map.get(key);
    }
    return null;
  }

  function matchProduct(index, title, appid) {
    if (appid && index.appIds.has(Number(appid))) {
      return { tier: 'appid', how: 'Steam appid ' + appid, name: null, certain: true };
    }
    if (!title) return null;
    if (NON_GAME.test(normalize(title))) return null;

    // The store means another game by this name than Steam does. Then only the
    // app in the store's list counts, not what merely has the same name.
    const namesake = store.namesakes?.[normalize(title)];
    if (namesake !== undefined) {
      return index.appIds.has(namesake)
        ? { tier: 'alias', how: 'alias -> appid ' + namesake, name: null, certain: true }
        : null;
    }

    const asWritten = exactKeys(title);
    const withoutEdition = editionKeys(title);
    let hit;

    hit = lookup(index.full, asWritten);
    if (hit) return { tier: 'exact', how: 'exact title match', name: hit, certain: true };

    const alias = ALIASES[normalize(title)];
    if (typeof alias === 'number' && index.appIds.has(alias)) {
      return { tier: 'alias', how: 'alias -> appid ' + alias, name: null, certain: true };
    }
    if (typeof alias === 'string' && index.full.has(alias)) {
      return { tier: 'alias', how: 'alias -> ' + alias, name: index.full.get(alias), certain: true };
    }

    // The STEAM name carries the edition suffix and the store's title is the
    // plain one, so you own a superset -- an edition always includes the base
    // game. Steam renames base apps outright (292030 is now "The Witcher 3:
    // Wild Hunt - Complete Edition"), so this is the common case. Certain.
    hit = lookup(index.edition, asWritten);
    if (hit) {
      return { tier: 'edition', how: 'you own an edition that includes this game',
               name: hit, certain: true };
    }

    // The other direction: the STORE listing carries the edition suffix and you
    // own the plain game, so you own less than what is on sale. Owning
    // Borderlands 2 is not owning Borderlands 2 GOTY. Never certain.
    hit = lookup(index.full, withoutEdition);
    if (hit) {
      return { tier: 'edition', how: 'you own the base game, not this edition',
               name: hit, certain: false };
    }

    hit = lookup(index.edition, withoutEdition);
    if (hit) {
      return { tier: 'edition', how: 'you own a different edition of this game',
               name: hit, certain: false };
    }

    return null;
  }

  const LIBRARY_URL = 'https://www.humblebundle.com/home/library/';
  const COLUMNS = ['Game', 'Bundle', 'Platform', 'Status', 'Key', 'Expires', 'Already on Steam', 'Link'];

  /** The same order in which Humble's page decides what to show. */
  function keyStatus(key) {
    if (key.giftStatus === 'gifted')      return 'Gifted';
    if (key.redemptionData?.keyFormatted) return 'Revealed';
    if (key.redeemedAt)                   return 'Redeemed'; // went straight to a linked account: there is no key
    if (key.expired)                      return 'Expired';
    if (key.preOrdered)                   return 'Preorder';
    if (key.outOfStock)                   return 'Out of stock';
    return key.redeemable ? 'Not revealed' : 'Not available';
  }

  /** Humble sends a plain date or an exact moment. A moment becomes the date it falls on here. */
  function localDate(value) {
    if (!value || /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
    return new Date(value).toLocaleDateString('sv'); // Swedish dates look like 2026-12-31
  }

  function onSteam(index, title) {
    if (!index) return '';
    const match = matchProduct(index, title);
    if (!match) return 'No';
    return match.certain ? 'Yes' : 'Base game';
  }

  /** One row per key, and one for the downloads if there are any. */
  function rowsFor(item, index) {
    const { keys = [], downloads = [] } = item.entitlements ?? {};
    const isGroup = item.itemType === 'entitlement-group';
    const opens = isGroup || (keys[0] ?? downloads[0])?.redeemable; // Humble has no page for the rest
    const link = opens ? `${LIBRARY_URL}${isGroup ? 'group' : 'content'}/${item.id}` : '';

    const rows = keys.map(key => {
      const title = (keys.length > 1 && key.title) || item.title;
      const code = key.redemptionData?.keyFormatted;
      // The date is the deadline for revealing a key, so afterwards it means nothing.
      const expires = code || key.redeemedAt ? '' : localDate(key.unavailableAfter);
      return [title, item.subTitle, key.type, keyStatus(key), code, expires, onSteam(index, title), link];
    });
    if (downloads.length) {
      const files = downloads.flatMap(d => d.downloads ?? []);
      const platforms = [...new Set(files.map(f => f.platform))].join(', ');
      rows.push([item.title, item.subTitle, platforms, 'Download', '', '', '', link]);
    }
    // A whole month of Humble Choice, for example: the list does not say what is in it.
    if (!rows.length) rows.push([item.title, item.subTitle, '', 'See link', '', '', '', link]);
    return rows;
  }

  function csvCell(value) {
    let text = String(value ?? '');
    if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`; // a spreadsheet would run it as a formula
    return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  }

  /** @param index your Steam library, or null if it is not connected */
  function libraryCsv(items, index) {
    const rows = [COLUMNS, ...items.flatMap(item => rowsFor(item, index))];
    return rows.map(row => row.map(csvCell).join(',') + '\r\n').join('');
  }

  const DEFAULT_SETTINGS = { ownedDisplay: 'normal' };

  /** What the script knows right now. Read it anywhere, but change it with setState(). */
  const state = {
    record: null, index: null, syncing: false, error: null,
    testing: false, test: null, latestVersion: null,
    download: null, // { page, pages } while it runs, then { saved, total } or { error }
    settings: Object.assign({}, DEFAULT_SETTINGS),
    stats: { seen: 0, owned: 0, hidden: 0 },
  };

  const listeners = [];

  /** Changes the state, then tells whoever shows it. This is what redraws the panel. */
  function setState(changes) {
    Object.assign(state, changes);
    for (const listener of listeners) listener();
  }

  function onStateChange(listener) { listeners.push(listener); }

  // One setting, three states -- not two toggles. "Hide" always beats "dim", so
  // independent checkboxes would have a meaningless combination.
  const DISPLAY_MODES = [
    ['normal', 'Normal', 'Badge owned games and leave them as they are'],
    ['dimmed', 'Dimmed', 'Fade owned games so the rest stand out'],
    ['hidden', 'Hidden', 'Remove owned games from the page'],
  ];

  async function loadSettings() {
    try {
      const raw = await storageGet(SETTINGS_KEY);
      const saved = raw ? JSON.parse(raw) : null;
      const mode = saved && saved.ownedDisplay;
      return {
        ownedDisplay: DISPLAY_MODES.some(m => m[0] === mode) ? mode : DEFAULT_SETTINGS.ownedDisplay,
      };
    } catch {
      return Object.assign({}, DEFAULT_SETTINGS);
    }
  }

  async function saveSettings() {
    await storageSet(SETTINGS_KEY, JSON.stringify(state.settings));
  }

  /**
   * Which treatment a matched card gets.
   *
   * "Hidden" only ever hides a CERTAIN match. An uncertain one means "you own
   * some version of this" -- hiding it would silently remove a game you might
   * not actually own, with no way to notice the match was wrong. Those are
   * dimmed instead: still on the page, still explaining themselves on hover.
   * So are cards that would leave a hole behind (neverHide).
   */
  function displayClassFor(match, neverHide) {
    const mode = state.settings.ownedDisplay;
    if (mode === 'dimmed') return 'steamowned-dim';
    if (mode === 'hidden') return match.certain && !neverHide ? 'steamowned-hide' : 'steamowned-dim';
    return null;
  }

  const STEAM_MARK = 'M11.98 0C5.67 0 .5 4.87 0 11.05l6.44 2.66a3.4 3.4 0 0 1 1.9-.59l2.87-4.15v-.06a4.55 4.55 0 1 1 4.55 4.55h-.11l-4.09 2.92c0 .05.01.1.01.15a3.42 3.42 0 0 1-6.78.66L.06 15.3A12 12 0 1 0 11.98 0zm-4.4 18.2l-1.48-.61a2.57 2.57 0 0 0 4.74-1.4 2.56 2.56 0 0 0-3.53-2.38l1.53.63a1.89 1.89 0 1 1-1.45 3.49l.19.08zm11.3-9.23a3.03 3.03 0 1 0-6.06 0 3.03 3.03 0 0 0 6.06 0zm-5.3 0a2.28 2.28 0 1 1 4.55 0 2.28 2.28 0 0 1-4.56 0z';

  function steamIcon(cls) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    if (cls) svg.setAttribute('class', cls);
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', STEAM_MARK);
    path.setAttribute('fill', 'currentColor');
    svg.appendChild(path);
    return svg;
  }

  function makeBadge(match, variant) {
    const badge = document.createElement('div');
    const classes = ['steamowned-badge'];
    if (variant) classes.push('steamowned-badge--' + variant);
    if (!match.certain) classes.push('steamowned-badge--soft');
    badge.className = classes.join(' ');

    badge.appendChild(steamIcon('steamowned-badge__icon'));

    const label = document.createElement('span');
    // Only claim ownership when the titles actually matched. An edition or
    // subtitle match means you own *a* version of this game, which is not the
    // same as owning the product being sold.
    label.textContent = match.certain ? 'Owned on Steam' : 'Base game owned';
    badge.appendChild(label);

    badge.title = (match.name
      ? `Steam: “${match.name}”`
      : 'Owned on Steam')
      + `\n${match.how}`
      + (match.certain ? '' : '\nThis is not necessarily the same edition.');
    return badge;
  }

  // Void elements cannot have children. appendChild() on an <img> succeeds in
  // the DOM API and silently renders nothing, so a badge parented to one is
  // created, counted, and invisible. Image containers and images share naming
  // conventions ('.entity-image-container' vs '.entity-image'), which makes
  // this very easy to hit.
  const VOID_TAGS = /^(?:img|input|br|hr|source|track|area|base|col|embed|link|meta|param|wbr)$/i;

  function badgeHost(card, adapter) {
    for (const sel of adapter.anchor) {
      const el = card.querySelector(sel);
      if (!el) continue;
      if (VOID_TAGS.test(el.tagName)) continue;
      // Never turn a link into the positioning context. Humble wraps card art
      // in an <a>, and badgeCard() gives its host `position: relative` -- which
      // makes that link the containing block. A right-anchored badge then lands
      // against the link's box instead of the card's and is clipped away.
      // Left-anchoring hid this, because it extended inwards.
      if (/^a$/i.test(el.tagName)) continue;
      return el;
    }
    return card;
  }

  function badgeCard(card, adapter, match) {
    const host = badgeHost(card, adapter);
    const cs = getComputedStyle(host);
    if (cs.position === 'static') host.style.position = 'relative';
    host.appendChild(makeBadge(match, adapter.variant));
    card.classList.add('steamowned-match');

    const treatment = displayClassFor(match, store.neverHideIn && card.closest(store.neverHideIn));
    if (treatment) card.classList.add(treatment);
  }

  function extractAppId(el) {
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

  function scan() {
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
  function clearPageMarks() {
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

  function rescanAll() {
    clearPageMarks();
    scan();
  }

  let scanTimer = null;
  function scheduleScan() {
    clearTimeout(scanTimer);
    scanTimer = setTimeout(scan, SCAN_DEBOUNCE);
  }

  function startObserver() {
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

  function looksLikeLoginPage(res) {
    return /\/login\b/.test(res.finalUrl) || /steamcommunity\.com\/login/i.test(res.text.slice(0, 4000));
  }

  /** Decodes the HTML entities that wrap JSON inside an attribute. */
  function decodeEntities(str) {
    return str
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
      .replace(/&amp;/g, '&'); // last, so a literal &amp;quot; survives intact
  }

  /**
   * Pulls the games array out of the profile games page.
   *
   * Steam keeps changing the layout, so all of them are handled:
   *   current <script id="valve-ssr-data">{...}</script>
   *   older   window.SSR.loaderData = [ ... ];
   *   older   <div id="gameslist_config" data-profile-gameslist="{...}">
   *   oldest  var rgGames = [ ... ];
   */
  function parseProfileGames(html) {
    if (html.includes(SSR_BLOCK)) return parseOwnedGames(html);

    const attr = html.match(/id="gameslist_config"[^>]*?data-profile-gameslist="([^"]*)"/);
    if (attr) {
      try {
        const data = JSON.parse(decodeEntities(attr[1]));
        const rows = Array.isArray(data) ? data : data.rgGames;
        if (Array.isArray(rows)) return rows;
      } catch (e) {
        warn('could not parse data-profile-gameslist:', e.message);
      }
    }

    const inline = html.match(/var\s+rgGames\s*=\s*(\[[\s\S]*?\])\s*;/);
    if (inline) {
      try { return JSON.parse(inline[1]); }
      catch (e) { warn('could not parse rgGames:', e.message); }
    }

    const ssr = parseLoaderData(html);
    if (ssr) return ssr;

    return scavengeGames(html);
  }

  const SSR_BLOCK = 'id="valve-ssr-data"';

  /**
   * The whole library, from the page Steam has served since October 2026: a JSON
   * script holding a JSON string of query results. The page lists recent and
   * followed games too, so only the "OwnedGames" query will do. A refresh
   * overwrites the saved library, and a partial list would wreck it.
   */
  function parseOwnedGames(html) {
    const start = html.indexOf('>', html.indexOf(SSR_BLOCK)) + 1;
    try {
      const page = JSON.parse(html.slice(start, html.indexOf('</script>', start)));
      const { queries } = JSON.parse(page.renderContext.queryData);
      const games = queries.find(q => q.queryKey[0] === 'OwnedGames').state.data
        // Borrowed through a Steam Family is not owned. A few rows have no name.
        .filter(game => game.name && !game.family_shared);
      return games.length ? games : null;
    } catch (e) {
      warn('could not read the owned games on the page:', e.message);
      return null;
    }
  }

  /**
   * The signed-in user's steamID64, read from any community page.
   * Steam emits `g_steamID = false` when signed out, which is a definitive
   * signal rather than the heuristics used elsewhere.
   */
  function parseSteamId(html) {
    const m = html.match(/g_steamID\s*=\s*"?(\d{17})"?/);
    return m ? m[1] : null;
  }

  /**
   * The web API token Steam embeds in its React pages.
   *
   * The payload is JSON-encoded inside a JS string, so the quotes around the
   * key arrive escaped: {"strWebAPIToken\":\"eyJ...". Both forms are accepted.
   */
  function parseWebApiToken(html) {
    const m = html.match(/strWebAPIToken\\?"\s*:\s*\\?"([A-Za-z0-9._~+/-]+=*)/);
    return m ? m[1] : null;
  }

  /**
   * Slices out a complete JS array/object literal starting at `start`.
   *
   * A lazy regex would work but has to walk ~15MB one character at a time on
   * the games page. This is a single linear pass that respects string literals
   * and escapes, so braces inside game titles cannot end the slice early.
   */
  function extractLiteral(src, start) {
    let depth = 0, inString = false, escaped = false;
    for (let i = start; i < src.length; i++) {
      const c = src[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (c === '\\') escaped = true;
        else if (c === '"') inString = false;
        continue;
      }
      if (c === '"') inString = true;
      else if (c === '[' || c === '{') depth++;
      else if (c === ']' || c === '}') {
        depth--;
        if (depth === 0) return src.slice(start, i + 1);
      }
    }
    return null;
  }

  /**
   * Collects every array that looks like a list of games.
   *
   * A profile page carries several: "recently played" is a handful of entries
   * and sits earlier in the tree than the full library, so taking the first
   * match yields five games instead of three thousand. Collect them all and let
   * the caller pick.
   */
  function collectGameArrays(node, depth, out) {
    depth = depth || 0;
    out = out || [];
    if (depth > 8 || !node || typeof node !== 'object') return out;

    if (Array.isArray(node)) {
      const first = node[0];
      if (first && typeof first === 'object' && 'appid' in first && 'name' in first) {
        out.push(node);
        return out; // no need to descend into the games themselves
      }
      for (const item of node) collectGameArrays(item, depth + 1, out);
      return out;
    }
    for (const key of Object.keys(node)) collectGameArrays(node[key], depth + 1, out);
    return out;
  }

  /** The longest of several arrays, or null if there are none. */
  function largest(arrays) {
    let best = null;
    for (const candidate of arrays) {
      if (!best || candidate.length > best.length) best = candidate;
    }
    return best;
  }

  /**
   * Steam's React pages ship their state as `window.SSR.loaderData`: a JS array
   * whose entries are themselves JSON *strings*, so everything inside is double
   * encoded. Parse the outer array, then each entry, then hunt for the games.
   */
  function parseLoaderData(html) {
    const marker = html.indexOf('window.SSR.loaderData');
    if (marker === -1) return null;

    const start = html.indexOf('[', marker);
    if (start === -1) return null;

    const literal = extractLiteral(html, start);
    if (!literal) return null;

    let outer;
    try { outer = JSON.parse(literal); }
    catch (e) { warn('could not parse SSR.loaderData:', e.message); return null; }

    // Every entry is scanned, and the largest candidate wins: a profile carries
    // several games arrays and "recently played" sits earlier in the tree.
    const candidates = [];
    for (const entry of Array.isArray(outer) ? outer : []) {
      let inner = entry;
      if (typeof entry === 'string') {
        try { inner = JSON.parse(entry); } catch { continue; }
      }
      candidates.push(...collectGameArrays(inner));
    }

    if (candidates.length > 1) {
      log('games arrays in SSR state:', candidates.map(c => c.length).join(', '), '-> using largest');
    }
    return largest(candidates);
  }

  /**
   * Last resort: scan the whole document for JSON objects that carry both an
   * appid and a name, regardless of the container they live in.
   *
   * Steam keeps moving this payload between inline vars, data- attributes and
   * JSON script tags. This does not care which -- it looks for the data itself.
   * Only reached when the specific strategies above have all failed.
   */
  function scavengeGames(html) {
    const found = [];
    const seen = new Set();
    const object = /\{[^{}]{0,800}?"appid"\s*:\s*"?(\d+)"?[^{}]{0,800}?\}/g;

    let match;
    while ((match = object.exec(html)) !== null) {
      const appid = Number(match[1]);
      if (!appid || seen.has(appid)) continue;

      const name = match[0].match(/"name"\s*:\s*"((?:[^"\\]|\\.)*)"/);
      if (!name) continue;

      let decoded;
      try { decoded = JSON.parse('"' + name[1] + '"'); } catch { continue; }
      if (!decoded) continue;

      seen.add(appid);
      found.push({ appid, name: decoded });
    }
    return found.length ? found : null;
  }

  /** steamid + persona come from the same page, in g_rgProfileData. */
  function parseProfileIdentity(html) {
    const m = html.match(/g_rgProfileData\s*=\s*(\{[\s\S]*?\})\s*;/);
    if (!m) return { steamId: '', persona: '' };
    try {
      const d = JSON.parse(m[1]);
      return { steamId: d.steamid || '', persona: d.personaname || '' };
    } catch { return { steamId: '', persona: '' }; }
  }

  function normaliseRows(rows) {
    const games = [];
    for (const row of rows) {
      const appid = Number(row.appid);
      const name = String(row.name || '').trim();
      if (appid && name) games.push([appid, name]);
    }
    return games;
  }

  // Reads appids + names from the profile games page (needs a Steam session).
  //
  // Valve retired the `xml=1` feed. It redirects to the sign-in page
  // unconditionally, so for a signed-in user the login page bounces straight back
  // and the request becomes an infinite redirect loop. A userscript manager
  // follows redirects until it gives up, then reports `onerror` with status 0 --
  // indistinguishable from a blocked request. Retrying it as a fallback is
  // pointless: it cannot succeed. The HTML page is the only source.


  class NotSignedInError extends Error {
    constructor() { super('Not signed in to Steam in this browser.'); this.name = 'NotSignedInError'; }
  }

  function profileGamesUrl(steamId) {
    return `https://steamcommunity.com/profiles/${steamId}/games?tab=all&l=english`;
  }

  /**
   * Asks Steam for the library directly, using the web API token its own pages
   * carry. This is the good path: a few KB of clean JSON with appids and names,
   * complete regardless of how the games page lazy-loads on scroll.
   */
  async function fetchOwnedViaApi(token, steamId) {
    const url = URL_OWNED_API +
      '?access_token=' + encodeURIComponent(token) +
      '&steamid=' + encodeURIComponent(steamId) +
      '&include_appinfo=1&include_played_free_games=1&format=json';

    const res = await request(url);
    if (res.status === 401 || res.status === 403) return null; // token expired

    let data;
    try { data = JSON.parse(res.text); }
    catch { return null; }

    const games = data && data.response && data.response.games;
    if (!Array.isArray(games) || !games.length) return null;
    return games;
  }

  /**
   * Builds the library.
   *
   * Order matters. The games page is ~16MB on a large account, so it is fetched
   * once and mined for two things: the web API token (preferred -- gives a
   * complete list in a small follow-up request) and, failing that, the library
   * embedded in the page. Steam had dropped the token by December 2026, so the
   * embedded one is what normally gets used.
   */
  async function fetchGamesFeed() {
    const steamIdFromRoot = await resolveSteamId();

    let res = await request(URL_GAMES_HTML);
    if (looksLikeLoginPage(res)) throw new NotSignedInError();

    const identity = parseProfileIdentity(res.text);
    const steamId = identity.steamId || steamIdFromRoot || '';

    // Preferred: the API, via the token the page hands us.
    const token = parseWebApiToken(res.text);
    if (token && steamId) {
      const viaApi = await fetchOwnedViaApi(token, steamId).catch(err => {
        warn('web API call failed, falling back to page parsing:', err.message);
        return null;
      });
      if (viaApi) {
        log(`library via web API: ${viaApi.length} games`);
        return { steamId, persona: identity.persona, games: normaliseRows(viaApi), source: 'api' };
      }
    }

    // Fallback: mine the page we already downloaded.
    let rows = parseProfileGames(res.text);

    if (!rows && steamId) {
      res = await request(profileGamesUrl(steamId));
      if (!looksLikeLoginPage(res)) rows = parseProfileGames(res.text);
    }

    if (!rows) {
      throw new Error(
        'Signed in, but the games list could not be read. Steam may have changed ' +
        'its markup \u2014 run the connection test below to file a report.');
    }

    log(`library via page parsing: ${rows.length} games`);
    return { steamId, persona: identity.persona, games: normaliseRows(rows), source: 'page' };
  }

  /** Reads the signed-in steamID64 off the community home page. */
  async function resolveSteamId() {
    try {
      const res = await request(URL_COMMUNITY);
      return parseSteamId(res.text);
    } catch (e) {
      warn('could not resolve steam id:', e.message);
      return null;
    }
  }

  /**
   * Owned appids straight from the store session. Cheap, name-free, and it
   * catches things the community feed can omit. Best effort: never fatal.
   */
  async function fetchOwnedAppIds() {
    try {
      const res = await request(URL_USERDATA);
      const data = JSON.parse(res.text);
      return Array.isArray(data.rgOwnedApps) ? data.rgOwnedApps : [];
    } catch (e) {
      warn('store userdata unavailable (non-fatal):', e.message);
      return [];
    }
  }

  async function syncLibrary() {
    const feed  = await fetchGamesFeed();
    const owned = await fetchOwnedAppIds();
    const record = {
      v: 1,
      steamId: feed.steamId,
      persona: feed.persona,
      games: feed.games,
      ownedAppIds: owned,
      syncedAt: Date.now(),
    };
    await storageSet(STORE_KEY, JSON.stringify(record));
    log(`synced ${record.games.length} games (+${owned.length} owned appids) for ${record.persona || record.steamId}`);
    return record;
  }

  async function loadRecord() {
    const raw = await storageGet(STORE_KEY);
    if (!raw) return null;
    try {
      const rec = JSON.parse(raw);
      if (!rec || !Array.isArray(rec.games)) return null;
      return rec;
    } catch { return null; }
  }

  // Reads the list on Humble's library page (/home/library, the "Purchased" tab).
  //
  // The page lists 50 items at a time, which takes minutes for a big library. So
  // this copies the request the page sends for its list, and repeats it for more
  // items at a time. It asks for the list and nothing else: it opens no game, and
  // so reveals no key.
  //
  // Do not make the page itself load more. It sends the list it shows back with its
  // next request, and Humble's server refuses a request over 1 MB. The page then
  // replaces itself with an error.

  // From one request to the next. Humble's terms: no faster than a person could click.
  // That is one a second, and the page needs a moment to send the ones we make it send.
  const PAUSE = 1200;

  const MOST = 800;  // items at a time. Halved each time Humble refuses, down to...
  const FEWEST = 50; // ...what its own page asks for

  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

  /** What Humble's page passes to fetch() for its list. It does so when the page number in its address changes. */
  async function copyRequest() {
    const { fetch, history } = pageWindow;
    const start = location.href;
    const other = new URL(start);
    other.searchParams.set('page', other.searchParams.get('page') === '2' ? 1 : 2);

    const request = await new Promise(resolve => {
      pageWindow.fetch = (...args) => {
        const form = args[1]?.body;
        if (form instanceof pageWindow.FormData && [...form.keys()].some(name => name.endsWith('_limit'))) resolve(args);
        return fetch(...args);
      };
      history.replaceState(null, '', other.href);
      setTimeout(resolve, 10000); // there is no list on the page
    });
    pageWindow.fetch = fetch;

    await sleep(PAUSE);
    if (location.href === other.href) history.replaceState(null, '', start); // unless you went elsewhere
    await sleep(PAUSE);
    if (!request) throw new Error('Humble did not show your games. Reload the page, wait for the list, then try again.');
    return request;
  }

  /** Reads React's notation, in which a text that starts with "$" stands for something else. */
  function fromReact(json, list = JSON.parse(json)) {
    return JSON.parse(json, (_key, value) => {
      if (typeof value !== 'string' || value[0] !== '$') return value;
      if (value[1] === '$') return value.slice(1); // "$$5 Game" is the text "$5 Game"
      if (value[1] === 'D') return value.slice(2); // a date
      const [, ...path] = value.split(':');
      if (!path.length) return undefined; // "$undefined"
      const same = path.reduce((at, key) => at[key], list); // "$1:results:0:entitlements": the same as over there
      return fromReact(JSON.stringify(same), list);
    });
  }

  /** Repeats the page's request with some fields changed. */
  async function askAgain([url, options], fields) {
    const body = new pageWindow.FormData();
    // The names look like "_1_page". Keep their order: Humble ignores the fields otherwise.
    for (const [name, value] of options.body) body.append(name, fields[name.split('_').pop()] ?? value);

    const answer = await pageWindow.fetch(url, { ...options, body, signal: AbortSignal.timeout(REQ_TIMEOUT) });
    const text = await answer.text();
    // The list takes up the rest of its line. React may put a long text right in front of it.
    const start = text.indexOf('{"results":[');
    if (start < 0) throw new Error(/"error":"(\w+)"/.exec(text)?.[1] ?? `error ${answer.status}`);
    try {
      return fromReact(text.slice(start).split('\n', 1)[0]);
    } catch {
      throw new Error('unreadable answer'); // the browser's own message quotes the answer, keys and all
    }
  }

  /** Every item in the list, with the search and filters the page has on right now. */
  async function readLibrary(onProgress) {
    const request = await copyRequest();
    const items = new Map();
    let total = 0;

    async function readAll(sort) {
      let size = MOST;
      let page = 1;
      let pages = Math.ceil(total / size) || 1;
      while (page <= pages) {
        onProgress({ page, pages, again: Boolean(sort) });
        const pause = sleep(PAUSE);
        let problem;
        const list = await askAgain(request, { page, limit: size, cursor: (page - 1) * size, sort }).catch(err => {
          problem = err.message;
          warn(`Humble did not send ${size} items at a time:`, problem);
        });
        await pause;

        if (list) {
          for (const item of list.results) items.set(item.id, item);
          total = list.pagination.totalDocs;
          pages = list.pagination.totalPages;
          page++;
        } else if (size === FEWEST) {
          throw new Error(`Humble did not send your games (${problem}). Reload the page, then try again.`);
        } else { // go on from here with half as many at a time
          size /= 2;
          page = page * 2 - 1;
          pages *= 2;
        }
      }
    }

    // Whatever there is by the time something fails is still worth saving.
    const unlessEmpty = err => { if (!items.size) throw err; };
    await readAll().catch(unlessEmpty);
    // Where one page ends and the next begins, Humble can leave items out. In another order they turn up.
    if (items.size < total) await readAll('zToA').catch(unlessEmpty);
    if (!total) throw new Error('The list on this page is empty, so there is nothing to save.');
    return { items: [...items.values()], total };
  }

  async function refresh({ silent = false } = {}) {
    if (state.syncing) return;
    setState({ syncing: true, error: null });

    try {
      const rec = await syncLibrary();
      setState({ record: rec, index: buildIndex(rec) });
      rescanAll();
    } catch (err) {
      if (err instanceof NotSignedInError) {
        setState({ error: {
          title: 'You are not signed in to Steam. ',
          detail: 'Open Steam in another tab, sign in, then try again.',
          signIn: true,
        } });
      } else {
        setState({ error: { title: 'Could not reach Steam. ', detail: err.message, report: true } });
      }
      if (!silent) warn('sync failed:', err);
    } finally {
      setState({ syncing: false });
    }
  }

  async function disconnectLibrary() {
    await storageDel(STORE_KEY);
    setState({ record: null, index: null, error: null });
    clearPageMarks();
  }

  /** Saves the list on Humble's library page as a CSV file. */
  async function downloadLibrary() {
    if (state.download?.pages) return;

    try {
      setState({ download: { page: 1, pages: 1 } });
      const { items, total } = await readLibrary(progress => setState({ download: progress }));
      // The keys go into the file and nowhere else: not into the state, not into the log.
      saveFile(`humble-library-${new Date().toLocaleDateString('sv')}.csv`, libraryCsv(items, state.index));
      setState({ download: { saved: items.length, total } });
    } catch (err) {
      warn('library download failed:', err);
      setState({ download: { error: err.message } });
    }
  }

  /**
   * Turns the probe reports into a plain-English verdict.
   *
   * The probes are chosen to change exactly one variable at a time:
   *
   *   root     https://steamcommunity.com/            host reachable?
   *   deep     .../login/home/                        deep path, no redirect
   *   redirect .../my/                                redirects, no query string
   *   feed     .../my/games?tab=all&xml=1             redirects AND has a query
   *   store    store.steampowered.com userdata        signed in?
   *
   * `status: 0` means the request never completed at the network layer. Any
   * real status means the network is fine and the problem sits above it.
   */
  function interpretProbes(p) {
    const dead = r => r && !r.ok && !r.status;
    const live = r => r && r.ok;

    if (dead(p.root) && dead(p.feed) && dead(p.store)) {
      return { level: 'bad', text:
        'Every host was blocked before leaving the browser \u2014 the userscript ' +
        'manager or the extension\u2019s site-access setting, not Steam.' };
    }
    if (dead(p.root) && live(p.store)) {
      return { level: 'bad', text:
        'steamcommunity.com is unreachable at the network layer while the store ' +
        'works. That points at DNS, an ISP, a VPN, or a firewall blocking the domain.' };
    }
    if (live(p.root) && dead(p.deep)) {
      return { level: 'bad', text:
        'The homepage loads but other paths on steamcommunity.com do not \u2014 ' +
        'something is filtering by URL. Check content blockers.' };
    }

    // Authoritative: g_steamID on a community page. If it is present, cookies
    // are reaching Steam and nothing below should claim otherwise.
    const communitySignedIn = live(p.root) && Boolean(p.root.steamId);

    if (live(p.root) && !communitySignedIn) {
      return { level: 'bad', text:
        'Steam is reachable but the requests are arriving SIGNED OUT \u2014 cookies are ' +
        'not being attached. Everything returning 200 is a login page or an empty ' +
        'payload. Check you are signed in at steamcommunity.com, and that the ' +
        'userscript manager may send cookies (on Firefox, Enhanced Tracking ' +
        'Protection can partition them away).' };
    }
    if (live(p.feed) && /login page/.test(p.feed.note || '')) {
      return { level: 'bad', report: true, text:
        'The games page redirected to sign-in even though the session looks valid.' };
    }
    if (live(p.feed) && p.feed.gamesFound === null) {
      return { level: 'warn', report: true, text:
        'Signed in, and your games page loaded \u2014 but its markup is not one this ' +
        'parser knows. This is a one-line fix, and the report below is filled in ' +
        'for you. Nothing is wrong with your setup.' };
    }
    if (p.api && p.api.ok && p.api.gamesFound > 0) {
      return { level: 'ok', text:
        `Signed in. The web API returned ${p.api.gamesFound} games \u2014 that is the ` +
        'complete library and the number the badges use. (Page parsing finds fewer; ' +
        'the page ships several small lists, which is expected.)' };
    }
    if (p.feed && p.feed.token && p.api && !p.api.ok && !p.feed.complete) {
      return { level: 'bad', text:
        'A token was found but the web API call failed. Check that ' +
        'api.steampowered.com is allowed \u2014 a clean reinstall registers the new ' +
        '@connect entry.' };
    }
    if (p.feed && p.feed.gamesFound && !p.feed.token && !p.feed.complete) {
      return { level: 'warn', report: true, text:
        `No web API token on the page, so the library falls back to page parsing ` +
        `(${p.feed.gamesFound} games). That can be incomplete.` };
    }
    if (live(p.feed) && p.feed.gamesFound > 0) {
      const storeNote = (p.store && p.store.ownedCount === 0)
        ? ' You are not signed in at store.steampowered.com, so the appid supplement ' +
          'is unavailable \u2014 harmless, names still sync.'
        : '';
      return { level: 'ok', text:
        `Signed in and ${p.feed.gamesFound} games parsed.` + storeNote };
    }

    if (live(p.root) && dead(p.feed)) {
      return { level: 'bad', report: true, text:
        'The games page specifically is failing while the rest of steamcommunity.com ' +
        'works. Check content blockers first.' };
    }
    return { level: 'warn', text:
      'Mixed results \u2014 check the rows above. A non-zero status means the network is fine.' };
  }

  /**
   * When the games page does not parse, describe what it *does* contain so the
   * parser can be fixed without asking anyone to go spelunking in devtools.
   */
  function describeMarkup(html) {
    const uniq = arr => Array.from(new Set(arr));
    const grab = (re, group) => uniq(Array.from(html.matchAll(re)).map(m => m[group]));
    // This output is offered as a pre-filled public GitHub issue, so it must not
    // carry a token or say whose page it is. Steam keeps the session, the account
    // and the name side by side: quote up to the first of them, then stop.
    const quote = (str, max) => str.slice(0, 600).replace(/\s+/g, ' ').trim()
      .replace(/\bey[A-Za-z0-9._-]{20,}/g, '[redacted token]')
      .replace(/\b76561\d{5,}/g, '[redacted id]')
      .replace(/(::|steam_?id|session_?id|persona|account|avatar|\/(?:id|profiles)\\*\/(?!:)).*/i, '$1 [redacted]')
      .slice(0, max);

    // "Steam Community :: <profile name> :: Games": show only Steam's own words.
    const title = html.match(/<title>([\s\S]{0,200}?)<\/title>/i);
    const titleParts = title ? title[1].split('::').map(part => part.trim()) : ['(no <title>)'];

    // Where does the weight actually sit? The biggest script blocks usually
    // hold the payload, whatever key names it uses.
    const scripts = Array.from(html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/gi))
      .map(m => ({ attrs: quote(m[1], 70), len: m[2].length, head: quote(m[2], 140) }))
      .sort((a, b) => b.len - a.len)
      .slice(0, 5);

    // Appids hide in CDN image paths even when no JSON key names them.
    const cdnIds = grab(/steam\/apps\/(\d+)/g, 1);
    const linkIds = grab(/\/app\/(\d+)/g, 1);

    const probes = [
      'app_id', 'appid', 'appId', '"id":', '"name":', 'capsule', 'header.jpg',
      'library_600x900', 'window.__', 'self.__', 'INITIAL_STATE', 'application/json',
      'g_rgProfileData', 'rgGames', 'IPlayerService', 'webapi_token', 'access_token', 'OwnedGames',
    ];

    return {
      length: html.length,
      title: titleParts.map((part, i) =>
        !i || /^(games|error|sign in)$/i.test(part) ? part : '[redacted]').join(' :: '),
      opensWith: quote(html, 180),
      scriptCount: (html.match(/<script/gi) || []).length,
      biggestScripts: scripts.map(x => `len=${x.len} <script ${x.attrs}> ${x.head}`),
      cdnAppIds: `${cdnIds.length} unique (e.g. ${cdnIds.slice(0, 6).join(', ') || 'none'})`,
      storeLinkIds: `${linkIds.length} unique (e.g. ${linkIds.slice(0, 6).join(', ') || 'none'})`,
      probesFound: probes.filter(x => html.includes(x)),
      gameIds: grab(/id="([^"]*game[^"]*)"/gi, 1).slice(0, 8),
      bigDataAttrs: grab(/\s(data-[a-z-]+)="[^"]{200,}"/gi, 1).slice(0, 8),
      bigVars: grab(/(?:var|let|const)\s+([A-Za-z_$][\w$]*)\s*=\s*[[{][^;]{200,}/g, 1).slice(0, 8),
    };
  }

  /**
   * A GitHub "new issue" URL with the diagnostics already filled in, so a bug
   * report does not depend on someone hand-copying a table out of a panel.
   */
  function issueUrl(title, body) {
    const params = new URLSearchParams({ title });
    if (body) params.set('body', body.slice(0, 4000)); // keep the URL sane
    return URL_ISSUES + '?' + params.toString();
  }

  /** Everything the connection test learned, as markdown. */
  function reportBody() {
    const lines = [`**Script version:** ${VERSION}`, `**User agent:** ${navigator.userAgent}`, ''];
    const test = state.test;

    if (test) {
      lines.push('**Connection test**', '', '```');
      for (const r of test.probes) {
        const status = r.ok ? `ok (${r.status})` : `${r.kind} (status ${r.status})`;
        lines.push(`${(r.label || r.host).trim()}: ${status}${r.note ? ' - ' + r.note : ''}`);
      }
      lines.push('```', '', `**Verdict:** ${test.verdict.text}`, '');

      const hints = test.byKey.feed && test.byKey.feed.hints;
      if (hints) {
        lines.push('**Page structure**', '', '```');
        for (const [key, value] of Object.entries(hints)) {
          lines.push(`${key}: ${Array.isArray(value) ? value.join(', ') : value}`);
        }
        lines.push('```', '');
      }
    }

    lines.push('**What I expected / what happened**', '', '<!-- anything else worth knowing -->');
    return lines.join('\n');
  }

  const PROBES = [
    { key: 'root',     label: 'steamcommunity.com',     url: URL_COMMUNITY },
    { key: 'deep',     label: '  \u21b3 deep path',         url: URL_DEEP_PATH },
    { key: 'redirect', label: '  \u21b3 redirect (/my/)',   url: URL_MY_REDIR },
    { key: 'feed',     label: '  \u21b3 games page',        url: URL_GAMES_HTML },
    { key: 'xml',      label: '  \u21b3 xml feed (retired)', url: URL_GAMES_XML, informational: true },
    { key: 'store',    label: 'store.steampowered.com', url: URL_USERDATA },
  ];

  /**
   * Reads what a probe's body actually says. A 200 proves nothing on its own:
   * signed out, Steam answers 200 with a login page or an empty payload.
   */
  function annotateProbe(report, steamIdFromRoot) {
    const body = (report.raw && report.raw.responseText) || '';
    if (!report.ok) return report;

    if (report.key === 'root') {
      report.steamId = parseSteamId(body);
      report.note = report.steamId ? 'signed in' : 'SIGNED OUT (no cookies)';
    }

    if (report.key === 'feed') {
      if (looksLikeLoginPage({ finalUrl: report.finalUrl || '', text: body })) {
        report.note = 'login page, not your library';
      } else {
        const rows = parseProfileGames(body);
        report.gamesFound = rows ? rows.length : null;
        report.token = parseWebApiToken(body);
        report.complete = Boolean(rows) && body.includes(SSR_BLOCK);
        report.note = (rows ? `${rows.length} parsed from page` : 'markup not recognised')
          + (report.token ? ', token found' : report.complete ? '' : ', NO token');
        if (!rows) report.hints = describeMarkup(body);
        report.steamId = steamIdFromRoot || parseProfileIdentity(body).steamId;
      }
    }

    if (report.key === 'store') {
      try {
        const data = JSON.parse(body);
        report.ownedCount = Array.isArray(data.rgOwnedApps) ? data.rgOwnedApps.length : 0;
      } catch {
        report.ownedCount = null;
      }
    }

    return report;
  }

  /** The web API row: the path Connect actually uses, reported separately. */
  async function probeWebApi(feed) {
    if (!feed || !feed.token || !feed.steamId) return null;
    const games = await fetchOwnedViaApi(feed.token, feed.steamId).catch(() => null);
    return {
      key: 'api', label: '  \u21b3 web API (used)',
      ok: Boolean(games), status: games ? 200 : 0, informational: false,
      note: games ? `${games.length} games` : 'call failed',
      gamesFound: games ? games.length : null,
    };
  }

  async function runConnectionTest() {
    if (state.testing) return;
    setState({ testing: true, test: null });

    const probes = [];
    const byKey = {};

    for (const spec of PROBES) {
      const report = Object.assign(await probeRequest(spec.url), {
        key: spec.key,
        label: spec.label,
        informational: spec.informational || false,
      });
      annotateProbe(report, byKey.root && byKey.root.steamId);
      delete report.raw; // whole page, token included, and console.log'd below
      probes.push(report);
      byKey[spec.key] = report;
    }

    const apiRow = await probeWebApi(byKey.feed);
    if (apiRow) {
      const at = probes.findIndex(r => r.key === 'xml');
      probes.splice(at === -1 ? probes.length : at, 0, apiRow);
      byKey.api = apiRow;
    }

    setState({ testing: false, test: { probes, byKey, verdict: interpretProbes(byKey) } });

    console.log(LOG, 'connection test:', state.test.verdict.text);
    for (const r of probes) console.log(LOG, r.url || r.label, '->', r);
    return state.test;
  }

  const api = {
    version: VERSION,
    get record() { return state.record; },
    sync: () => refresh(),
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
      for (const adapter of store.adapters) {
        for (const sel of adapter.cards) {
          const nodes = document.querySelectorAll(sel);
          if (!nodes.length) { rows.push({ adapter: adapter.name, selector: sel, cards: 0, titled: 0, sample: '' }); continue; }
          let titled = 0, products = 0, sample = '';
          nodes.forEach(n => {
            const title = cardTitle(n, adapter);
            if (!title) return;
            titled++;
            if (isProductCard(n)) products++;
            if (!sample) sample = title;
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

      for (const adapter of store.adapters) {
        for (const sel of adapter.cards) {
          document.querySelectorAll(sel).forEach(card => {
            const title = cardTitle(card, adapter);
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

  // Userscript managers already poll @updateURL, but only about once a day and
  // some users turn it off. This surfaces a new version in the panel so people
  // are not silently stuck on an old build. It never nags: one line, one link,
  // and the result is cached for a day.


  /** -1 if a < b, 0 if equal, 1 if a > b. Numeric segments only. */
  function compareVersions(a, b) {
    const left = String(a).split('.').map(Number);
    const right = String(b).split('.').map(Number);
    for (let i = 0; i < Math.max(left.length, right.length); i++) {
      const x = left[i] || 0;
      const y = right[i] || 0;
      if (x !== y) return x < y ? -1 : 1;
    }
    return 0;
  }

  function updateAvailable() {
    return state.latestVersion && compareVersions(VERSION, state.latestVersion) < 0;
  }

  async function checkForUpdate() {
    try {
      const cached = JSON.parse((await storageGet(UPDATE_KEY)) || 'null');
      if (cached && Date.now() - cached.checkedAt < UPDATE_EVERY) {
        setState({ latestVersion: cached.version });
        return;
      }

      const res = await request(URL_SCRIPT);
      const found = res.text.match(/^\/\/\s*@version\s+(\S+)/m);
      if (!found) return;

      setState({ latestVersion: found[1] });
      await storageSet(UPDATE_KEY, JSON.stringify({ version: found[1], checkedAt: Date.now() }));
      if (updateAvailable()) log(`update available: ${VERSION} -> ${state.latestVersion}`);
    } catch (e) {
      // Offline, rate-limited, blocked -- never let this affect anything.
      warn('update check skipped:', e.message);
    }
  }

  const els = {};

  function h(tag, props = {}, ...children) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (v != null) el.setAttribute(k, v);
    }
    for (const c of children) if (c) el.appendChild(c);
    return el;
  }

  function formatCount(n) { return Number(n).toLocaleString(); }

  function formatAgo(ts) {
    if (!ts) return 'never';
    const secs = Math.max(0, Math.floor((Date.now() - ts) / 1000));
    if (secs < 60)    return 'just now';
    const mins = Math.floor(secs / 60);
    if (mins < 60)    return mins + (mins === 1 ? ' minute ago' : ' minutes ago');
    const hours = Math.floor(mins / 60);
    if (hours < 24)   return hours + (hours === 1 ? ' hour ago' : ' hours ago');
    const days = Math.floor(hours / 24);
    return days + (days === 1 ? ' day ago' : ' days ago');
  }

  function mountUI() {
    els.launcher = h('button', {
      class: 'steamowned-launcher',
      type: 'button',
      title: 'Steam ownership',
      onclick: togglePanel,
    });
    els.launcher.appendChild(steamIcon('steamowned-launcher__icon'));
    els.launcherLabel = h('span', { class: 'steamowned-launcher__label' });
    els.launcher.appendChild(els.launcherLabel);

    els.panel = h('div', { class: 'steamowned-panel', hidden: '' });
    els.root = h('div', { class: 'steamowned-root' }, els.panel, els.launcher);
    document.body.appendChild(els.root);

    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && !els.panel.hidden) closePanel();
    });

    // Prevent panel from closing when clicking a button inside
    let clickedInside = false;
    document.addEventListener('click', e => {
      clickedInside = els.root.contains(e.target);
    }, true);
    document.addEventListener('click', () => {
      if (!els.panel.hidden && !clickedInside) closePanel();
    });

    onStateChange(renderPanel);
    renderPanel();
  }

  function togglePanel() { els.panel.hidden ? openPanel() : closePanel(); }
  function openPanel()  { els.panel.hidden = false; renderPanel(); }
  function closePanel() { els.panel.hidden = true; }

  /** Humble's library page. Browsing there does not reload the page, so ask each time. */
  function onLibraryPage() { return location.pathname === store.libraryPath; }

  function renderPanel() {
    const rec = state.record;

    els.launcher.classList.toggle('steamowned-launcher--connected', !!rec);
    els.launcherLabel.textContent =
      state.syncing            ? 'Syncing…' :
      onLibraryPage()          ? downloadLabel('Download library') :
      !rec                     ? 'Connect Steam' :
      state.stats.owned > 0    ? `${formatCount(state.stats.owned)} owned here` :
                                 'Steam library';

    els.panel.textContent = '';
    if (updateAvailable()) els.panel.appendChild(updateNotice());
    if (onLibraryPage()) els.panel.appendChild(downloadView());
    els.panel.appendChild(rec ? connectedView(rec) : connectView());
  }

  /**
   * Clicking a .user.js link makes the userscript manager offer to install it,
   * so this link is the update button -- no separate mechanism needed.
   */
  function updateNotice() {
    return h('a', {
      class: 'steamowned-update',
      href: URL_SCRIPT,
      target: '_blank',
      rel: 'noopener noreferrer',
      title: `You have ${VERSION}`,
    },
      h('span', { class: 'steamowned-update__dot' }),
      h('span', { text: `Version ${state.latestVersion} available \u2014 update` }));
  }

  function downloadLabel(idle) {
    const { page, pages, again } = state.download ?? {};
    if (!pages) return idle;
    if (pages === 1) return 'Reading your library…'; // how many parts is not known at first
    return `${again ? 'Checking' : 'Reading'} part ${page} of ${pages}…`;
  }

  function downloadView() {
    const { pages, saved, total, error } = state.download ?? {};
    const body = h('div', { class: 'steamowned-panel__body' });

    body.appendChild(h('h2', { class: 'steamowned-title', text: 'Download your Humble library' }));
    body.appendChild(h('p', { class: 'steamowned-copy', text:
      'Saves the list on this page as a spreadsheet (CSV): status, key, expiry date and ' +
      'whether you own it on Steam. Your search and filters apply. It never reveals a key.' }));

    if (error) {
      body.appendChild(h('div', { class: 'steamowned-alert' }, h('span', { text: error })));
    }
    if (saved != null) {
      body.appendChild(h('p', { class: 'steamowned-copy', text:
        `Saved ${formatCount(saved)} ${saved === 1 ? 'item' : 'items'}. The file has your keys in it, so keep it private.`
        + (saved < total ? ` Humble counts ${formatCount(total)}, so some may be missing: try again later.` : '') }));
    }

    const button = h('button', {
      class: 'steamowned-btn steamowned-btn--primary', type: 'button',
      text: downloadLabel('Download CSV'),
      onclick: downloadFromPanel,
    });
    if (pages) button.disabled = true;
    body.appendChild(h('div', { class: 'steamowned-actions' }, button));
    return body;
  }

  function displayControl() {
    const wrap = h('div', { class: 'steamowned-modes' });
    wrap.appendChild(h('span', { class: 'steamowned-modes__label', text: 'Owned games' }));

    const group = h('div', { class: 'steamowned-modes__group' });
    for (const [value, label, hint] of DISPLAY_MODES) {
      const active = state.settings.ownedDisplay === value;
      group.appendChild(h('button', {
        class: 'steamowned-mode' + (active ? ' is-active' : ''),
        type: 'button',
        title: hint,
        text: label,
        onclick: () => setDisplayMode(value),
      }));
    }
    wrap.appendChild(group);

    if (state.settings.ownedDisplay === 'hidden') {
      wrap.appendChild(h('p', { class: 'steamowned-modes__note', text:
        state.stats.hidden
          ? `${formatCount(state.stats.hidden)} hidden on this page.`
          : 'Nothing hidden on this page yet.' }));
      wrap.appendChild(h('p', { class: 'steamowned-modes__note', text:
        'Uncertain matches are dimmed rather than hidden, so a game you may not ' +
        'own never disappears silently.' }));
    }
    return wrap;
  }

  async function setDisplayMode(mode) {
    if (state.settings.ownedDisplay === mode) return;
    setState({ settings: { ...state.settings, ownedDisplay: mode } });
    await saveSettings();
    rescanAll();      // reapplies badges and treatments from scratch
  }

  /** You may have closed the panel while waiting, so a failure opens it again. */
  async function refreshFromPanel() {
    await refresh();
    if (state.error) openPanel();
  }

  async function downloadFromPanel() {
    await downloadLibrary();
    if (state.download.error && onLibraryPage()) openPanel(); // elsewhere it would open without a word about it
  }

  function connectView() {
    const body = h('div', { class: 'steamowned-panel__body' });

    body.appendChild(h('h2', { class: 'steamowned-title', text: 'Connect your Steam library' }));
    body.appendChild(h('p', { class: 'steamowned-copy', text:
      'Sign in to Steam in this browser, then connect. Your library is read from ' +
      'your own Steam session - no API key, no profile URL, and private libraries work too.' }));

    if (state.error) {
      body.appendChild(errorAlert());
    }

    const connect = h('button', {
      class: 'steamowned-btn steamowned-btn--primary', type: 'button',
      text: state.syncing ? 'Connecting…' : 'Connect Steam',
      onclick: refreshFromPanel,
    });
    if (state.syncing) connect.disabled = true;

    body.appendChild(h('div', { class: 'steamowned-actions' }, connect));
    body.appendChild(signInLink('Not signed in? Open Steam →'));
    body.appendChild(h('p', { class: 'steamowned-fineprint', text:
      'Your library never leaves this browser.' }));
    body.appendChild(diagnosticsSection());
    return body;
  }

  function connectedView(rec) {
    const body = h('div', { class: 'steamowned-panel__body' });

    body.appendChild(h('div', { class: 'steamowned-status' },
      h('span', { class: 'steamowned-check', text: '✓' }),
      h('span', { text: 'Steam connected' })));

    if (rec.persona) {
      body.appendChild(h('p', { class: 'steamowned-persona', text: rec.persona }));
    }
    body.appendChild(h('p', { class: 'steamowned-count', text: `${formatCount(rec.games.length)} games found` }));
    body.appendChild(h('p', { class: 'steamowned-sub', text: `Last synced: ${formatAgo(rec.syncedAt)}` }));
    body.appendChild(h('p', { class: 'steamowned-sub', text:
      `${formatCount(state.stats.owned)} of ${formatCount(state.stats.seen)} items on this page`
      + (state.stats.hidden ? ` \u00b7 ${formatCount(state.stats.hidden)} hidden` : '') }));

    if (state.error) {
      body.appendChild(errorAlert());
    }

    body.appendChild(displayControl());

    const refreshBtn = h('button', {
      class: 'steamowned-btn', type: 'button',
      text: state.syncing ? 'Refreshing…' : 'Refresh library',
      onclick: refreshFromPanel,
    });
    if (state.syncing) refreshBtn.disabled = true;

    const disconnect = h('button', {
      class: 'steamowned-btn steamowned-btn--ghost', type: 'button', text: 'Disconnect',
      onclick: disconnectLibrary,
    });

    body.appendChild(h('div', { class: 'steamowned-actions' }, refreshBtn, disconnect));
    body.appendChild(h('p', { class: 'steamowned-fineprint', text:
      'To use a different account, switch accounts on Steam, then refresh.' }));
    body.appendChild(diagnosticsSection());
    return body;
  }

  function signInLink(text) {
    return h('a', { class: 'steamowned-link', href: URL_LOGIN, target: '_blank', rel: 'noopener', text });
  }

  function errorAlert() {
    const alert = h('div', { class: 'steamowned-alert' },
      h('strong', { text: state.error.title }),
      h('span', { text: state.error.detail }));

    if (state.error.signIn) {
      alert.appendChild(h('br'));
      alert.appendChild(signInLink('Sign in to Steam →'));
    }
    if (state.error.report) {
      alert.appendChild(h('br'));
      alert.appendChild(issueLink('Sync failed: ' + String(state.error.detail).slice(0, 80)));
    }
    return alert;
  }

  function issueLink(title) {
    return h('a', {
      class: 'steamowned-link',
      href: issueUrl(title, reportBody()),
      target: '_blank',
      rel: 'noopener noreferrer',
      text: 'Report this on GitHub \u2192',
    });
  }

  /** "Run connection test" button plus its results. Shown in both panel states. */
  function diagnosticsSection() {
    const wrap = h('div', { class: 'steamowned-diag' });

    const btn = h('button', {
      class: 'steamowned-linkbtn', type: 'button',
      text: state.testing ? 'Testing…' : 'Run connection test',
      onclick: runConnectionTest,
    });
    if (state.testing) btn.disabled = true;
    wrap.appendChild(btn);

    if (!state.test) return wrap;

    const { probes, verdict } = state.test;
    const rows = h('div', { class: 'steamowned-diag__rows' });
    for (const r of probes) {
      const status = r.ok
        ? `ok (${r.status})`
            + (r.ownedCount != null ? ` \u00b7 ${r.ownedCount} owned` : '')
            + (r.note ? ` \u00b7 ${r.note}` : '')
        : r.status ? `${r.kind} (${r.status})`
                   : `blocked (${r.kind}, status 0)`;
      rows.appendChild(h('div', { class: 'steamowned-diag__row' },
        h('span', { class: 'steamowned-diag__host', text: r.label || r.host }),
        h('span', { class: 'steamowned-diag__state' +
          (r.ok ? ' is-ok' : r.informational ? ' is-muted' : ' is-bad'), text: status })));
    }
    wrap.appendChild(rows);
    wrap.appendChild(h('p', { class: 'steamowned-diag__verdict steamowned-diag__verdict--' + verdict.level, text: verdict.text }));
    if (verdict.report) {
      wrap.appendChild(issueLink('Connection test: ' + verdict.text.slice(0, 80)));
    }

    // When the games page did not parse, show what it actually contains so the
    // details can be copied straight into an issue.
    const hints = state.test.byKey && state.test.byKey.feed && state.test.byKey.feed.hints;
    if (hints) {
      const lines = [
        `length: ${hints.length}`,
        `title: ${hints.title}`,
        `opens with: ${hints.opensWith}`,
        `scripts: ${hints.scriptCount}`,
        `cdn appids: ${hints.cdnAppIds}`,
        `store link appids: ${hints.storeLinkIds}`,
        `probes found: ${hints.probesFound.join(', ') || 'none'}`,
        `game ids: ${hints.gameIds.join(', ') || 'none'}`,
        `big data attrs: ${hints.bigDataAttrs.join(', ') || 'none'}`,
        `big vars: ${hints.bigVars.join(', ') || 'none'}`,
        'biggest scripts:',
        ...hints.biggestScripts.map(x => '  ' + x),
      ];
      wrap.appendChild(h('p', { class: 'steamowned-diag__label', text: 'Page structure' }));
      wrap.appendChild(h('pre', { class: 'steamowned-diag__pre', text: lines.join('\n') }));
    }

    return wrap;
  }

  var CSS = `
/* Top-right: Humble draws its own diagonal "EARLY ACCESS" / "NEW" ribbon across
   the top-left corner. This only works because badgeHost() refuses to position
   the badge against a link -- see the note there before changing either. */
.steamowned-badge{
  position:absolute; top:8px; right:8px; z-index:30;
  display:inline-flex; align-items:center; gap:5px;
  padding:3px 7px; border-radius:3px;
  background:rgba(23,40,56,.94);
  color:#66c0f4;
  border:1px solid rgba(102,192,244,.5);
  font:700 9.5px/1.25 "Nunito Sans","Brandon Text",system-ui,-apple-system,sans-serif;
  letter-spacing:.075em; text-transform:uppercase; white-space:nowrap;
  box-shadow:0 1px 6px rgba(0,0,0,.45);
  pointer-events:auto;
}
.steamowned-badge__icon{width:11px;height:11px;flex:0 0 auto;opacity:.95}
.steamowned-badge--soft{color:#a7cfe4;border-color:rgba(167,207,228,.45);border-style:dashed}
.steamowned-badge--inline{position:static;margin:10px 0 0;display:inline-flex}
/* Ranked rows have a 142px thumbnail: the label only fits without the icon. */
[data-testid="product-row-image"] .steamowned-badge__icon{display:none}
/* GOG's own labels ("GOOD OLD GAME") reach into the top of the picture. */
.product-tile .steamowned-badge{top:auto; bottom:8px}
/* On a game's page the genres come right after the title. */
.productcard-basics .steamowned-badge{margin:0 0 10px}
/* Fanatical's own labels ("Star Deal") are at the top of the picture. Cards without
   a picture for the badge keep it at the top. The popup over a card also has to cover
   the badges of the cards next to it: it is on layer 10, and inside a card the site
   uses up to 5. */
.brand-fanatical .steamowned-badge{top:auto; bottom:8px; z-index:6}
.brand-fanatical .steamowned-match > .steamowned-badge{top:8px; bottom:auto}
/* Green Man Gaming's header and search window have to cover the badges: they are on
   layers 5 and 4. */
[ng-app="gmgApp"] .steamowned-badge{z-index:2}
/* A game that is not out yet has its date in the badge's corner: on one line in the
   search results, on up to three elsewhere. */
.module:has(.date-label) .steamowned-badge{top:40px}
.module:has(.release-date:not(.ng-hide)) .steamowned-badge{top:60px}
/* Its banners are as wide as the window, with the name and the price in the middle
   1158px. This keeps the badge close to them. */
.game-info > .steamowned-badge{top:auto; right:max(8px, 50% - 571px); bottom:100%; margin-bottom:8px}
/* List rows have a small picture, 80px on GOG, 80 or 99px on Green Man Gaming and 140px
   on Fanatical: there the label goes along the bottom, on the first two on two lines. */
:is(.product-tile--list, .list-products, .product-list-card, .PickAndMixListCard, .wishlist-card) .steamowned-badge{
  right:0; bottom:0; left:0; padding:3px 0;
  justify-content:center; text-align:center; white-space:normal;
}
:is(.product-tile--list, .list-products) .steamowned-badge__icon{display:none}
.list-products .steamowned-badge{top:auto; right:auto; width:99px}
@media (max-width:767px){.list-products .steamowned-badge{width:80px}}
/* On a game's page the title takes the whole row: this lets the badge sit next to it. */
.name-banner-container > [data-steamowned]{width:auto !important}
.name-banner-container > .steamowned-badge{margin:0 auto 0 0}
#pdp-title .steamowned-badge{margin:3px 0 10px}
/* These cards have a wishlist button in the top-right corner. */
[class^="fan-favourite-card"] .steamowned-badge{right:auto; left:8px}

/* Card treatments. The badge dims along with the card: opacity and filter on an
   ancestor apply to its whole subtree, and a child cannot be made more opaque
   than its parent. Hovering restores the card so a dimmed listing stays
   readable and clickable. */
.steamowned-dim{
  opacity:.45; filter:grayscale(.85);
  transition:opacity .15s ease, filter .15s ease;
}
.steamowned-dim:hover{opacity:1; filter:grayscale(0)}
.steamowned-hide{display:none !important}
/* A card is often alone in a carousel slide or list item. Collapse that too, or
   the hidden card leaves a hole. Separate from the rule above, so a browser
   without :has() still hides the card. */
:has(> .steamowned-hide:only-child),
:has(> :only-child > .steamowned-hide:only-child),
.ais-Hits-item:has(.steamowned-hide){display:none !important}

.steamowned-root{position:fixed;right:18px;bottom:18px;z-index:2147483000;
  font-family:"Nunito Sans","Brandon Text",system-ui,-apple-system,sans-serif;line-height:1.5}

.steamowned-launcher{
  display:flex;align-items:center;gap:7px;margin-left:auto;
  padding:8px 13px;border-radius:999px;cursor:pointer;
  background:#1b2838;color:#c7d5e0;border:1px solid rgba(102,192,244,.35);
  font-family:inherit;font-size:12px;font-weight:600;line-height:1;box-shadow:0 4px 14px rgba(0,0,0,.4);
  transition:background .15s ease,border-color .15s ease;
}
.steamowned-launcher:hover{background:#24384d;border-color:rgba(102,192,244,.7)}
.steamowned-launcher__icon{width:15px;height:15px;color:#66c0f4}
.steamowned-launcher--connected .steamowned-launcher__icon{color:#5ba32b}

.steamowned-panel{
  width:288px;margin-bottom:10px;border-radius:8px;
  max-height:calc(100vh - 80px);overflow:hidden auto; /* it grows upwards, so a small screen would cut off the top */
  background:#12212f;border:1px solid rgba(102,192,244,.22);
  box-shadow:0 12px 34px rgba(0,0,0,.55);color:#c7d5e0;
}
.steamowned-panel[hidden]{display:none}
.steamowned-panel__body{padding:16px}
.steamowned-panel__body + .steamowned-panel__body{border-top:1px solid rgba(199,213,224,.12)}

.steamowned-update{
  display:flex;align-items:center;gap:7px;
  padding:9px 16px;text-decoration:none;
  background:rgba(102,192,244,.12);
  border-bottom:1px solid rgba(102,192,244,.25);
  color:#66c0f4;font-family:inherit;font-size:11px;font-weight:600;line-height:1.3;
}
.steamowned-update:hover{background:rgba(102,192,244,.2)}
.steamowned-update__dot{
  width:6px;height:6px;border-radius:50%;flex:0 0 auto;
  background:#66c0f4;box-shadow:0 0 0 3px rgba(102,192,244,.25);
}

.steamowned-title{margin:0 0 7px;font-size:14px;font-weight:700;color:#fff}
.steamowned-copy{margin:0 0 13px;font-size:11.5px;line-height:1.55;color:#8fa3b5}
.steamowned-status{display:flex;align-items:center;gap:7px;font-size:14px;font-weight:700;color:#fff}
.steamowned-check{color:#5ba32b;font-size:15px}
.steamowned-persona{margin:7px 0 0;font-size:12px;color:#66c0f4;font-weight:600}
.steamowned-count{margin:4px 0 0;font-size:12.5px;color:#c7d5e0}
.steamowned-sub{margin:2px 0 0;font-size:11px;color:#7f93a5}

.steamowned-modes{margin-top:14px;padding-top:12px;border-top:1px solid rgba(199,213,224,.12)}
.steamowned-modes__label{
  display:block;margin-bottom:7px;font-size:10px;font-weight:700;
  letter-spacing:.06em;text-transform:uppercase;color:#8fa3b5;
}
.steamowned-modes__group{display:flex;gap:0;border-radius:4px;overflow:hidden}
.steamowned-mode{
  flex:1;padding:7px 6px;cursor:pointer;
  background:#1b2838;color:#8fa3b5;border:1px solid rgba(199,213,224,.15);
  border-right-width:0;font-family:inherit;font-size:11px;font-weight:600;line-height:1;transition:background .15s ease;
}
.steamowned-mode:last-child{border-right-width:1px}
.steamowned-mode:hover{background:#24384d;color:#c7d5e0}
.steamowned-mode.is-active{background:#2a475e;color:#fff;border-color:rgba(102,192,244,.5)}
.steamowned-modes__note{margin:8px 0 0;font-size:10.5px;line-height:1.5;color:#7f93a5}

.steamowned-actions{display:flex;gap:8px;margin-top:14px}
.steamowned-btn{
  flex:1;padding:8px 10px;border-radius:4px;cursor:pointer;
  background:#2a475e;color:#c7d5e0;border:1px solid transparent;
  font-family:inherit;font-size:11.5px;font-weight:600;line-height:1;transition:background .15s ease;
}
.steamowned-btn:hover:not(:disabled){background:#35566f}
.steamowned-btn:disabled{opacity:.6;cursor:default}
.steamowned-btn--primary{background:#66c0f4;color:#0d1b26}
.steamowned-btn--primary:hover:not(:disabled){background:#8ed2fb}
.steamowned-btn--ghost{flex:0 0 auto;background:transparent;border-color:rgba(199,213,224,.25);color:#8fa3b5}
.steamowned-btn--ghost:hover{background:rgba(199,213,224,.08)}

.steamowned-link{display:inline-block;margin-top:11px;font-size:11.5px;color:#66c0f4;text-decoration:none}
.steamowned-link:hover{text-decoration:underline}
.steamowned-fineprint{margin:11px 0 0;font-size:10.5px;line-height:1.5;color:#6b7f91}
.steamowned-alert{
  margin:0 0 12px;padding:9px 10px;border-radius:4px;
  background:rgba(214,92,74,.12);border:1px solid rgba(214,92,74,.4);
  font-size:11px;line-height:1.5;color:#e6b0a6;
}
.steamowned-alert strong{color:#f0c4bb;font-weight:700}
.steamowned-alert .steamowned-link{margin-top:6px;color:#f0c4bb;text-decoration:underline}

.steamowned-diag{margin-top:12px;padding-top:11px;border-top:1px solid rgba(199,213,224,.12)}
.steamowned-linkbtn{
  padding:0;background:none;border:0;cursor:pointer;
  color:#66c0f4;font-family:inherit;font-size:11px;font-weight:600;text-decoration:underline;
  line-height:2.2; /* no padding, so this is the click area: 24px */
}
.steamowned-linkbtn:disabled{opacity:.6;cursor:default;text-decoration:none}
.steamowned-diag__rows{margin-top:9px;display:flex;flex-direction:column;gap:4px}
.steamowned-diag__row{display:flex;justify-content:space-between;gap:8px;font-size:10.5px}
.steamowned-diag__host{color:#8fa3b5;font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
.steamowned-diag__state{font-weight:700}
.steamowned-diag__state.is-ok{color:#5ba32b}
.steamowned-diag__state.is-bad{color:#d65c4a}
.steamowned-diag__state.is-muted{color:#6b7f91;font-weight:400}
.steamowned-diag__verdict{margin:9px 0 0;font-size:10.5px;line-height:1.5;color:#8fa3b5}
.steamowned-diag__verdict--bad{color:#e6b0a6}
.steamowned-diag__verdict--ok{color:#9ec97f}
.steamowned-diag__label{margin:10px 0 4px;font-size:10px;font-weight:700;letter-spacing:.06em;
  text-transform:uppercase;color:#8fa3b5}
.steamowned-diag__pre{
  margin:0;padding:8px;max-height:150px;overflow:auto;
  background:rgba(0,0,0,.28);border-radius:3px;
  font:400 10px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;
  color:#a8bccd;white-space:pre-wrap;word-break:break-word;user-select:text;
}
`;

  async function init() {
    addStyle(CSS);

    setState({ settings: await loadSettings() });

    const rec = await loadRecord();
    if (rec) setState({ record: rec, index: buildIndex(rec) });

    mountUI();
    startObserver();
    scan();

    checkForUpdate();

    if (rec && Date.now() - rec.syncedAt > STALE_AFTER) {
      log('library is stale, refreshing in the background');
      refresh({ silent: true });
    }

    // The page console only sees the page's own window. Firefox can refuse the
    // assignment across the Xray boundary, which is why the connection test also
    // lives in the panel UI.
    let exposed = false;
    for (const target of [pageWindow, window]) {
      try {
        Object.defineProperty(target, 'steamowned', { value: api, configurable: true, writable: true });
        exposed = true;
      } catch {
        try { target.steamowned = api; exposed = true; } catch { /* Xray boundary */ }
      }
    }
    if (!exposed) {
      warn('could not expose `steamowned` to the page console; use the panel\u2019s "Run connection test" button instead.');
    }

    log(`v${VERSION} ready.`, rec ? `${rec.games.length} games loaded.` : 'Not connected yet.');
  }

  // Humble's pages arrive as finished HTML that React then takes over. A badge
  // added before that is done makes React throw the page away and redraw it
  // (error #418), so nothing runs until the first idle moment after load.
  // shortcut: idle is a stand-in for "React is done". If it fires early the page
  // redraws and the observer re-adds the badges; find a real signal if that shows.
  const start = () => window.requestIdleCallback
    ? window.requestIdleCallback(init, { timeout: 10000 })
    : setTimeout(init, 2000); // Safari
  if (document.readyState === 'complete') start();
  else window.addEventListener('load', start, { once: true });

})();
