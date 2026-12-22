import { pageWindow } from '../browser.js';
import { REQ_TIMEOUT, warn } from '../config.js';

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
export async function readLibrary(onProgress) {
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
