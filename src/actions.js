import { saveFile, storageDel } from './browser.js';
import { STORE_KEY, warn } from './config.js';
import { libraryCsv } from './library-csv.js';
import { buildIndex } from './matching/match.js';
import { clearPageMarks, rescanAll } from './page/scan.js';
import { setState, state } from './state.js';
import { NotSignedInError, syncLibrary } from './steam/library.js';
import { readLibrary } from './stores/humble-library.js';

export async function refresh({ silent = false } = {}) {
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

export async function disconnectLibrary() {
  await storageDel(STORE_KEY);
  setState({ record: null, index: null, error: null });
  clearPageMarks();
}

/** Saves the list on Humble's library page as a CSV file. */
export async function downloadLibrary() {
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
