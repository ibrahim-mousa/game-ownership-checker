// Multi-character romans only. Single letters (I, V, X) are left alone so
// "Mega Man X" never collides with "Mega Man 10".
const ROMAN = {
  ii: 2, iii: 3, iv: 4, vi: 6, vii: 7, viii: 8, ix: 9, xi: 11, xii: 12,
  xiii: 13, xiv: 14, xv: 15, xvi: 16, xvii: 17, xviii: 18, xix: 19, xx: 20,
};

// Words that qualify an edition rather than name a game.
const EDITION_ADJ =
  '(?:goty|game of the year|digital|deluxe|definitive|enhanced|complete|ultimate|' +
  'standard|premium|collectors?|anniversary|extended|special|gold|platinum|' +
  'legendary|day one|super|royal|ultra|essentials|extras|founders|supporter|' +
  'limited|reloaded|directors cut|remastered|remaster|redux)';

/**
 * A trailing edition suffix, e.g. "... Super Deluxe Edition".
 *
 * Qualifiers stack, so the adjective is allowed to repeat -- matching only one
 * leaves "borderlands 4 super", which matches nothing.
 *
 * A bare adjective is only stripped when it is unambiguous ("GOTY",
 * "Remastered", "Digital Deluxe"). Requiring the word "Edition" otherwise is
 * what stops "Persona 5 Royal" collapsing to "Persona 5" and "Portal
 * Reloaded" to "Portal" -- those are game names, not editions.
 */
const EDITION_TAIL = new RegExp(
  '\\s+(?:the\\s+)?(?:' +
    '(?:' + EDITION_ADJ + '\\s+)*' + EDITION_ADJ + '\\s+(?:edition|cut|version|pack|bundle)' +
    '|goty|game of the year|remastered|remaster|redux|digital deluxe' +
  ')$'
);

// Called like an edition, but the name without the suffix is a newer game.
const NOT_AN_EDITION = new Set([
  'system shock enhanced edition',   // from 1994; "System Shock" is the remake
  'layers of fear digital deluxe',   // from 2016; "Layers of Fear" is from 2023
  'worms reloaded game of the year edition', // not "Worms" in a "Reloaded" edition
]);

// Products that are never the base game.
export const NON_GAME = /\b(soundtrack|ost|artbook|art book|season pass|expansion pass|wallpapers?|comic|digital book|strategy guide|manual)\b/;

/** Lowercase + de-accent + tidy symbols, but keeps ':' and '-' for subtitle splitting. */
function preClean(str) {
  return String(str)
    // Must run before NFKD: it decomposes ™ into the letters "TM" and ℠ into "SM",
    // which would otherwise weld themselves onto the previous word.
    .replace(/[™®©℠]/g, ' ')  // (tm) (r) (c) (sm)
    .replace(/[\u2018\u2019\u02bc\u00b4]/g, "'") // curly apostrophes
    .replace(/[\u201c\u201d]/g, '"')            // curly quotes
    .replace(/[\u2010-\u2015]/g, '-')            // hyphen / en dash / em dash
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')            // combining marks (accents)
    .toLowerCase();
}

/** Strips everything that is not a letter or digit. */
function tighten(str) {
  return str
    .replace(/&/g, ' and ')
    .replace(/'/g, '')          // "meier's" -> "meiers", so a dropped apostrophe still matches
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

export function normalize(str) {
  return tighten(preClean(str));
}

export function stripEditions(norm) {
  let out = norm;
  for (let i = 0; i < 3; i++) {
    const next = out.replace(EDITION_TAIL, '');
    if (next === out) break;
    out = next.trim();
  }
  return out;
}

function romanize(norm) {
  return norm.replace(/\b([ivx]{2,})\b/g, (m) => (ROMAN[m] != null ? String(ROMAN[m]) : m));
}

/**
 * Library entries that are not ownership of the game.
 *
 * GetOwnedGames is called with include_played_free_games=1, so demos, open
 * betas and playtests arrive as apps in their own right. Having played the
 * "Street Fighter 6 Open Beta" is not owning Street Fighter 6.
 *
 * Deliberately specific: a bare /beta|alpha|trial/ would throw away real games
 * such as Alpha Protocol.
 */
export const NON_OWNERSHIP =
  /\b(?:demo|playtest|play test|open beta|closed beta|beta test|public test|test server|dedicated server|benchmark)\b/i;

/**
 * Every spelling of one normalised string that means the same title.
 *
 * Covers roman numerals, and spacing: stores disagree about where the spaces
 * go, so Steam's "HunterX" is Humble's "Hunter X". Two titles that differ only
 * in whitespace are the same product -- whitespace is no more meaningful here
 * than the punctuation normalize() already removes.
 */
function spellings(norm) {
  const out = new Set();
  for (const form of [norm, romanize(norm)]) {
    if (!form) continue;
    out.add(form);
    const squashed = form.replace(/ /g, '');
    if (squashed && squashed !== form) out.add(squashed);
  }
  return Array.from(out);
}

/** Spellings of the title as written. */
export function exactKeys(title) {
  return spellings(normalize(title));
}

/**
 * Spellings of what remains once an edition suffix is removed. Kept apart from
 * exactKeys so a "Deluxe Edition" match can never be reported as certain --
 * owning Borderlands 2 is not owning Borderlands 2 GOTY.
 */
export function editionKeys(title) {
  const base = normalize(title);
  const stripped = stripEditions(base);
  if (!stripped || stripped === base || NOT_AN_EDITION.has(base)) return [];
  return spellings(stripped);
}
