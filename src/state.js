export const DEFAULT_SETTINGS = { ownedDisplay: 'normal' };

/** What the script knows right now. Read it anywhere, but change it with setState(). */
export const state = {
  record: null, index: null, syncing: false, error: null,
  testing: false, test: null, latestVersion: null,
  download: null, // { page, pages } while it runs, then { saved, total } or { error }
  settings: Object.assign({}, DEFAULT_SETTINGS),
  stats: { seen: 0, owned: 0, hidden: 0 },
};

const listeners = [];

/** Changes the state, then tells whoever shows it. This is what redraws the panel. */
export function setState(changes) {
  Object.assign(state, changes);
  for (const listener of listeners) listener();
}

export function onStateChange(listener) { listeners.push(listener); }
