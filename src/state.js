export const DEFAULT_SETTINGS = { ownedDisplay: 'normal' };

export const state = {
  record: null, index: null, syncing: false, error: null,
  testing: false, test: null, latestVersion: null,
  settings: Object.assign({}, DEFAULT_SETTINGS),
  stats: { seen: 0, owned: 0, hidden: 0 },
};
