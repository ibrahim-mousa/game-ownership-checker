/*
 * Panel tests — run with:  node test/panel.test.js
 *
 * These guard the interaction bugs that are invisible to a syntax check:
 * the panel closing itself, and the connection test reporting the wrong thing.
 */

'use strict';

const fs = require('fs');
const vm = require('vm');
const { loadUserscript, SCRIPT } = require('./load');
const { installGlobals, dispatchClick, find, mkNode, query } = require('./dom-stub');

let passed = 0;
const failures = [];

function check(name, ok, detail) {
  if (ok) { passed++; console.log(`  ok    ${name}`); }
  else { failures.push({ name, detail }); console.log(`  FAIL  ${name}${detail ? ' — ' + detail : ''}`); }
}

const EXPORTS = ['state', 'els', 'mountUI', 'renderPanel', 'openPanel',
                 'runConnectionTest', 'interpretProbes', 'buildIndex', 'isProductCard',
                 'badgeHost', 'badgeCard', 'issueUrl', 'reportBody', 'refreshStats', 'scan', 'compareVersions', 'updateAvailable',
                 'displayClassFor', 'DISPLAY_MODES', 'loadSettings', 'refresh', 'annotateProbe',
                 'setState', 'rescanAll'];

/** Steam's games page since October 2026, reduced to its owned games. */
const gamesPage = games => '<script type="application/json" id="valve-ssr-data">' + JSON.stringify({
  renderContext: { queryData: JSON.stringify({ queries: [{ queryKey: ['OwnedGames'], state: { data: games } }] }) },
}) + '</script>';

/** Builds an element: attributes, then children or a text. */
const el = (tag, attrs, ...children) => {
  const node = mkNode(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') node.className = v;
    else node.setAttribute(k, v);
  }
  for (const c of children) {
    if (typeof c === 'string') node.textContent = c;
    else node.appendChild(c);
  }
  node.querySelector = sel => query(node, sel)[0] || null;
  return node;
};

/** The outermost element around a node. */
const pageTop = node => node.parent ? pageTop(node.parent) : node;

/** Puts elements on the page, and makes the page searchable. */
const fillPage = nodes => {
  const { document } = global;
  document.querySelector = sel => query(document.body, sel)[0] || null;
  document.querySelectorAll = sel => query(document.body, sel);
  for (const node of nodes) document.body.appendChild(node);
};

// --- Clicking a panel button must not close the panel ------------------------
//
// renderPanel() rebuilds the panel with `textContent = ''`, which detaches the
// button that was just clicked. A bubble-phase `root.contains(event.target)`
// check then sees an orphaned node, reads it as an outside click, and closes
// the panel. The containment test has to happen during the capture phase.
{
  installGlobals();
  const M = loadUserscript(EXPORTS);
  M.mountUI();
  M.openPanel();

  const button = find(M.els.panel, n => n.tagName === 'button' && n._text === 'Run connection test');
  check('panel exposes a "Run connection test" button', Boolean(button));

  if (button) {
    dispatchClick(button);
    check('clicked button is detached by the re-render (the trap)', !M.els.root.contains(button));
    check('panel stays open after clicking a button that re-renders it',
      !M.els.panel.hidden, 'the panel closed itself');
  }
}

// --- Clicking outside still closes it ----------------------------------------
{
  installGlobals();
  const M = loadUserscript(EXPORTS);
  M.mountUI();
  M.openPanel();

  dispatchClick(global.document.body);
  check('clicking outside the panel closes it', M.els.panel.hidden);
}

// --- Non-product tiles must never be badged -----------------------------------
//
// Genre, publisher and promo tiles reuse the same card markup as games:
// "Puzzle", "Horror", "Ubisoft", "Deals Under $5" all arrive as titled cards.
// Badging one would be a false positive against any Steam game of that name.
{
  installGlobals();
  const M = loadUserscript(EXPORTS);

  const card = href => {
    const node = mkNode('li');
    const link = mkNode('a');
    link.setAttribute('href', href);
    node.querySelector = () => (href === null ? null : link);
    return node;
  };

  const TILES = [
    ['/store/wuchang-fallen-feathers',      true,  'product page'],
    ['/store/borderlands-4',                true,  'product page'],
    ['/store/search?genres=puzzle',         false, 'genre tile'],
    ['/store/search?publishers=team17',     false, 'publisher tile'],
    ['/store/search?sort=discount&price=5', false, 'a "Deals Under $5" tile'],

    // Carousels append tracking parameters to ordinary product links. Rejecting
    // any href containing "?" skipped every card in the "Other Popular Games"
    // strip on a product page.
    ['/store/hollow-knight?hmb_source=carousel',        true,  'product link with tracking params'],
    ['/store/dying-light-2?utm_medium=web&utm_id=7',    true,  'product link with utm params'],
    ['/store/slay-the-spire#details',                   true,  'product link with a fragment'],
    ['https://www.humblebundle.com/store/noita?ref=x',  true,  'absolute product URL with a query'],
    ['https://www.humblebundle.com/store/search?q=rpg', false, 'absolute search URL'],
    ['/store',                                          false, 'the store listing itself'],
    ['/store/',                                         false, 'the store listing with a slash'],
    ['/store/promo/summer-sale',            false, 'promo tile'],
    ['/store/browse/rpg',                   false, 'browse tile'],
    ['/subscription/gamingpass',            false, 'subscription tile'],
    ['/games/indie-metroidvania-mayhem',    false, 'bundle tile'],
    ['/humble-holiday-sale-2026',           false, 'sale tile outside /store'],
    ['/store/platform-8',                   true,  'product whose slug starts with a section name'],
    [null,                                  true,  'no link at all is allowed through'],
  ];

  for (const [href, want, why] of TILES) {
    check(`tile ${want ? 'kept  ' : 'reject'} ${href}`, M.isProductCard(card(href)) === want, why);
  }
}

// --- Badges must never be parented to a void element --------------------------
//
// appendChild() on an <img> succeeds in the DOM API and renders nothing, so the
// badge is created and counted while being invisible. Image containers and
// images share naming conventions, which makes this trivial to hit:
// '.entity-image-container' is a div, '.entity-image' is often the <img>.
{
  installGlobals();
  const M = loadUserscript(EXPORTS);

  const buildCard = (matches) => {
    const card = mkNode('li');
    card.querySelector = sel => matches[sel] || null;
    return card;
  };
  const adapter = { anchor: ['.entity-image-container', '.entity-image', 'a.entity-link'] };
  // 'a.entity-link' is kept in this fixture on purpose: the guard must hold
  // even when an adapter lists a link selector.

  const img = mkNode('img');
  const div = mkNode('div');
  const link = mkNode('a');

  check('prefers a real container when present',
    M.badgeHost(buildCard({ '.entity-image-container': div, '.entity-image': img }), adapter) === div);

  const cardWithImgAndLink = buildCard({ '.entity-image': img, 'a.entity-link': link });
  check('skips an <img> host rather than rendering nothing',
    M.badgeHost(cardWithImgAndLink, adapter) !== img);

  // badgeCard() sets `position: relative` on its host. Doing that to a link
  // makes the link the containing block, and a right-anchored badge is then
  // measured against the link's box instead of the card's -- it lands outside
  // and gets clipped. Left-anchoring masked this by extending inwards.
  check('never positions the badge against a link',
    M.badgeHost(cardWithImgAndLink, adapter) === cardWithImgAndLink);

  check('a container still wins over a link',
    M.badgeHost(buildCard({ '.entity-image-container': div, 'a.entity-link': link }), adapter) === div);

  const cardOnly = buildCard({ '.entity-image': img });
  check('falls back to the card itself when only void hosts match',
    M.badgeHost(cardOnly, adapter) === cardOnly);

  check('falls back to the card when nothing matches',
    (() => { const c = buildCard({}); return M.badgeHost(c, adapter) === c; })());

  // End to end: the badge must land somewhere that can actually hold children.
  const card = buildCard({ '.entity-image': img });
  M.badgeCard(card, adapter, { tier: 'exact', how: 'test', name: 'X' });
  check('badge is appended to a non-void parent',
    card.children.length === 1 && img.children.length === 0);
}

// --- Humble's real markup -----------------------------------------------------
//
// Selectors rot silently: after the December 2026 redesign every test still
// passed while the script badged nothing. These cards copy the parts of Humble's
// HTML the adapters rely on and go through the real scan().
{
  installGlobals();
  const M = loadUserscript(EXPORTS);

  const byId = (id, attrs) => ({ 'data-testid': id, ...attrs });

  const storeCard = (href, title, rank) => el('div', byId('product-card'),
    el('a', byId('product-link', { href }), el('div', byId('product-thumbnail'))),
    el('div', byId('product-card-footer'),
      el('a', byId('product-link', { href }),
        ...(rank ? [el('div', byId('product-count'), rank)] : []),
        el('div', {}, title))));
  const bundleItem = title => el('div', byId('bundle-item-card'),
    el('div', byId('product-thumbnail')),
    el('div', { class: 'line-clamp-2 font-extrabold' }, title));

  const CARDS = [
    [true,  'badges a store card',              storeCard('/store/satisfactory', 'Satisfactory')],
    [true,  'badges a ranked card, minus rank', storeCard('/store/enshrouded', 'Enshrouded', '1')],
    [true,  'badges a game inside a bundle',    bundleItem('Void Reaver')],
    [false, 'ignores a game you do not own',    storeCard('/store/noita', 'Noita')],
    // These share a name with something in the library; only the link differs.
    [false, 'ignores a bundle',                 storeCard('/games/indie-mayhem', 'Indie Mayhem')],
    [false, 'ignores a sale',                   storeCard('/humble-holiday-sale-2026', 'Holiday Sale')],
    [false, 'ignores a publisher',              storeCard('/store/promo/capcom', 'Capcom')],
  ];
  const library = ['Satisfactory', 'Enshrouded', 'Void Reaver', 'Indie Mayhem', 'Holiday Sale', 'Capcom'];
  M.state.index = M.buildIndex({ games: library.map((name, i) => [i + 1, name]) });

  const { document } = global;
  fillPage(CARDS.map(([, , card]) => card));

  M.scan();
  for (const [want, name, card] of CARDS) {
    check(name, Boolean(card.querySelector('.steamowned-badge')) === want);
  }
  check('badges sit on the thumbnail',
    query(document.body, '[data-testid="product-thumbnail"] .steamowned-badge').length === 3);
  check('only games are counted', M.state.stats.owned === 3 && M.state.stats.seen === 4,
    `${M.state.stats.owned}/${M.state.stats.seen}`);

  // Product pages have no <h1>; the title is the first <h2> in <main>.
  const heading = el('h2', {}, 'Satisfactory');
  let after = null;
  heading.insertAdjacentElement = (_where, node) => { after = node; };
  document.body.appendChild(el('main', {}, heading, el('h2', {}, 'System Requirements')));
  global.location.pathname = '/store/satisfactory';
  M.scan();
  check('badges the title of a product page', Boolean(after) && after.className.includes('steamowned-badge'));
}

// --- GOG's real markup --------------------------------------------------------
//
// Copied from the live site in December 2026: the newer pages (home, catalogue),
// the older ones (a game's own page), and the preview that opens over a tile.
{
  installGlobals({ hostname: 'www.gog.com' });
  const M = loadUserscript(EXPORTS);

  for (const [href, want, why] of [
    ['https://www.gog.com/en/game/terraria', true,  'game page'],
    ['/en/game/terraria',                    true,  'game page, relative'],
    ['https://www.gog.com/game/terraria',    true,  'game page without a language'],
    ['/en/game/terraria?utm_source=x',       true,  'game page with tracking params'],
    ['/en/games',                            false, 'the catalogue'],
    ['/en/games?tags=indie',                 false, 'genre tile'],
    ['/en/winter-sale',                      false, 'sale'],
    ['/en/news/release_terraria',            false, 'news about a game'],
  ]) {
    check(`GOG tile ${want ? 'kept  ' : 'reject'} ${href}`, M.isProductCard(el('a', { href })) === want, why);
  }

  const title = (text, label) => el('product-title', { 'selenium-id': 'productTitle' },
    ...(label ? [el('span', { 'selenium-id': 'productTitleLabel' }, label)] : []), el('span', {}, text));
  const tile = (slug, ...name) => el('a', { class: 'product-tile product-tile--grid', href: `https://www.gog.com/en/game/${slug}` },
    el('div', { class: 'product-tile__image-wrapper' }),
    el('div', { class: 'product-tile__title' }, title(...name)));
  const olderTile = (slug, name) => el('div', { class: 'product-tile' },
    el('a', { class: 'product-tile__content', href: `/en/game/${slug}` },
      el('div', { class: 'product-tile__title' }, name), el('div', { class: 'product-tile__cover' })));
  const banner = (href, name) => el('article', { class: 'big-spot-v2' },
    el('h2', { class: 'big-spot-v2__title' }, el('a', { href }, name)));
  const ranking = alt => el('div', { class: 'ranking-product-tile' },
    el('a', { href: 'https://www.gog.com/en/game/x' }),
    el('div', { class: 'ranking-product-tile__image-wrapper' }, el('img', { alt })));
  const preview = (slug, ...name) => el('product-tile-extended', {},
    el('a', { href: `https://www.gog.com/en/game/${slug}` },
      el('div', { class: 'product-tile-extended__slider-wrapper' }), title(...name)));

  const heroBanner = banner('https://www.gog.com/game/hollow_knight_silksong', 'Hollow Knight: Silksong');
  const CARDS = [
    [true,  'badges a tile',                      tile('terraria', 'Terraria')],
    [true,  'badges a mod, minus its label',      tile('painkiller_rtx', 'Painkiller RTX', 'MOD')],
    [true,  'badges a suggestion on a game page', olderTile('balrum', 'Balrum')],
    [true,  'badges a banner',                    heroBanner],
    [false, 'ignores a banner for a sale',        banner('https://www.gog.com/en/winter-sale', 'Winter Sale')],
    [false, 'ignores a game you do not own',      tile('noita', 'Noita')],
    // The six languages GOG has.
    ...['Octopath Traveler - cover art image', 'Octopath Traveler Cover-Art-Bild', 'Image de couverture de Octopath Traveler',
        'Octopath Traveler - obraz okładki', 'Octopath Traveler изображение обложки', 'Octopath Traveler 封面艺术图像']
      .map(alt => [true, `badges by picture text: ${alt}`, ranking(alt)]),
    [false, 'survives a picture without a text',  ranking('')],
  ];
  const library = ['Terraria', 'Painkiller RTX', 'Balrum', 'Hollow Knight: Silksong', 'OCTOPATH TRAVELER', 'Winter Sale', 'Disco Elysium'];
  M.state.index = M.buildIndex({ games: library.map((name, i) => [i + 1, name]) });
  M.state.settings.ownedDisplay = 'hidden';
  const treatment = [];
  heroBanner.classList.add = name => treatment.push(name);
  fillPage(CARDS.map(([, , card]) => card));

  M.scan();
  for (const [want, name, card] of CARDS) {
    check(`GOG ${name}`, Boolean(card.querySelector('.steamowned-badge')) === want);
  }
  const count = () => `${M.state.stats.owned}/${M.state.stats.seen}`;
  check('GOG only games are counted', count() === '10/11', count());
  check('GOG badges sit on the picture',
    query(global.document.body, '.product-tile__image-wrapper .steamowned-badge, .product-tile__cover .steamowned-badge').length === 3);
  check('GOG banners are dimmed instead of hidden, the carousel would show an empty slide',
    treatment.includes('steamowned-dim') && !treatment.includes('steamowned-hide'), treatment.join());

  // The preview covers the tile's badge, and with it the reason for the match.
  const opened = preview('terraria', 'Terraria');
  global.document.body.appendChild(opened);
  M.scan();
  check('GOG badges the preview over a tile', Boolean(opened.querySelector('.steamowned-badge')));
  check('and does not count that game twice', count() === '10/11', count());

  const heading = el('h1', { class: 'productcard-basics__title' }, 'Disco Elysium');
  let after = null;
  heading.insertAdjacentElement = (_where, node) => { after = node; };
  global.document.body.appendChild(heading);
  global.location.pathname = '/en/game/disco_elysium';
  M.scan();
  check('GOG badges the title of a game page', Boolean(after) && after.className.includes('steamowned-badge'));
}

// --- Fanatical's real markup --------------------------------------------------
//
// Copied from the live site in December 2026.
{
  installGlobals({ hostname: 'www.fanatical.com' });
  const M = loadUserscript(EXPORTS);

  for (const [href, want, why] of [
    ['/en/game/elden-ring',                          true,  'game page'],
    ['/zh-hans/game/elden-ring',                     true,  'game page in Chinese'],
    ['https://www.fanatical.com/en/game/elden-ring', true,  'game page with the full address'],
    ['/en/dlc/elden-ring-shadow-of-the-erdtree',     true,  'DLC page'],
    ['/en/bundle/premier-mystery-bundle',            false, 'bundle'],
    ['/en/pick-and-mix/killer-bundle',               false, 'build your own bundle'],
    ['/en/book/the-witcher-omnibus',                 false, 'book'],
    ['/en/publishers/sega',                          false, 'publisher sale'],
    ['/en/all-games',                                false, 'the catalogue'],
  ]) {
    check(`Fanatical card ${want ? 'kept  ' : 'reject'} ${href}`, M.isProductCard(el('a', { href })) === want, why);
  }

  const link = (href, ...inner) => el('a', { class: 'faux-block-link__overlay-link', href }, ...inner);
  const cover = name => el('div', { class: 'responsive-image-island product-cover-container' }, el('img', { alt: `Product cover for ${name}` }));
  const steam = () => el('div', { class: 'drm-container drm-container-steam' }, el('img', { alt: 'steam logo' }));
  const slide = card => { el('section', { class: 'SiteSlider' }, el('div', { class: 'SiteSlider__slide' }, card)); return card; };

  const hit = (href, name) => el('div', { class: 'HitCard HitCard--popup' },
    el('div', { class: 'HitCard__main' }, cover(name), el('a', { class: 'HitCard__main__cover', href })), steam());
  const featured = (href, name) => el('article', { class: 'CarouselCard' }, link(href),
    el('div', { class: 'CarouselCard__coverContainer' }, el('div', { class: 'CarouselCard__coverContainer__overlay' }, name)));
  const review = (cls, name) => el('div', { class: cls },
    link('/en/game/x', el('div', { class: 'cover-container' })), el('h2', { class: 'name-container' }, name));
  const inBundle = (cls, name, ...logo) => el('article', { class: cls },
    el('div', { class: 'cover-container' }, el('h3', { class: 'card-product-name' }, name)), ...logo);
  const row = (cls, titleClass, pictureClass, name) => el('article', { class: cls },
    el('div', { class: pictureClass }), link('/en/game/x', el('div', { class: titleClass }, name)), steam());
  const popup = name => el('div', { class: 'HitCardPopup' }, el('a', { class: 'HitCardPopup__title', href: '/en/game/x' }, name));

  const inGrid = hit('/en/game/elden-ring', 'ELDEN RING');
  const inSlider = slide(hit('/en/game/stray', 'Stray'));
  const related = row('related-product-card', 'name-container', 'card-cover', 'Terraria');
  const CARDS = [
    [true,  'badges a card in a list',                    inGrid],
    [true,  'badges a card in a slider',                  inSlider],
    [true,  'badges a big panel',                         slide(featured('/en/game/stray', 'Stray'))],
    [true,  'badges a recommendation',                    review('fan-favourite-card w-100', 'Hades')],
    [true,  'badges a recommendation in a slider',        slide(review('fan-favourite-card-3-panel w-100', 'Hades'))],
    [true,  'badges a related game',                      related],
    [true,  'badges a wishlist item',                     row('wishlist-card', 'item-name', 'image-container', 'Hades')],
    [true,  'badges a best game of the year',             row('ts-item', 'ts-title', 'product-cover-container', 'Hades')],
    [true,  'and in a narrow window',                     row('product-list-card', 'list-card-name', 'product-cover-container', 'Hades')],
    [true,  'badges a game you can pick for a bundle',    inBundle('PickAndMixCard', 'Terraria', steam())],
    [true,  'and in the list of recommended ones',        row('PickAndMixListCard', 'PickAndMixListCard__name', 'PickAndMixListCard__cover', 'Terraria')],
    [true,  'badges a game in a bundle',                  inBundle('bundle-game-card', 'Terraria', steam())],
    [false, 'ignores a course with the name of a game',   inBundle('PickAndMixCard PickAndMixCard--bundleProduct', 'Car Mechanic Simulator')],
    [false, 'ignores a comic with the name of a game',    inBundle('bundle-product-card', 'The Witcher')],
    [false, 'ignores a book with the name of a game',     hit('/en/book/the-witcher', 'The Witcher')],
    [false, 'ignores a sale',                             slide(featured('/en/publishers/sega', 'SEGA Deals'))],
    [false, 'ignores a game you do not own',              hit('/en/game/noita', 'Noita')],
  ];
  const library = ['ELDEN RING', 'Stray', 'Hades', 'Terraria', 'Car Mechanic Simulator', 'The Witcher', 'SEGA Deals', 'Borderlands 4'];
  M.state.index = M.buildIndex({ games: library.map((name, i) => [i + 1, name]) });
  M.state.settings.ownedDisplay = 'hidden';
  const treatment = node => { const added = []; node.classList.add = name => added.push(name); return added; };
  const [gridTreatment, sliderTreatment] = [inGrid, inSlider].map(treatment);
  fillPage(CARDS.map(([, , card]) => pageTop(card)));

  M.scan();
  for (const [want, name, card] of CARDS) {
    check(`Fanatical ${name}`, Boolean(card.querySelector('.steamowned-badge')) === want);
  }
  const count = () => `${M.state.stats.owned}/${M.state.stats.seen}`;
  check('Fanatical only games are counted', count() === '12/13', count());
  check('Fanatical badges a related game on the card, its picture is not always shown',
    related.children.some(c => c.className.includes('steamowned-badge')));
  check('Fanatical hides a card in a list', gridTreatment.includes('steamowned-hide'), gridTreatment.join());
  check('Fanatical dims a card in a slider instead, the next ones do not move up',
    sliderTreatment.includes('steamowned-dim') && !sliderTreatment.includes('steamowned-hide'), sliderTreatment.join());

  const opened = popup('Stray');
  const popupTreatment = treatment(opened);
  document.body.appendChild(opened);
  M.scan();
  check('Fanatical badges the popup over a card', Boolean(opened.querySelector('.steamowned-badge')));
  check('and does not count that game twice', count() === '12/13', count());
  check('and does not hide the popup of a card that is only dimmed',
    popupTreatment.includes('steamowned-dim') && !popupTreatment.includes('steamowned-hide'), popupTreatment.join());

  // [title, end of the path above it, label]
  for (const [title, crumb, want] of [
    ['ELDEN RING', 'ELDEN RING', 'Owned on Steam'],
    ['Stray - Steam Game', 'Stray', 'Owned on Steam'],
    ['Stray - Паровая игра', 'Stray', 'Owned on Steam'],
    ['Borderlands 4 Super Deluxe Edition', 'Super Deluxe Edition', 'Base game owned'],
    ['Stray - Steam Game', null, undefined], // without the path a missing badge, not a wrong one
  ]) {
    document.body.textContent = '';
    const heading = el('h1', { class: 'product-name' }, title);
    let after;
    heading.insertAdjacentElement = (_where, node) => { after = node; };
    fillPage([...(crumb ? [el('li', { class: 'active breadcrumb-item' }, crumb)] : []), heading]);
    global.location.pathname = '/en/game/x';
    M.scan();
    check(`Fanatical title "${title}", path "${crumb}": ${want || 'no badge'}`, after?.textContent.trim() === want, after?.textContent);
  }
}

// --- Green Man Gaming's real markup -------------------------------------------
//
// Copied from the live site in December 2026.
{
  installGlobals({ hostname: 'www.greenmangaming.com' });
  const M = loadUserscript(EXPORTS);

  for (const [href, want, why] of [
    ['/games/elden-ring-pc/',                               true,  'game page'],
    ['/de/games/elden-ring-pc/',                            true,  'game page in German'],
    ['https://www.greenmangaming.com/games/elden-ring-pc/', true,  'game page with the full address'],
    ['/publisher-sale/arc-games/',                          false, 'publisher sale'],
    ['https://bundles.greenmangaming.com/bundles/tons-of-guns-bundle/', false, 'bundle'],
    ['/all-games/on-sale/',                                 false, 'the catalogue'],
  ]) {
    check(`Green Man Gaming card ${want ? 'kept  ' : 'reject'} ${href}`, M.isProductCard(el('a', { href })) === want, why);
  }

  const tile = (href, alt) => el('div', { class: 'col-xs-12 col-sm-4 module' },
    el('div', { 'ng-controller': 'GameViewController' }, el('a', { href }, el('img', alt ? { alt } : {})), el('div', { class: 'prod-info' })));
  const promo = (href, alt) => el('div', { class: 'col-xs-12 col-sm-4 module' }, el('a', { href }, el('img', { alt })));
  const result = (href, name) => el('div', { class: 'module' }, el('a', { href }, el('img', { class: 'search-main-image', alt: name })),
    el('div', { class: 'prod-info' }, el('p', { class: 'prod-name' }, name)));
  const related = (href, name) => el('div', { class: 'col-xs-12 module' },
    el('div', { class: 'image-content' }, el('a', { href }, el('img', { class: 'img-full', alt: 'Image' }))),
    el('div', { class: 'prod-info' }, el('a', { href }, el('h3', { class: 'prod-name notranslate' }, name))));
  const banner = (href, name) => el('div', { class: 'product-block with-drm-buttons' }, el('a', { href }),
    el('div', { class: 'col-xs-12 game-info' }, el('h2', { class: 'prod-name notranslate' }, el('a', { href }, name))));
  const row = (href, name) => el('li', {}, el('a', { href },
    el('div', { class: 'col-xs-8 item-discount' }, el('img', { alt: '' }), el('p', { class: 'prod-name notranslate' }, name))));
  /** Puts a card inside elements with these classes. */
  const inside = (card, ...classes) => { classes.reduce((inner, cls) => el('div', { class: cls }, inner), card); return card; };

  const inGrid = tile('/games/stray-pc/', 'Stray');
  const inCarousel = inside(tile('/games/stray-pc/', 'Stray'), 'owl-item', 'mini-carousel');
  const early = tile('/games/hades-pc/');
  const bigPicture = inside(banner('/games/hades-pc/', 'Hades'), 'item', 'whirligig-carousel-container');
  const ranked = inside(row('/games/hades-pc/', 'Hades'), 'row list-products');
  const alsoLike = inside(related('/games/stray-pc/', 'Stray'), 'item', 'owl-carousel');
  const CARDS = [
    [true,  'badges a tile',                                   inGrid],
    [true,  'badges a tile in a carousel',                     inCarousel],
    [true,  'badges a search result',                          result('/games/stray-pc/', 'Stray')],
    [true,  'badges a big picture',                            bigPicture],
    [true,  'badges a bestseller',                             ranked],
    [true,  'badges a related game',                           alsoLike],
    [false, 'does not go by the picture of a related game',    related('/games/noita-pc/', 'Noita')],
    [false, 'ignores a sale with the name of a game',          promo('/publisher-sale/stray/', 'Stray')],
    [false, 'ignores a bundle with the name of a game',        promo('https://bundles.greenmangaming.com/bundles/stray/', 'Stray')],
    [true,  'badges a game that shares its name',              result('/games/resident-evil-4-pc/', 'Resident Evil 4')],
    [false, 'ignores the older one, with a year in its address', result('/games/resident-evil-4-2005-pc/', 'Resident Evil 4')],
    [true,  'finds that year on Steam',                        result('/games/alone-in-the-dark-2008-pc/', 'Alone in the Dark')],
    [true,  'and does not write it twice',                     result('/games/wrc-2027-pc/', 'WRC 2027')],
    [false, 'waits for a tile to get its name',                early],
  ];
  const library = ['Stray', 'Hades', 'Image', 'Resident Evil 4', 'Alone in the Dark (2008)', 'WRC 2027', 'Borderlands 4'];
  M.state.index = M.buildIndex({ games: library.map((name, i) => [i + 1, name]) });
  M.state.settings.ownedDisplay = 'hidden';
  const treatment = node => { const added = []; node.classList.add = name => added.push(name); return added; };
  const gridTreatment = treatment(inGrid);
  const carouselTreatments = [inCarousel, bigPicture, alsoLike].map(treatment);
  fillPage(CARDS.map(([, , card]) => pageTop(card)));

  M.scan();
  const badged = card => Boolean(card.querySelector('.steamowned-badge'));
  for (const [want, name, card] of CARDS) check(`Green Man Gaming ${name}`, badged(card) === want);
  const count = () => `${M.state.stats.owned}/${M.state.stats.seen}`;
  check('Green Man Gaming only games are counted', count() === '9/11', count());
  for (const [card, place] of [[inGrid, '[ng-controller]'], [alsoLike, '.image-content'], [ranked, '.item-discount'], [bigPicture, '.game-info']]) {
    check(`Green Man Gaming badges sit in ${place}`, badged(card.querySelector(place)));
  }
  check('Green Man Gaming hides a tile in a list', gridTreatment.includes('steamowned-hide'), gridTreatment.join());
  check('Green Man Gaming dims a game in a carousel instead, it would leave a hole',
    carouselTreatments.every(t => t.includes('steamowned-dim') && !t.includes('steamowned-hide')), carouselTreatments.join(' | '));

  early.querySelector('img').setAttribute('alt', 'Hades');
  const copy = inside(tile('/games/stray-pc/', 'Stray'), 'owl-item cloned', 'mini-carousel');
  const searched = result('/games/stray-pc/', 'Stray');
  fillPage([pageTop(copy), el('div', { id: 'algolia-search-modal' }, searched)]);
  M.scan();
  check('Green Man Gaming badges that tile once it has its name', badged(early));
  check('Green Man Gaming badges the copy a carousel makes of a tile', badged(copy));
  check('Green Man Gaming badges a result in the search window', badged(searched));
  check('and counts neither, the window keeps its results after it has closed', count() === '10/12', count());

  // The title is on the page twice, and the window's width decides which one you see.
  for (const [title, path, want, total] of [
    ['Stray', '/games/stray-pc/', 'Owned on Steam', '1/1'],
    ['Borderlands 4 Super Deluxe Edition', '/de/games/borderlands-4-super-deluxe-edition-pc/', 'Base game owned', '1/1'],
    ['Resident Evil 4', '/games/resident-evil-4-2005-pc/', '', '0/1'],
    ['Stray', '/publisher-sale/stray/', '', '0/0'], // not the page of a game
  ]) {
    document.body.textContent = '';
    fillPage(['hidden-lg hidden-xs', 'visible-lg visible-xs'].map(cls => {
      const heading = el('h1', { class: 'notranslate' }, title);
      const section = el('section', { id: 'pdp-title' }, heading);
      heading.insertAdjacentElement = (_where, node) => section.appendChild(node);
      return el('div', { class: cls }, section);
    }));
    global.location.pathname = path;
    M.scan();
    const labels = query(document.body, '.steamowned-badge').map(b => b.textContent.trim()).join();
    check(`Green Man Gaming title "${title}" at ${path}: ${want || 'no badge'}`, labels === (want && `${want},${want}`), labels);
    check(`  and the count is ${total}`, count() === total, count());
  }
}

// --- Nothing may touch the page before React has taken it over ----------------
//
// Badging server-rendered cards too early makes React throw the page away and
// redraw it. The page still ends up badged, so only the console shows it.
{
  installGlobals();
  let started = false;
  global.GM_addStyle = () => { started = true; }; // the first thing init() does
  global.document.readyState = 'interactive';
  const queued = {};
  global.window = {
    addEventListener: (type, fn) => { queued[type] = fn; },
    requestIdleCallback: fn => { queued.idle = fn; },
  };
  vm.runInThisContext(fs.readFileSync(SCRIPT, 'utf8'));

  check('startup waits for the page to load', !started && Boolean(queued.load) && !queued.idle);
  if (queued.load) queued.load();
  check('and then for an idle moment', !started && Boolean(queued.idle));
  delete global.window;
}

// --- Bug reports are filled in for the user ----------------------------------
//
// A report that depends on someone hand-copying a table out of a panel is a
// report that never arrives. The link carries the diagnostics.
{
  installGlobals();
  const M = loadUserscript(EXPORTS);

  M.state.test = {
    probes: [
      { key: 'root', label: 'steamcommunity.com', ok: true, status: 200, note: 'signed in' },
      { key: 'feed', label: '  games page', ok: true, status: 200, note: 'markup not recognised',
        hints: { length: 15835025, title: 'Steam Community :: Games', markers: [], bigVars: ['g_rgProfileData'] } },
    ],
    byKey: {},
    verdict: { level: 'warn', report: true, text: 'markup is not one this parser knows' },
  };
  M.state.test.byKey.feed = M.state.test.probes[1];

  const url = M.issueUrl('Connection test failed', M.reportBody());
  check('issue link points at this repository',
    url.startsWith('https://github.com/ibrahim-mousa/game-ownership-checker/issues/new?'));

  const body = new URL(url).searchParams.get('body');
  check('report carries the script version', body.includes('3.1.0') || /Script version/.test(body));
  check('report carries the probe results', body.includes('steamcommunity.com: ok (200)'));
  check('report carries the page structure', body.includes('15835025'));

  // GitHub URLs are not unbounded, and the page-structure block can be huge.
  M.state.test.probes[1].hints.title = 'x'.repeat(20000);
  const capped = new URL(M.issueUrl('t', M.reportBody())).searchParams.get('body');
  check('an oversized report is capped rather than producing a broken URL',
    capped.length === 4000, `body was ${capped.length}`);
}

// --- The owned counter must describe the page, not accumulate ----------------
//
// Humble rebuilds its cards on window resize, so React hands back brand-new
// elements with none of our data- markers. An accumulating total counted the
// same games again on every resize: the panel climbed 2 -> 4 -> 8 while the
// page still showed exactly two badges.
{
  installGlobals();
  const M = loadUserscript(EXPORTS);

  // Stand in for the live DOM: however many badges/products currently exist.
  let badges = 2;
  let products = 6;
  global.document.querySelectorAll = sel => {
    if (sel.startsWith('.steamowned-badge')) return new Array(badges).fill(null);
    if (sel === '[data-steamowned-product="1"]') return new Array(products).fill(null);
    return [];
  };

  M.refreshStats();
  check('counts what is on the page', M.state.stats.owned === 2 && M.state.stats.seen === 6,
    `${M.state.stats.owned}/${M.state.stats.seen}`);

  // A resize: same page, same two badges, recounted.
  M.refreshStats();
  M.refreshStats();
  M.refreshStats();
  check('repeated scans do not inflate the count',
    M.state.stats.owned === 2, `owned climbed to ${M.state.stats.owned}`);

  // Now the page genuinely changes (pagination, infinite scroll).
  badges = 5;
  products = 20;
  M.refreshStats();
  check('a real change is reflected',
    M.state.stats.owned === 5 && M.state.stats.seen === 20,
    `${M.state.stats.owned}/${M.state.stats.seen}`);

  // And back down, which an accumulating counter could never do.
  badges = 1;
  products = 3;
  M.refreshStats();
  check('the count can go down as well as up',
    M.state.stats.owned === 1, `owned was ${M.state.stats.owned}`);
}

// --- The panel follows the state ----------------------------------------------
//
// Nothing else draws it: the rest of the script calls setState(), and the panel
// redraws itself. A plain `state.x = ...` would leave the old value on screen.
{
  installGlobals();
  const M = loadUserscript(EXPORTS);
  let badges = 3;
  global.document.querySelectorAll = sel =>
    sel.startsWith('.steamowned-badge') ? Array.from({ length: badges }, () => mkNode('div')) : [];
  const label = () => M.els.launcherLabel.textContent;

  M.mountUI();
  M.setState({ record: { games: [], syncedAt: 0 }, index: M.buildIndex({ games: [] }) });
  check('changing the state redraws the panel', /Steam connected/.test(M.els.panel.textContent));
  M.scan();
  check('the button counts the owned games on the page', label() === '3 owned here', label());

  // Redrawing changes the page, which starts another scan. That one has to stop.
  const drawn = M.els.panel.children[0];
  M.scan();
  check('a scan that finds nothing new does not redraw', M.els.panel.children[0] === drawn);

  // Humble changes pages without a reload, and pages like /about have no games.
  badges = 0;
  M.rescanAll();
  check('the button forgets the previous page', label() === 'Steam library', label());

  check('the state is only changed through setState()',
    !/\bstate(\.\w+)+ = /.test(fs.readFileSync(SCRIPT, 'utf8')));
}

// --- Update notice ------------------------------------------------------------
{
  installGlobals();
  const M = loadUserscript(EXPORTS);

  check('compares versions numerically, not as strings',
    M.compareVersions('3.9.0', '3.10.0') === -1, '3.10.0 must be newer than 3.9.0');
  check('equal versions compare equal', M.compareVersions('3.3.0', '3.3.0') === 0);
  check('older is older', M.compareVersions('3.2.1', '3.3.0') === -1);
  check('newer is newer', M.compareVersions('4.0.0', '3.9.9') === 1);
  check('missing segments count as zero', M.compareVersions('3.3', '3.3.0') === 0);

  check('no notice before a check has run', !M.updateAvailable());

  M.state.latestVersion = '99.0.0';
  check('notice shows when a newer version exists', M.updateAvailable());

  M.state.latestVersion = '0.0.1';
  check('no notice for an older remote version', !M.updateAvailable());

  M.state.latestVersion = '3.3.0';
  check('no notice when already current', !M.updateAvailable());
}

// --- Owned-card display modes -------------------------------------------------
//
// The load-bearing rule: "Hidden" only hides a CERTAIN match. An uncertain one
// means "you own some version of this" — hiding it would silently remove a game
// you might not actually own, with nothing left on the page to notice. Those
// are dimmed instead.
{
  installGlobals();
  const M = loadUserscript(EXPORTS);

  const certain = { tier: 'exact', certain: true };
  const inferred = { tier: 'edition', certain: false };

  M.state.settings.ownedDisplay = 'normal';
  check('normal leaves certain matches alone', M.displayClassFor(certain) === null);
  check('normal leaves uncertain matches alone', M.displayClassFor(inferred) === null);

  M.state.settings.ownedDisplay = 'dimmed';
  check('dimmed dims a certain match', M.displayClassFor(certain) === 'steamowned-dim');
  check('dimmed dims an uncertain match too', M.displayClassFor(inferred) === 'steamowned-dim');

  M.state.settings.ownedDisplay = 'hidden';
  check('hidden hides a certain match', M.displayClassFor(certain) === 'steamowned-hide');
  check('hidden DIMS an uncertain match rather than hiding it',
    M.displayClassFor(inferred) === 'steamowned-dim',
    `got ${M.displayClassFor(inferred)} — an unowned game would vanish silently`);

  check('hidden dims a card that would leave a hole behind',
    M.displayClassFor(certain, true) === 'steamowned-dim');

  // An appid match is the most certain kind there is.
  check('hidden hides an appid match',
    M.displayClassFor({ tier: 'appid', certain: true }) === 'steamowned-hide');

  check('three modes are offered, not two toggles', M.DISPLAY_MODES.length === 3);
}

// --- Settings persistence -----------------------------------------------------
{
  installGlobals();
  const M = loadUserscript(EXPORTS);

  // A corrupt or hand-edited value must not leave the page in an unknown state.
  global.localStorage.getItem = () => '{"ownedDisplay":"banana"}';
  M.loadSettings().then(settings => {
    check('an unknown mode falls back to normal', settings.ownedDisplay === 'normal',
      settings.ownedDisplay);
  });

  global.localStorage.getItem = () => 'not json at all';
  M.loadSettings().then(settings => {
    check('unparseable settings fall back to normal', settings.ownedDisplay === 'normal');
  });

  global.localStorage.getItem = () => '{"ownedDisplay":"hidden"}';
  M.loadSettings().then(settings => {
    check('a valid saved mode is restored', settings.ownedDisplay === 'hidden');
  });
}

// --- Connection-test verdicts ------------------------------------------------
//
// The trap these guard against: Steam answers 200 with a login page when signed
// out, so status codes alone look healthy while nothing actually works.
{
  installGlobals();
  const M = loadUserscript(EXPORTS);
  const dead = { ok: false, status: 0 };
  const fine = { ok: true, status: 200 };
  const rootIn = { ok: true, status: 200, steamId: '76561198000000001' };
  const rootOut = { ok: true, status: 200, steamId: null };
  const feedOk = { ok: true, status: 200, gamesFound: 5, token: 'jwt.token' };
  const feedNoToken = { ok: true, status: 200, gamesFound: 5, token: null };
  const apiOk = { ok: true, status: 200, gamesFound: 3707 };
  const apiFailed = { ok: false, status: 0, gamesFound: null };
  const feedUnparsed = { ok: true, status: 200, gamesFound: null };
  const storeIn = { ok: true, status: 200, ownedCount: 1284 };
  const storeOut = { ok: true, status: 200, ownedCount: 0 };

  check('everything dead -> blames the userscript manager',
    /userscript manager|site-access/i.test(
      M.interpretProbes({ root: dead, deep: dead, redirect: dead, feed: dead, store: dead }).text));

  check('host dead but store fine -> blames the network',
    /DNS|ISP|VPN|firewall/i.test(
      M.interpretProbes({ root: dead, deep: dead, redirect: dead, feed: dead, store: fine }).text));

  check('root fine but deep path dead -> blames URL filtering',
    /filtering by URL|content blocker/i.test(
      M.interpretProbes({ root: fine, deep: dead, redirect: dead, feed: dead, store: fine }).text));

  // All 200s, zero owned games: healthy-looking and completely broken.
  check('all 200s but no g_steamID -> names the cookie problem, not the network',
    /SIGNED OUT|cookies/i.test(
      M.interpretProbes({ root: rootOut, deep: fine, redirect: fine, feed: fine, store: storeOut }).text));

  // Regression: a signed-out STORE must not override a signed-in COMMUNITY.
  // They use separate cookies, and only the community session matters.
  check('signed-in community outranks a signed-out store',
    !/SIGNED OUT/.test(
      M.interpretProbes({ root: rootIn, deep: fine, redirect: fine, feed: feedOk, api: apiOk, store: storeOut }).text));

  check('signed-out store is reported as harmless, not fatal',
    M.interpretProbes({ root: rootIn, deep: fine, redirect: fine, feed: feedOk, api: apiOk, store: storeOut }).level === 'ok');

  check('markup failure is not blamed on the user',
    /Nothing is wrong with your setup/i.test(
      M.interpretProbes({ root: rootIn, deep: fine, redirect: fine, feed: feedUnparsed, store: storeIn }).text));

  check('signed in but markup unrecognised -> calls it a parser fix',
    /markup|parser/i.test(
      M.interpretProbes({ root: rootIn, deep: fine, redirect: fine, feed: feedUnparsed, store: storeIn }).text));

  check('signed in with the API answering -> ok',
    M.interpretProbes({ root: rootIn, deep: fine, redirect: fine, feed: feedOk, api: apiOk, xml: dead, store: storeIn }).level === 'ok');

  // The headline number must be the API's, not the page's. Page parsing finds
  // only the small "recently played" list, and reporting 5 for a 3707-game
  // library is exactly the confusion this guards against.
  check('ok verdict reports the API count, not the page count',
    /3707/.test(
      M.interpretProbes({ root: rootIn, deep: fine, redirect: fine, feed: feedOk, api: apiOk, xml: dead, store: storeIn }).text)
    && !/\b5 games\b/.test(
      M.interpretProbes({ root: rootIn, deep: fine, redirect: fine, feed: feedOk, api: apiOk, xml: dead, store: storeIn }).text));

  check('page parsing finding fewer than the API is called expected, not an error',
    /expected/i.test(
      M.interpretProbes({ root: rootIn, deep: fine, redirect: fine, feed: feedOk, api: apiOk, xml: dead, store: storeIn }).text));

  check('token found but API failing -> points at the new @connect entry',
    /@connect|api\.steampowered/i.test(
      M.interpretProbes({ root: rootIn, deep: fine, redirect: fine, feed: feedOk, api: apiFailed, xml: dead, store: storeIn }).text));

  check('no token -> warns that page parsing may be incomplete',
    /incomplete/i.test(
      M.interpretProbes({ root: rootIn, deep: fine, redirect: fine, feed: feedNoToken, xml: dead, store: storeIn }).text));

  const feedComplete = M.annotateProbe({ key: 'feed', ok: true, status: 200,
    raw: { responseText: gamesPage([{ appid: 570, name: 'Dota 2' }]) } });
  check('no token, but the whole library is on the page -> ok',
    M.interpretProbes({ root: rootIn, deep: fine, redirect: fine, feed: feedComplete, xml: dead, store: storeIn }).level === 'ok'
    && !/token/i.test(feedComplete.note), feedComplete.note);
}

// --- Font rules must be ones the browser accepts ------------------------------
//
// "inherit" cannot be part of a font shorthand. Browsers silently drop such a
// rule, which left the panel's buttons at whatever size the store page uses.
check('no font shorthand mixes in "inherit"',
  !/font:[^;}]+\sinherit/.test(fs.readFileSync(SCRIPT, 'utf8')));

// --- "You are not signed in" comes with a link to sign in ---------------------
//
// It has to be steamcommunity.com: that is the session the library is read
// from, and Steam's store keeps a separate one.
async function checkSignInLink() {
  const LOGIN = 'https://steamcommunity.com/login/home/';
  // Signed out, Steam answers 200 with its login page.
  const signedOut = opts => setTimeout(() => opts.onload({
    status: 200, responseText: '', finalUrl: LOGIN + '?goto=%2Fmy%2Fgames%3Ftab%3Dall' }), 0);
  const library = { games: [], syncedAt: 0 };

  const CASES = [
    [true,  'before connecting',             signedOut, null],
    [true,  'when already connected',        signedOut, library],
    [false, 'not when Steam is unreachable', undefined, library],
  ];
  for (const [want, name, xhr, record] of CASES) {
    installGlobals({ xhr });
    const M = loadUserscript(EXPORTS);
    M.state.record = record;
    M.mountUI();
    await M.refresh({ silent: true });

    const alert = find(M.els.panel, n => n.className === 'steamowned-alert');
    const link = alert && find(alert, n => n.attrs.href === LOGIN && n.attrs.target === '_blank');
    check(`sign-in link in the error, ${name}`, Boolean(alert) && Boolean(link) === want);
  }
}

// --- Refresh library, end to end ---------------------------------------------
//
// A refresh overwrites the saved library, so a page it cannot read has to leave
// that library alone.
async function checkRefresh() {
  const CASES = [
    ['refresh reads the library off the page, without a token', [{ appid: 570, name: 'Dota 2' }], 'Dota 2'],
    ['a refresh that finds no library keeps the saved one', [], 'Saved'],
  ];
  for (const [name, games, want] of CASES) {
    installGlobals({ xhr: opts => setTimeout(() => opts.onload({
      status: 200, finalUrl: opts.url, responseText: opts.url.includes('/games') ? gamesPage(games) : '' }), 0) });
    const M = loadUserscript(EXPORTS);
    M.state.record = { games: [[1, 'Saved']], syncedAt: 0 };
    M.mountUI();
    await M.refresh({ silent: true });
    check(name, M.state.record.games[0][1] === want && Boolean(M.state.error) === (want === 'Saved'),
      JSON.stringify(M.state.error));
  }
}

// --- A refresh that fails opens the panel again -------------------------------
//
// You may have closed it while waiting. A refresh that runs by itself, like the
// daily one, must never pop the panel open.
async function checkFailureOpensPanel() {
  const click = M => dispatchClick(find(M.els.panel, n => n._text === 'Connect Steam'));
  const CASES = [
    ['a failed refresh you started opens the panel again', click, true],
    ['a failed refresh that started by itself does not', M => M.refresh({ silent: true }), false],
  ];
  for (const [name, start, want] of CASES) {
    installGlobals(); // every request fails
    const M = loadUserscript(EXPORTS);
    M.mountUI();
    M.openPanel();
    start(M);
    dispatchClick(global.document.body);
    const closed = M.els.panel.hidden;
    while (M.state.syncing) await new Promise(r => setTimeout(r, 1));
    await new Promise(r => setTimeout(r, 1));
    check(name, closed && Boolean(M.state.error) && !M.els.panel.hidden === want);
  }
}

// --- The test runs to completion and renders its results ---------------------
(async () => {
  await checkSignInLink();
  await checkRefresh();
  await checkFailureOpensPanel();

  installGlobals();
  const M = loadUserscript(EXPORTS);
  M.mountUI();
  M.openPanel();

  const result = await M.runConnectionTest();
  check('connection test resolves with every probe',
    Boolean(result && result.probes && result.probes.length === 6));
  check('blocked probes are reported as status 0',
    result.probes.every(p => p.status === 0));
  check('results are rendered into the panel',
    /steamcommunity\.com/.test(M.els.panel.textContent));
  check('panel is still open after the test finishes', !M.els.panel.hidden);

  const total = passed + failures.length;
  console.log(`\n${passed}/${total} passed`);
  if (failures.length) {
    console.log('\nFailures:');
    for (const f of failures) console.log(`  ${f.name}${f.detail ? ' — ' + f.detail : ''}`);
    process.exit(1);
  }
})();
