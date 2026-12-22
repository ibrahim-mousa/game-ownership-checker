import { storageDel } from './browser.js';
import { STORE_KEY, warn } from './config.js';
import { buildIndex } from './matching/match.js';
import { clearPageMarks, rescanAll } from './page/scan.js';
import { state } from './state.js';
import { NotSignedInError, syncLibrary } from './steam/library.js';
import { openPanel, renderPanel } from './ui/panel.js';

export async function refresh({ interactive = false, silent = false } = {}) {
  if (state.syncing) return;
  state.syncing = true;
  state.error = null;
  if (interactive) openPanel(); else renderPanel();

  try {
    const rec = await syncLibrary();
    state.record = rec;
    state.index = buildIndex(rec);
    rescanAll();
  } catch (err) {
    if (err instanceof NotSignedInError) {
      state.error = {
        title: 'You are not signed in to Steam. ',
        detail: 'Open Steam in another tab, sign in, then try again.',
        signIn: true,
      };
    } else {
      state.error = { title: 'Could not reach Steam. ', detail: err.message, report: true };
    }
    if (!silent) warn('sync failed:', err);
  } finally {
    state.syncing = false;
    renderPanel();
    if (state.error && interactive) openPanel();
  }
}

export async function disconnectLibrary() {
  await storageDel(STORE_KEY);
  state.record = null;
  state.index = null;
  state.error = null;
  clearPageMarks();
  renderPanel();
}
