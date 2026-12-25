import { log } from '../config.js';
import { store } from '../stores/index.js';
import { ALIASES } from './aliases.js';
import { editionKeys, exactKeys, NON_GAME, NON_OWNERSHIP, normalize } from './titles.js';

export function buildIndex(record) {
  const appIds = new Set((record.ownedAppIds || []).map(Number));
  const full = new Map();    // exact title -> steam name
  const edition = new Map(); // title minus its edition suffix -> steam name
  let skipped = 0;

  for (const [appid, name] of record.games) {
    appIds.add(Number(appid));

    // A demo or open beta is a separate free app, not the game.
    if (NON_OWNERSHIP.test(name)) { skipped++; continue; }

    for (const k of exactKeys(name)) if (!full.has(k)) full.set(k, name);
    for (const k of editionKeys(name)) if (!edition.has(k)) edition.set(k, name);
  }

  if (skipped) log(`ignored ${skipped} demo/beta/playtest entries`);
  return { appIds, full, edition, size: record.games.length };
}

/**
 * Tiers, most trustworthy first:
 *   1. appid    -> certain
 *   2. exact    -> the same title on both sides
 *   3. alias    -> curated
 *   4. edition  -> same game, different edition
 *
 * Deliberately no fuzzy/subtitle matching. Anything normalisation cannot
 * bridge belongs in ALIASES, where a human has checked it.
 */
/** First key that is present in `map`, or null. */
function lookup(map, keys) {
  for (const key of keys) {
    if (map.has(key)) return map.get(key);
  }
  return null;
}

export function matchProduct(index, title, appid) {
  if (appid && index.appIds.has(Number(appid))) {
    return { tier: 'appid', how: 'Steam appid ' + appid, name: null, certain: true };
  }
  if (!title) return null;
  if (NON_GAME.test(normalize(title))) return null;

  // The store means another game by this name than Steam does. Then only the
  // app in the store's list counts, not what merely has the same name.
  const namesake = store.namesakes?.[normalize(title)];
  if (namesake !== undefined) {
    return index.appIds.has(namesake)
      ? { tier: 'alias', how: 'alias -> appid ' + namesake, name: null, certain: true }
      : null;
  }

  const asWritten = exactKeys(title);
  const withoutEdition = editionKeys(title);
  let hit;

  hit = lookup(index.full, asWritten);
  if (hit) return { tier: 'exact', how: 'exact title match', name: hit, certain: true };

  const alias = ALIASES[normalize(title)];
  if (typeof alias === 'number' && index.appIds.has(alias)) {
    return { tier: 'alias', how: 'alias -> appid ' + alias, name: null, certain: true };
  }
  if (typeof alias === 'string' && index.full.has(alias)) {
    return { tier: 'alias', how: 'alias -> ' + alias, name: index.full.get(alias), certain: true };
  }

  // The STEAM name carries the edition suffix and the store's title is the
  // plain one, so you own a superset -- an edition always includes the base
  // game. Steam renames base apps outright (292030 is now "The Witcher 3:
  // Wild Hunt - Complete Edition"), so this is the common case. Certain.
  hit = lookup(index.edition, asWritten);
  if (hit) {
    return { tier: 'edition', how: 'you own an edition that includes this game',
             name: hit, certain: true };
  }

  // The other direction: the STORE listing carries the edition suffix and you
  // own the plain game, so you own less than what is on sale. Owning
  // Borderlands 2 is not owning Borderlands 2 GOTY. Never certain.
  hit = lookup(index.full, withoutEdition);
  if (hit) {
    return { tier: 'edition', how: 'you own the base game, not this edition',
             name: hit, certain: false };
  }

  hit = lookup(index.edition, withoutEdition);
  if (hit) {
    return { tier: 'edition', how: 'you own a different edition of this game',
             name: hit, certain: false };
  }

  return null;
}
