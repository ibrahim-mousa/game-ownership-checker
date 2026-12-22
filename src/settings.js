import { storageGet, storageSet } from './browser.js';
import { SETTINGS_KEY } from './config.js';
import { DEFAULT_SETTINGS, state } from './state.js';

// One setting, three states -- not two toggles. "Hide" always beats "dim", so
// independent checkboxes would have a meaningless combination.
export const DISPLAY_MODES = [
  ['normal', 'Normal', 'Badge owned games and leave them as they are'],
  ['dimmed', 'Dimmed', 'Fade owned games so the rest stand out'],
  ['hidden', 'Hidden', 'Remove owned games from the page'],
];

export async function loadSettings() {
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

export async function saveSettings() {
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
export function displayClassFor(match, neverHide) {
  const mode = state.settings.ownedDisplay;
  if (mode === 'dimmed') return 'steamowned-dim';
  if (mode === 'hidden') return match.certain && !neverHide ? 'steamowned-hide' : 'steamowned-dim';
  return null;
}
