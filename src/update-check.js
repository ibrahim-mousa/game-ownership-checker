// Userscript managers already poll @updateURL, but only about once a day and
// some users turn it off. This surfaces a new version in the panel so people
// are not silently stuck on an old build. It never nags: one line, one link,
// and the result is cached for a day.

import { request, storageGet, storageSet } from './browser.js';
import { log, UPDATE_EVERY, UPDATE_KEY, URL_SCRIPT, VERSION, warn } from './config.js';
import { state } from './state.js';
import { renderPanel } from './ui/panel.js';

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

export function updateAvailable() {
  return state.latestVersion && compareVersions(VERSION, state.latestVersion) < 0;
}

export async function checkForUpdate() {
  try {
    const cached = JSON.parse((await storageGet(UPDATE_KEY)) || 'null');
    if (cached && Date.now() - cached.checkedAt < UPDATE_EVERY) {
      state.latestVersion = cached.version;
      return;
    }

    const res = await request(URL_SCRIPT);
    const found = res.text.match(/^\/\/\s*@version\s+(\S+)/m);
    if (!found) return;

    state.latestVersion = found[1];
    await storageSet(UPDATE_KEY, JSON.stringify({ version: found[1], checkedAt: Date.now() }));
    if (updateAvailable()) {
      log(`update available: ${VERSION} -> ${state.latestVersion}`);
      renderPanel();
    }
  } catch (e) {
    // Offline, rate-limited, blocked -- never let this affect anything.
    warn('update check skipped:', e.message);
  }
}
