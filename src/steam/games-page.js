import { log, warn } from '../config.js';

export function looksLikeLoginPage(res) {
  return /\/login\b/.test(res.finalUrl) || /steamcommunity\.com\/login/i.test(res.text.slice(0, 4000));
}

/** Decodes the HTML entities that wrap JSON inside an attribute. */
function decodeEntities(str) {
  return str
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/&amp;/g, '&'); // last, so a literal &amp;quot; survives intact
}

/**
 * Pulls the games array out of the profile games page.
 *
 * Steam keeps changing the layout, so all of them are handled:
 *   current <script id="valve-ssr-data">{...}</script>
 *   older   window.SSR.loaderData = [ ... ];
 *   older   <div id="gameslist_config" data-profile-gameslist="{...}">
 *   oldest  var rgGames = [ ... ];
 */
export function parseProfileGames(html) {
  if (html.includes(SSR_BLOCK)) return parseOwnedGames(html);

  const attr = html.match(/id="gameslist_config"[^>]*?data-profile-gameslist="([^"]*)"/);
  if (attr) {
    try {
      const data = JSON.parse(decodeEntities(attr[1]));
      const rows = Array.isArray(data) ? data : data.rgGames;
      if (Array.isArray(rows)) return rows;
    } catch (e) {
      warn('could not parse data-profile-gameslist:', e.message);
    }
  }

  const inline = html.match(/var\s+rgGames\s*=\s*(\[[\s\S]*?\])\s*;/);
  if (inline) {
    try { return JSON.parse(inline[1]); }
    catch (e) { warn('could not parse rgGames:', e.message); }
  }

  const ssr = parseLoaderData(html);
  if (ssr) return ssr;

  return scavengeGames(html);
}

export const SSR_BLOCK = 'id="valve-ssr-data"';

/**
 * The whole library, from the page Steam has served since October 2026: a JSON
 * script holding a JSON string of query results. The page lists recent and
 * followed games too, so only the "OwnedGames" query will do. A refresh
 * overwrites the saved library, and a partial list would wreck it.
 */
function parseOwnedGames(html) {
  const start = html.indexOf('>', html.indexOf(SSR_BLOCK)) + 1;
  try {
    const page = JSON.parse(html.slice(start, html.indexOf('</script>', start)));
    const { queries } = JSON.parse(page.renderContext.queryData);
    const games = queries.find(q => q.queryKey[0] === 'OwnedGames').state.data
      // Borrowed through a Steam Family is not owned. A few rows have no name.
      .filter(game => game.name && !game.family_shared);
    return games.length ? games : null;
  } catch (e) {
    warn('could not read the owned games on the page:', e.message);
    return null;
  }
}

/**
 * The signed-in user's steamID64, read from any community page.
 * Steam emits `g_steamID = false` when signed out, which is a definitive
 * signal rather than the heuristics used elsewhere.
 */
export function parseSteamId(html) {
  const m = html.match(/g_steamID\s*=\s*"?(\d{17})"?/);
  return m ? m[1] : null;
}

/**
 * The web API token Steam embeds in its React pages.
 *
 * The payload is JSON-encoded inside a JS string, so the quotes around the
 * key arrive escaped: {"strWebAPIToken\":\"eyJ...". Both forms are accepted.
 */
export function parseWebApiToken(html) {
  const m = html.match(/strWebAPIToken\\?"\s*:\s*\\?"([A-Za-z0-9._~+/-]+=*)/);
  return m ? m[1] : null;
}

/**
 * Slices out a complete JS array/object literal starting at `start`.
 *
 * A lazy regex would work but has to walk ~15MB one character at a time on
 * the games page. This is a single linear pass that respects string literals
 * and escapes, so braces inside game titles cannot end the slice early.
 */
function extractLiteral(src, start) {
  let depth = 0, inString = false, escaped = false;
  for (let i = start; i < src.length; i++) {
    const c = src[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (c === '\\') escaped = true;
      else if (c === '"') inString = false;
      continue;
    }
    if (c === '"') inString = true;
    else if (c === '[' || c === '{') depth++;
    else if (c === ']' || c === '}') {
      depth--;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  return null;
}

/**
 * Collects every array that looks like a list of games.
 *
 * A profile page carries several: "recently played" is a handful of entries
 * and sits earlier in the tree than the full library, so taking the first
 * match yields five games instead of three thousand. Collect them all and let
 * the caller pick.
 */
function collectGameArrays(node, depth, out) {
  depth = depth || 0;
  out = out || [];
  if (depth > 8 || !node || typeof node !== 'object') return out;

  if (Array.isArray(node)) {
    const first = node[0];
    if (first && typeof first === 'object' && 'appid' in first && 'name' in first) {
      out.push(node);
      return out; // no need to descend into the games themselves
    }
    for (const item of node) collectGameArrays(item, depth + 1, out);
    return out;
  }
  for (const key of Object.keys(node)) collectGameArrays(node[key], depth + 1, out);
  return out;
}

/** The longest of several arrays, or null if there are none. */
function largest(arrays) {
  let best = null;
  for (const candidate of arrays) {
    if (!best || candidate.length > best.length) best = candidate;
  }
  return best;
}

/**
 * Steam's React pages ship their state as `window.SSR.loaderData`: a JS array
 * whose entries are themselves JSON *strings*, so everything inside is double
 * encoded. Parse the outer array, then each entry, then hunt for the games.
 */
function parseLoaderData(html) {
  const marker = html.indexOf('window.SSR.loaderData');
  if (marker === -1) return null;

  const start = html.indexOf('[', marker);
  if (start === -1) return null;

  const literal = extractLiteral(html, start);
  if (!literal) return null;

  let outer;
  try { outer = JSON.parse(literal); }
  catch (e) { warn('could not parse SSR.loaderData:', e.message); return null; }

  // Every entry is scanned, and the largest candidate wins: a profile carries
  // several games arrays and "recently played" sits earlier in the tree.
  const candidates = [];
  for (const entry of Array.isArray(outer) ? outer : []) {
    let inner = entry;
    if (typeof entry === 'string') {
      try { inner = JSON.parse(entry); } catch { continue; }
    }
    candidates.push(...collectGameArrays(inner));
  }

  if (candidates.length > 1) {
    log('games arrays in SSR state:', candidates.map(c => c.length).join(', '), '-> using largest');
  }
  return largest(candidates);
}

/**
 * Last resort: scan the whole document for JSON objects that carry both an
 * appid and a name, regardless of the container they live in.
 *
 * Steam keeps moving this payload between inline vars, data- attributes and
 * JSON script tags. This does not care which -- it looks for the data itself.
 * Only reached when the specific strategies above have all failed.
 */
function scavengeGames(html) {
  const found = [];
  const seen = new Set();
  const object = /\{[^{}]{0,800}?"appid"\s*:\s*"?(\d+)"?[^{}]{0,800}?\}/g;

  let match;
  while ((match = object.exec(html)) !== null) {
    const appid = Number(match[1]);
    if (!appid || seen.has(appid)) continue;

    const name = match[0].match(/"name"\s*:\s*"((?:[^"\\]|\\.)*)"/);
    if (!name) continue;

    let decoded;
    try { decoded = JSON.parse('"' + name[1] + '"'); } catch { continue; }
    if (!decoded) continue;

    seen.add(appid);
    found.push({ appid, name: decoded });
  }
  return found.length ? found : null;
}

/** steamid + persona come from the same page, in g_rgProfileData. */
export function parseProfileIdentity(html) {
  const m = html.match(/g_rgProfileData\s*=\s*(\{[\s\S]*?\})\s*;/);
  if (!m) return { steamId: '', persona: '' };
  try {
    const d = JSON.parse(m[1]);
    return { steamId: d.steamid || '', persona: d.personaname || '' };
  } catch { return { steamId: '', persona: '' }; }
}

export function normaliseRows(rows) {
  const games = [];
  for (const row of rows) {
    const appid = Number(row.appid);
    const name = String(row.name || '').trim();
    if (appid && name) games.push([appid, name]);
  }
  return games;
}
