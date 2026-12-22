// Reads appids + names from the profile games page (needs a Steam session).
//
// Valve retired the `xml=1` feed. It redirects to the sign-in page
// unconditionally, so for a signed-in user the login page bounces straight back
// and the request becomes an infinite redirect loop. A userscript manager
// follows redirects until it gives up, then reports `onerror` with status 0 --
// indistinguishable from a blocked request. Retrying it as a fallback is
// pointless: it cannot succeed. The HTML page is the only source.

import { request, storageGet, storageSet } from '../browser.js';
import {
  log, STORE_KEY, URL_COMMUNITY, URL_GAMES_HTML, URL_OWNED_API, URL_USERDATA, warn,
} from '../config.js';
import {
  looksLikeLoginPage, normaliseRows, parseProfileGames, parseProfileIdentity, parseSteamId,
  parseWebApiToken,
} from './games-page.js';

export class NotSignedInError extends Error {
  constructor() { super('Not signed in to Steam in this browser.'); this.name = 'NotSignedInError'; }
}

function profileGamesUrl(steamId) {
  return `https://steamcommunity.com/profiles/${steamId}/games?tab=all&l=english`;
}

/**
 * Asks Steam for the library directly, using the web API token its own pages
 * carry. This is the good path: a few KB of clean JSON with appids and names,
 * complete regardless of how the games page lazy-loads on scroll.
 */
export async function fetchOwnedViaApi(token, steamId) {
  const url = URL_OWNED_API +
    '?access_token=' + encodeURIComponent(token) +
    '&steamid=' + encodeURIComponent(steamId) +
    '&include_appinfo=1&include_played_free_games=1&format=json';

  const res = await request(url);
  if (res.status === 401 || res.status === 403) return null; // token expired

  let data;
  try { data = JSON.parse(res.text); }
  catch { return null; }

  const games = data && data.response && data.response.games;
  if (!Array.isArray(games) || !games.length) return null;
  return games;
}

/**
 * Builds the library.
 *
 * Order matters. The games page is ~16MB on a large account, so it is fetched
 * once and mined for two things: the web API token (preferred -- gives a
 * complete list in a small follow-up request) and, failing that, the library
 * embedded in the page. Steam had dropped the token by December 2026, so the
 * embedded one is what normally gets used.
 */
async function fetchGamesFeed() {
  const steamIdFromRoot = await resolveSteamId();

  let res = await request(URL_GAMES_HTML);
  if (looksLikeLoginPage(res)) throw new NotSignedInError();

  const identity = parseProfileIdentity(res.text);
  const steamId = identity.steamId || steamIdFromRoot || '';

  // Preferred: the API, via the token the page hands us.
  const token = parseWebApiToken(res.text);
  if (token && steamId) {
    const viaApi = await fetchOwnedViaApi(token, steamId).catch(err => {
      warn('web API call failed, falling back to page parsing:', err.message);
      return null;
    });
    if (viaApi) {
      log(`library via web API: ${viaApi.length} games`);
      return { steamId, persona: identity.persona, games: normaliseRows(viaApi), source: 'api' };
    }
  }

  // Fallback: mine the page we already downloaded.
  let rows = parseProfileGames(res.text);

  if (!rows && steamId) {
    res = await request(profileGamesUrl(steamId));
    if (!looksLikeLoginPage(res)) rows = parseProfileGames(res.text);
  }

  if (!rows) {
    throw new Error(
      'Signed in, but the games list could not be read. Steam may have changed ' +
      'its markup \u2014 run the connection test below to file a report.');
  }

  log(`library via page parsing: ${rows.length} games`);
  return { steamId, persona: identity.persona, games: normaliseRows(rows), source: 'page' };
}

/** Reads the signed-in steamID64 off the community home page. */
async function resolveSteamId() {
  try {
    const res = await request(URL_COMMUNITY);
    return parseSteamId(res.text);
  } catch (e) {
    warn('could not resolve steam id:', e.message);
    return null;
  }
}

/**
 * Owned appids straight from the store session. Cheap, name-free, and it
 * catches things the community feed can omit. Best effort: never fatal.
 */
async function fetchOwnedAppIds() {
  try {
    const res = await request(URL_USERDATA);
    const data = JSON.parse(res.text);
    return Array.isArray(data.rgOwnedApps) ? data.rgOwnedApps : [];
  } catch (e) {
    warn('store userdata unavailable (non-fatal):', e.message);
    return [];
  }
}

export async function syncLibrary() {
  const feed  = await fetchGamesFeed();
  const owned = await fetchOwnedAppIds();
  const record = {
    v: 1,
    steamId: feed.steamId,
    persona: feed.persona,
    games: feed.games,
    ownedAppIds: owned,
    syncedAt: Date.now(),
  };
  await storageSet(STORE_KEY, JSON.stringify(record));
  log(`synced ${record.games.length} games (+${owned.length} owned appids) for ${record.persona || record.steamId}`);
  return record;
}

export async function loadRecord() {
  const raw = await storageGet(STORE_KEY);
  if (!raw) return null;
  try {
    const rec = JSON.parse(raw);
    if (!rec || !Array.isArray(rec.games)) return null;
    return rec;
  } catch { return null; }
}
