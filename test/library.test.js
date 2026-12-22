/*
 * Library download tests — run with:  node test/library.test.js
 *
 * The file is only useful if it is complete and true, so most of these check
 * what must not happen: a game left out without a word, a key called unused
 * when it is gone, or a key ending up anywhere but in the file.
 */

'use strict';

process.env.TZ = 'America/Los_Angeles'; // dates must come out in local time, not in UTC

const { loadUserscript } = require('./load');
const { installGlobals, dispatchClick, find, mkNode } = require('./dom-stub');

let passed = 0;
const failures = [];

function check(name, ok, detail) {
  if (ok) { passed++; console.log(`  ok    ${name}`); }
  else { failures.push({ name, detail }); console.log(`  FAIL  ${name}${detail ? ' — ' + detail : ''}`); }
}

const EXPORTS = ['state', 'setState', 'els', 'mountUI', 'openPanel', 'buildIndex',
                 'downloadLibrary', 'readLibrary', 'libraryCsv'];
const LIBRARY = 'https://www.humblebundle.com/home/library';

// The script waits between requests; the tests do not. Timers run in the order they are
// due, and the clock jumps along. A browser turns a delay that is far below zero into
// days, so that has to fail here too.
let clock = 0;
const timers = [];
global.setTimeout = (fn, ms) => {
  if (!(ms >= 0 && ms <= 60000)) throw new Error(`setTimeout with ${ms} ms`);
  timers.push({ fn, due: clock + ms });
  return setImmediate(() => {
    const next = timers.sort((a, b) => a.due - b.due).shift();
    clock = Math.max(clock, next.due);
    next.fn();
  });
};

const logged = [];
console.warn = (...args) => logged.push(args.join(' '));

/** A game with one key, in the shape Humble sends it. */
const game = (id, title, key = {}) => ({
  id, title, subTitle: 'Some Bundle', itemType: 'content-entitlement',
  entitlements: {
    keys: [{ title, type: 'steam', redeemable: true, redemptionData: { keyFormatted: null }, ...key }],
    downloads: [],
  },
});
const revealed = code => ({ redemptionData: { keyFormatted: code }, redeemedAt: '2026-01-01T00:00:00.000Z' });

// --- What each row says --------------------------------------------------------
{
  installGlobals();
  const M = loadUserscript(EXPORTS);
  const index = M.buildIndex({ games: [[1, 'Terraria'], [2, 'Borderlands 2']], ownedAppIds: [] });
  const lines = (items, idx = null) => M.libraryCsv(items, idx).split('\r\n').slice(1, -1);
  const cells = (item, idx) => lines([item], idx)[0].split(',');

  check('a whole file',
    M.libraryCsv([game('a1', 'Terraria', revealed('AAAAA-BBBBB-CCCCC')), game('a2', 'Say "Hi", Pokémon')], index) ===
      'Game,Bundle,Platform,Status,Key,Expires,Already on Steam,Link\r\n' +
      'Terraria,Some Bundle,steam,Revealed,AAAAA-BBBBB-CCCCC,,Yes,' + LIBRARY + '/content/a1\r\n' +
      '"Say ""Hi"", Pokémon",Some Bundle,steam,Not revealed,,,No,' + LIBRARY + '/content/a2\r\n',
    M.libraryCsv([game('a1', 'Terraria', revealed('AAAAA-BBBBB-CCCCC')), game('a2', 'Say "Hi", Pokémon')], index));

  const STATUS = [
    [{},                                                       'Not revealed'],
    [revealed('AAAAA-BBBBB-CCCCC'),                            'Revealed'],
    [{ redeemedAt: '2026-01-01T00:00:00.000Z' },               'Redeemed'], // to a linked Epic account
    [{ expired: true, redeemable: false },                     'Expired'],
    [{ ...revealed('AAAAA-BBBBB-CCCCC'), expired: true },      'Revealed'], // the key is still yours
    [{ giftStatus: 'gifted' },                                 'Gifted'],
    [{ preOrdered: true, redeemable: false },                  'Preorder'],
    [{ outOfStock: true, redeemable: false },                  'Out of stock'],
    [{ redeemable: false },                                    'Not available'],
  ];
  for (const [key, want] of STATUS) {
    const got = cells(game('a', 'A', key))[3];
    check(`status: ${want}`, got === want, `${JSON.stringify(key)} gave ${got}`);
  }

  const expires = key => cells(game('a', 'A', key))[5];
  check('a plain expiry date is kept', expires({ unavailableAfter: '2027-06-30' }) === '2027-06-30');
  check('an exact moment becomes the local date', expires({ unavailableAfter: '2027-03-03T05:00:00.000Z' }) === '2027-03-02',
    expires({ unavailableAfter: '2027-03-03T05:00:00.000Z' }));
  check('a revealed key has no expiry date', expires({ ...revealed('A-B-C'), unavailableAfter: '2027-06-30' }) === '');

  check('own the game: Yes', cells(game('a', 'Terraria'), index)[6] === 'Yes');
  check('own another edition: Base game', cells(game('a', 'Borderlands 2 Game of the Year Edition'), index)[6] === 'Base game');
  check('Steam not connected: blank, not No', cells(game('a', 'Terraria'), null)[6] === '');

  for (const title of ['=1+1', '+Plus', '-KLAUS-', '@home']) {
    check(`no formula from a title: ${title}`, cells(game('a', title))[0] === `'${title}`);
  }

  check('an expired key has no link', cells(game('a', 'A', { expired: true, redeemable: false }))[7] === '');

  const pack = game('p', 'Mega Pack');
  pack.entitlements.keys = [{ ...pack.entitlements.keys[0], title: 'Part One' }, { ...pack.entitlements.keys[0], title: 'Part Two' }];
  check('every key of a pack gets a row of its own',
    lines([pack]).map(l => l.split(',')[0]).join() === 'Part One,Part Two', lines([pack]).join(' / '));

  const book = { id: 'b', title: 'A Book', subTitle: 'Book Bundle', entitlements: { downloads: [
    { redeemable: true, downloads: [{ platform: 'ebook' }, { platform: 'audio' }, { platform: 'ebook' }] }] } };
  check('a book is a download', lines([book])[0] === `A Book,Book Bundle,"ebook, audio",Download,,,,${LIBRARY}/content/b`, lines([book])[0]);

  const both = game('c', 'Both');
  both.entitlements.downloads = book.entitlements.downloads;
  check('a key and a download are two rows', lines([both]).map(l => /Not revealed|Download/.exec(l)[0]).join() === 'Not revealed,Download');

  const month = { id: 'm', title: 'May 2025 Humble Choice', subTitle: null, itemType: 'entitlement-group', entitlements: { keys: [], downloads: [] } };
  check('a whole month is listed with its own link', lines([month])[0] === `May 2025 Humble Choice,,,See link,,,,${LIBRARY}/group/m`, lines([month])[0]);
}

/** The items on page `n` with `limit` items per page. */
const cut = (items, n, limit) => ({
  results: items.slice((n - 1) * limit, n * limit),
  pagination: { page: n, totalPages: Math.ceil(items.length / limit), totalDocs: items.length },
});

/**
 * Humble's library page. When the page number in the address changes, it asks the
 * server for that page of its list, and like the real one it sends the list it shows
 * along. It replaces itself with an error if the server refuses.
 *
 * `server` answers a request with a list, or with the lines of an answer.
 */
function openLibrary(items, { url = LIBRARY, listed = true, server = cut } = {}) {
  const document = installGlobals();
  global.location = new URL(url);
  const page = { asked: [], times: [], sent: [], crashed: false, file: null, name: null };
  const number = () => Number(location.searchParams.get('page')) || 1;
  let shown = cut(items, number(), 50);

  page.fetch = global.fetch = async (to, options) => {
    if (to !== '/home/library') return new Response('');
    const [n, limit] = ['page', 'limit'].map(name => Number(options.body.get(`_1_${name}`)));
    page.asked.push(`${n}x${limit}`);
    page.times.push(clock);
    page.sent.push({ to, ...options });
    const list = server(items, n, limit, options.body.get('_1_sort'));
    const lines = typeof list === 'string' ? list : '1:' + JSON.stringify({ ...list, success: true });
    return new Response(`0:{"a":"$@1","b":"some-build"}\n${lines}\n`, { status: lines === FAILED ? 500 : 200 });
  };
  const load = async n => {
    fetch('/ping'); // the page sends other things too
    fetch('/track', { method: 'POST', body: new FormData() });
    const form = new FormData();
    const fields = { requestId: 1, query: 'g', sort: 'mostRecent', cursor: 50 * n, page: n, limit: 50, 'platform[]': 'steam' };
    for (const [name, value] of Object.entries(fields)) form.append(`_1_${name}`, value);
    form.append('0', JSON.stringify([shown, '$K1']));
    const answer = await fetch('/home/library', { method: 'POST', headers: { 'Next-Action': 'abc123' }, body: form });
    if (answer.ok) shown = cut(items, n, 50);
    else page.crashed = true;
  };

  global.history = { replaceState(_state, _title, href) {
    const before = number();
    global.location = new URL(href);
    if (listed && number() !== before) load(number());
  } };
  document.createElement = tag => Object.assign(mkNode(tag), { click() { page.name = this.download; } });
  URL.createObjectURL = blob => { page.file = blob; return 'blob:test'; };
  return page;
}

const some = n => Array.from({ length: n }, (_, i) => game(`g${i}`, `Game ${i}`));
const MANY = some(3100); // 4 big pages, or 62 of Humble's own
const FAILED = '1:E{"digest":"3421655445"}'; // all Humble says when something breaks on its side
const spaced = page => page.times.every((at, i, all) => !i || at - all[i - 1] >= 1000);
const inOrder = (got, items) => got.length === items.length && got.every((item, i) => item.id === items[i].id);

async function read(page, onProgress = () => {}) {
  const M = loadUserscript(EXPORTS);
  let result;
  try { result = { message: 'no error', ...await M.readLibrary(onProgress) }; }
  catch (err) { result = { message: err.message, items: [] }; }
  while (timers.length) await new Promise(setImmediate);
  return { page, ...result };
}

// --- Reading the list ------------------------------------------------------------
async function checkReading() {
  const progress = [];
  let r = await read(openLibrary(MANY), ({ page, pages }) => progress.push(`${page}/${pages}`));
  check('a big library is read completely and in order', inOrder(r.items, MANY), `${r.message}, ${r.items.length} items`);
  check('... with a few big requests', r.page.asked.join() === '2x50,1x50,1x800,2x800,3x800,4x800', r.page.asked.join());
  check('... never two within a second', spaced(r.page), r.page.times.join());
  check('... and says how far it is', progress.join() === '1/1,2/4,3/4,4/4', progress.join());
  check('Humble\'s page is back where it was', location.href === LIBRARY && global.fetch === r.page.fetch, location.href);

  // Humble ignores the fields if their order changes, and refuses a request that has a big list in it.
  const [own, , ...ours] = r.page.sent;
  const names = request => [...request.body.keys()].join();
  const changed = request => [...request.body].filter(([name, value]) => value !== own.body.get(name)).map(([name]) => name);
  check('it repeats the page\'s own request', ours.every(q => q.to === own.to && q.method === 'POST' && q.headers === own.headers && names(q) === names(own)));
  check('... with other numbers and nothing else', ours.every(q => changed(q).every(name => /^_1_(page|limit|cursor)$/.test(name))), changed(ours[1]).join());
  check('... which skip what was read already', ours.map(q => q.body.get('_1_cursor')).join() === '0,800,1600,2400', ours.map(q => q.body.get('_1_cursor')).join());

  for (const start of [`${LIBRARY}?page=2`, `${LIBRARY}?page=4&sort=aToZ`]) {
    r = await read(openLibrary(MANY, { url: start }));
    check(`from ${start.split('?')[1]}: everything, and back again`, inOrder(r.items, MANY) && location.href === start, `${r.message} ${location.href}`);
  }

  // React writes some things differently, and puts a long text in front of the list, without a line break.
  const long = '<p>How to: '.repeat(200);
  const twins = [game('a', '$$5 Game', { redeemedAt: '$undefined', unavailableAfter: '$D2027-06-30T12:00:00.000Z', instructionsHtml: '$2' }), game('b', 'B')];
  twins[1].entitlements = '$1:results:0:entitlements';
  r = await read(openLibrary(twins, { server: (...request) => `2:T${long.length.toString(16)},${long}1:${JSON.stringify(cut(...request))}` }));
  const [first, second] = r.items;
  const [key] = first?.entitlements.keys ?? [];
  check('React\'s notation is undone', first?.title === '$5 Game' && !('redeemedAt' in key) && key.unavailableAfter === '2027-06-30T12:00:00.000Z', r.message);
  check('... also where it says "the same as over there"', second?.title === 'B' && second.entitlements.keys?.[0].title === '$5 Game' && !('redeemedAt' in second.entitlements.keys[0]), JSON.stringify(second));

  // Where one page ends and the next begins, Humble can show an item twice and leave another one out.
  const without = i => (items, n, limit) => {
    const list = cut(items, n, limit);
    return { ...list, results: list.results.map(item => (item === items[i] ? items[i - 1] : item)) };
  };
  r = await read(openLibrary(MANY, { server: (items, n, limit, sort) => (sort === 'zToA' ? cut : without(800))(items, n, limit) }));
  check('a missing item is found in another order', new Set(r.items.map(i => i.id)).size === 3100 && r.page.asked.length === 10, `${r.items.length}, ${r.page.asked.join()}`);
  r = await read(openLibrary(MANY, { server: without(800) }));
  check('an item that never shows up is not kept quiet', r.items.length === 3099 && r.total === 3100, `${r.items.length} of ${r.total}`);
  r = await read(openLibrary(MANY, { server: (items, n, limit, sort) => (sort === 'zToA' ? FAILED : without(800)(items, n, limit)) }));
  check('a second round that fails does not lose the first', r.items.length === 3099 && r.total === 3100, `${r.message}, ${r.items.length}`);

  // What if Humble does not go along with it?
  r = await read(openLibrary(MANY, { server: (items, n, limit) => cut(items, n, Math.min(limit, 100)) }));
  check('Humble gives fewer at a time than asked: still everything', inOrder(r.items, MANY) && r.page.asked.length === 2 + 31, `${r.items.length} items, ${r.page.asked.length} requests`);
  r = await read(openLibrary(MANY, { server: (items, n, limit) => (limit > 100 ? FAILED : cut(items, n, limit)) }));
  check('Humble refuses that many: ask for half, until it does not', inOrder(r.items, MANY) && r.page.asked.slice(2, 7).join() === '1x800,1x400,1x200,1x100,2x100', r.page.asked.slice(0, 8).join());
  check('... and its page never notices', !r.page.crashed);
  check('... but the log says so', /did not send 800 items at a time: error 500/.test(logged.at(-3)), logged.at(-3));
  check('... nor is it asked faster', spaced(r.page), r.page.times.slice(0, 8).join());
  r = await read(openLibrary(MANY, { server: (items, n, limit) => (n === 3 && limit === 800 ? FAILED : cut(items, n, limit)) }));
  check('a refusal on the way: go on from there', inOrder(r.items, MANY) && r.page.asked.slice(4).join() === '3x800,5x400,6x400,7x400,8x400', r.page.asked.join());
  const broken = (items, n, limit, sort) => {
    const list = cut(sort === 'zToA' ? items.toReversed() : items, n, limit);
    return list.results.includes(items[1234]) ? FAILED : list;
  };
  r = await read(openLibrary(MANY, { server: broken }));
  check('one spot that never works does not cost the rest', r.items.length === 3050 && r.total === 3100, `${r.message}, ${r.items.length} of ${r.total}`);
  check('... and is not asked for faster either', spaced(r.page), r.page.times.join());
  r = await read(openLibrary(MANY, { server: (items, n, limit) => (limit === 50 && n < 3 ? cut(items, n, limit) : FAILED) }));
  check('Humble refuses everything but its own page: read that', r.items.length === 100 && r.total === 3100, `${r.message}, ${r.items.length}`);
  let asked = 0;
  r = await read(openLibrary(MANY, { server: (...request) => (asked++ < 2 ? cut(...request) : FAILED) }));
  check('Humble stops answering: an error that says why', /\(error 500\)\. Reload the page/.test(r.message) && asked === 2 + 5, `${asked} requests: ${r.message}`);
  asked = 0;
  r = await read(openLibrary(MANY, { server: (...request) => (asked++ < 2 ? cut(...request) : '1:{"success":false,"error":"not_authenticated"}') }));
  check('... signed out, for example', /\(not_authenticated\)/.test(r.message), r.message);
  asked = 0;
  r = await read(openLibrary(MANY, { server: (...request) => (asked++ < 2 ? cut(...request) : '1:{"results":[{"key":SECRE-TKEYY-12345}]}') }));
  check('... garbled, but no key is quoted', /\(unreadable answer\)/.test(r.message) && !logged.join().includes('SECRE'), r.message);

  // What if you do not wait?
  const elsewhere = 'https://www.humblebundle.com/store?page=5';
  r = await read(openLibrary(MANY), ({ page }) => { if (page === 2) global.location = new URL(elsewhere); });
  check('leaving the page does not stop it', inOrder(r.items, MANY) && location.href === elsewhere, `${r.message} ${location.href}`);
  r = await read(openLibrary(MANY, { server: (...request) => { global.location = new URL(elsewhere); return cut(...request); } }));
  check('... not even right away, and it does not take you back', inOrder(r.items, MANY) && location.href === elsewhere, `${r.message} ${location.href}`);

  r = await read(openLibrary([]));
  check('an empty list is an error, not an empty file', /empty/.test(r.message), r.message);
  const before = clock;
  const page = openLibrary(MANY, { listed: false });
  r = await read(page);
  check('a page without the list says so within seconds', /Reload the page/.test(r.message) && clock - before <= 13000, `${clock - before} ms: ${r.message}`);
  check('... and is left as it was', location.href === LIBRARY && global.fetch === page.fetch && !page.asked.length, location.href);
}

// --- The panel -------------------------------------------------------------------
async function checkPanel() {
  const SECRET = 'SECRE-TKEYY-12345';
  const library = [game('a', 'Game a', revealed(SECRET)), ...MANY.slice(1)];
  const button = M => find(M.els.panel, n => n.tagName === 'button' && /CSV|Reading|Checking/.test(n._text));
  const open = () => {
    const M = loadUserscript(EXPORTS);
    M.mountUI();
    M.openPanel();
    return M;
  };

  const labels = [];
  let M;
  let page = openLibrary(library, { server: (items, n, limit) => {
    labels.push(M.els.launcherLabel.textContent.replace('Reading ', ''));
    return n === 4 && limit === 800 ? FAILED : cut(items, n, limit);
  } });
  M = open();
  check('the library page offers the download without Steam', Boolean(button(M)) && !M.state.record);
  check('the launcher points to it', M.els.launcherLabel.textContent === 'Download library');

  dispatchClick(button(M));
  check('the button waits while it runs', button(M).disabled && button(M)._text === 'Reading your library…', button(M)._text);
  while (M.state.download.pages) await new Promise(setImmediate);
  check('... and says how far it is', labels.slice(2).join() === 'your library…,part 2 of 4…,part 3 of 4…,part 4 of 4…,part 7 of 8…,part 8 of 8…', labels.join());

  const bytes = Buffer.from(await page.file.arrayBuffer());
  check('the file is a dated CSV', /^humble-library-\d{4}-\d\d-\d\d\.csv$/.test(page.name), page.name);
  check('Excel can tell that it is UTF-8', bytes.subarray(0, 3).toString('hex') === 'efbbbf');
  check('the key is in the file', bytes.toString().includes(SECRET));
  check('... and nowhere else', ![JSON.stringify(M.state), M.els.panel.textContent, ...logged].some(text => text.includes(SECRET)));
  check('the panel says how many it saved', /Saved 3,100 items/.test(M.els.panel.textContent) && !/missing/.test(M.els.panel.textContent));

  labels.length = 0;
  openLibrary(MANY, { server: (...request) => {
    labels.push(M.els.launcherLabel.textContent);
    const list = cut(...request);
    return { ...list, results: list.results.filter(i => i !== MANY[7]) };
  } });
  M = open();
  await M.downloadLibrary();
  check('a second round does not look like starting over', labels.slice(-5).join() === 'Reading part 4 of 4…,Checking part 1 of 4…,Checking part 2 of 4…,Checking part 3 of 4…,Checking part 4 of 4…', labels.join());
  check('the panel says when some may be missing', /Saved 3,099 items.*Humble counts 3,100/.test(M.els.panel.textContent), M.els.panel.textContent);

  openLibrary(MANY, { listed: false });
  M = open();
  dispatchClick(button(M));
  dispatchClick(global.document.body);
  const closed = M.els.panel.hidden;
  while (M.state.download.pages) await new Promise(setImmediate);
  await new Promise(setImmediate);
  check('a failure opens the panel again', closed && !M.els.panel.hidden && /Reload the page/.test(M.els.panel.textContent));

  for (const listed of [true, false]) {
    page = openLibrary(MANY, { listed });
    M = open();
    dispatchClick(button(M));
    dispatchClick(global.document.body);
    global.location = new URL('https://www.humblebundle.com/store');
    while (M.state.download.pages) await new Promise(setImmediate);
    await new Promise(setImmediate);
    if (listed) check('go to another page, and you still get the file', Boolean(page.file) && M.state.download.saved === 3100, JSON.stringify(M.state.download));
    else check('... but a failure does not open the panel there', Boolean(M.state.download.error) && M.els.panel.hidden);
  }

  for (const [hostname, pathname] of [['www.humblebundle.com', '/store'], ['www.gog.com', '/home/library']]) {
    installGlobals({ hostname });
    global.location.pathname = pathname;
    M = loadUserscript(EXPORTS);
    M.mountUI();
    M.openPanel();
    check(`no download on ${hostname}${pathname}`, !button(M) && M.els.launcherLabel.textContent === 'Connect Steam');
  }
}

(async () => {
  await checkReading();
  await checkPanel();

  const total = passed + failures.length;
  console.log(`\n${passed}/${total} passed`);
  if (failures.length) {
    console.log('\nFailures:');
    for (const f of failures) console.log(`  ${f.name}${f.detail ? ' — ' + f.detail : ''}`);
    process.exit(1);
  }
})();
