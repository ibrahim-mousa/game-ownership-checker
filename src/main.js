import { refresh } from './actions.js';
import { addStyle } from './browser.js';
import { log, STALE_AFTER, VERSION, warn } from './config.js';
import { api } from './console.js';
import { buildIndex } from './matching/match.js';
import { scan, startObserver } from './page/scan.js';
import { loadSettings } from './settings.js';
import { state } from './state.js';
import { loadRecord } from './steam/library.js';
import { mountUI } from './ui/panel.js';
import CSS from './ui/styles.css';
import { checkForUpdate } from './update-check.js';

async function init() {
  addStyle(CSS);

  state.settings = await loadSettings();

  const rec = await loadRecord();
  if (rec) {
    state.record = rec;
    state.index = buildIndex(rec);
  }

  mountUI();
  startObserver();
  scan();

  checkForUpdate();

  if (rec && Date.now() - rec.syncedAt > STALE_AFTER) {
    log('library is stale, refreshing in the background');
    refresh({ silent: true });
  }

  // Violentmonkey/Tampermonkey sandbox the script when any @grant is used, so
  // plain `window` is a proxy the page console cannot see. unsafeWindow is the
  // real page window. Firefox can refuse the assignment across the Xray
  // boundary, which is why the connection test also lives in the panel UI.
  const pageWindow = (typeof unsafeWindow !== 'undefined') ? unsafeWindow : window;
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
