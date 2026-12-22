import { probeRequest } from '../browser.js';
import {
  LOG, URL_COMMUNITY, URL_DEEP_PATH, URL_GAMES_HTML, URL_GAMES_XML, URL_ISSUES, URL_MY_REDIR,
  URL_USERDATA, VERSION,
} from '../config.js';
import { state } from '../state.js';
import { renderPanel } from '../ui/panel.js';
import {
  looksLikeLoginPage, parseProfileGames, parseProfileIdentity, parseSteamId, parseWebApiToken,
  SSR_BLOCK,
} from './games-page.js';
import { fetchOwnedViaApi } from './library.js';

/**
 * Turns the probe reports into a plain-English verdict.
 *
 * The probes are chosen to change exactly one variable at a time:
 *
 *   root     https://steamcommunity.com/            host reachable?
 *   deep     .../login/home/                        deep path, no redirect
 *   redirect .../my/                                redirects, no query string
 *   feed     .../my/games?tab=all&xml=1             redirects AND has a query
 *   store    store.steampowered.com userdata        signed in?
 *
 * `status: 0` means the request never completed at the network layer. Any
 * real status means the network is fine and the problem sits above it.
 */
function interpretProbes(p) {
  const dead = r => r && !r.ok && !r.status;
  const live = r => r && r.ok;

  if (dead(p.root) && dead(p.feed) && dead(p.store)) {
    return { level: 'bad', text:
      'Every host was blocked before leaving the browser \u2014 the userscript ' +
      'manager or the extension\u2019s site-access setting, not Steam.' };
  }
  if (dead(p.root) && live(p.store)) {
    return { level: 'bad', text:
      'steamcommunity.com is unreachable at the network layer while the store ' +
      'works. That points at DNS, an ISP, a VPN, or a firewall blocking the domain.' };
  }
  if (live(p.root) && dead(p.deep)) {
    return { level: 'bad', text:
      'The homepage loads but other paths on steamcommunity.com do not \u2014 ' +
      'something is filtering by URL. Check content blockers.' };
  }

  // Authoritative: g_steamID on a community page. If it is present, cookies
  // are reaching Steam and nothing below should claim otherwise.
  const communitySignedIn = live(p.root) && Boolean(p.root.steamId);

  if (live(p.root) && !communitySignedIn) {
    return { level: 'bad', text:
      'Steam is reachable but the requests are arriving SIGNED OUT \u2014 cookies are ' +
      'not being attached. Everything returning 200 is a login page or an empty ' +
      'payload. Check you are signed in at steamcommunity.com, and that the ' +
      'userscript manager may send cookies (on Firefox, Enhanced Tracking ' +
      'Protection can partition them away).' };
  }
  if (live(p.feed) && /login page/.test(p.feed.note || '')) {
    return { level: 'bad', report: true, text:
      'The games page redirected to sign-in even though the session looks valid.' };
  }
  if (live(p.feed) && p.feed.gamesFound === null) {
    return { level: 'warn', report: true, text:
      'Signed in, and your games page loaded \u2014 but its markup is not one this ' +
      'parser knows. This is a one-line fix, and the report below is filled in ' +
      'for you. Nothing is wrong with your setup.' };
  }
  if (p.api && p.api.ok && p.api.gamesFound > 0) {
    return { level: 'ok', text:
      `Signed in. The web API returned ${p.api.gamesFound} games \u2014 that is the ` +
      'complete library and the number the badges use. (Page parsing finds fewer; ' +
      'the page ships several small lists, which is expected.)' };
  }
  if (p.feed && p.feed.token && p.api && !p.api.ok && !p.feed.complete) {
    return { level: 'bad', text:
      'A token was found but the web API call failed. Check that ' +
      'api.steampowered.com is allowed \u2014 a clean reinstall registers the new ' +
      '@connect entry.' };
  }
  if (p.feed && p.feed.gamesFound && !p.feed.token && !p.feed.complete) {
    return { level: 'warn', report: true, text:
      `No web API token on the page, so the library falls back to page parsing ` +
      `(${p.feed.gamesFound} games). That can be incomplete.` };
  }
  if (live(p.feed) && p.feed.gamesFound > 0) {
    const storeNote = (p.store && p.store.ownedCount === 0)
      ? ' You are not signed in at store.steampowered.com, so the appid supplement ' +
        'is unavailable \u2014 harmless, names still sync.'
      : '';
    return { level: 'ok', text:
      `Signed in and ${p.feed.gamesFound} games parsed.` + storeNote };
  }

  if (live(p.root) && dead(p.feed)) {
    return { level: 'bad', report: true, text:
      'The games page specifically is failing while the rest of steamcommunity.com ' +
      'works. Check content blockers first.' };
  }
  return { level: 'warn', text:
    'Mixed results \u2014 check the rows above. A non-zero status means the network is fine.' };
}

/**
 * When the games page does not parse, describe what it *does* contain so the
 * parser can be fixed without asking anyone to go spelunking in devtools.
 */
function describeMarkup(html) {
  const uniq = arr => Array.from(new Set(arr));
  const grab = (re, group) => uniq(Array.from(html.matchAll(re)).map(m => m[group]));
  // This output is offered as a pre-filled public GitHub issue, so it must not
  // carry a token or say whose page it is. Steam keeps the session, the account
  // and the name side by side: quote up to the first of them, then stop.
  const quote = (str, max) => str.slice(0, 600).replace(/\s+/g, ' ').trim()
    .replace(/\bey[A-Za-z0-9._-]{20,}/g, '[redacted token]')
    .replace(/\b76561\d{5,}/g, '[redacted id]')
    .replace(/(::|steam_?id|session_?id|persona|account|avatar|\/(?:id|profiles)\\*\/(?!:)).*/i, '$1 [redacted]')
    .slice(0, max);

  // "Steam Community :: <profile name> :: Games": show only Steam's own words.
  const title = html.match(/<title>([\s\S]{0,200}?)<\/title>/i);
  const titleParts = title ? title[1].split('::').map(part => part.trim()) : ['(no <title>)'];

  // Where does the weight actually sit? The biggest script blocks usually
  // hold the payload, whatever key names it uses.
  const scripts = Array.from(html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/gi))
    .map(m => ({ attrs: quote(m[1], 70), len: m[2].length, head: quote(m[2], 140) }))
    .sort((a, b) => b.len - a.len)
    .slice(0, 5);

  // Appids hide in CDN image paths even when no JSON key names them.
  const cdnIds = grab(/steam\/apps\/(\d+)/g, 1);
  const linkIds = grab(/\/app\/(\d+)/g, 1);

  const probes = [
    'app_id', 'appid', 'appId', '"id":', '"name":', 'capsule', 'header.jpg',
    'library_600x900', 'window.__', 'self.__', 'INITIAL_STATE', 'application/json',
    'g_rgProfileData', 'rgGames', 'IPlayerService', 'webapi_token', 'access_token', 'OwnedGames',
  ];

  return {
    length: html.length,
    title: titleParts.map((part, i) =>
      !i || /^(games|error|sign in)$/i.test(part) ? part : '[redacted]').join(' :: '),
    opensWith: quote(html, 180),
    scriptCount: (html.match(/<script/gi) || []).length,
    biggestScripts: scripts.map(x => `len=${x.len} <script ${x.attrs}> ${x.head}`),
    cdnAppIds: `${cdnIds.length} unique (e.g. ${cdnIds.slice(0, 6).join(', ') || 'none'})`,
    storeLinkIds: `${linkIds.length} unique (e.g. ${linkIds.slice(0, 6).join(', ') || 'none'})`,
    probesFound: probes.filter(x => html.includes(x)),
    gameIds: grab(/id="([^"]*game[^"]*)"/gi, 1).slice(0, 8),
    bigDataAttrs: grab(/\s(data-[a-z-]+)="[^"]{200,}"/gi, 1).slice(0, 8),
    bigVars: grab(/(?:var|let|const)\s+([A-Za-z_$][\w$]*)\s*=\s*[[{][^;]{200,}/g, 1).slice(0, 8),
  };
}

/**
 * A GitHub "new issue" URL with the diagnostics already filled in, so a bug
 * report does not depend on someone hand-copying a table out of a panel.
 */
export function issueUrl(title, body) {
  const params = new URLSearchParams({ title });
  if (body) params.set('body', body.slice(0, 4000)); // keep the URL sane
  return URL_ISSUES + '?' + params.toString();
}

/** Everything the connection test learned, as markdown. */
export function reportBody() {
  const lines = [`**Script version:** ${VERSION}`, `**User agent:** ${navigator.userAgent}`, ''];
  const test = state.test;

  if (test) {
    lines.push('**Connection test**', '', '```');
    for (const r of test.probes) {
      const status = r.ok ? `ok (${r.status})` : `${r.kind} (status ${r.status})`;
      lines.push(`${(r.label || r.host).trim()}: ${status}${r.note ? ' - ' + r.note : ''}`);
    }
    lines.push('```', '', `**Verdict:** ${test.verdict.text}`, '');

    const hints = test.byKey.feed && test.byKey.feed.hints;
    if (hints) {
      lines.push('**Page structure**', '', '```');
      for (const [key, value] of Object.entries(hints)) {
        lines.push(`${key}: ${Array.isArray(value) ? value.join(', ') : value}`);
      }
      lines.push('```', '');
    }
  }

  lines.push('**What I expected / what happened**', '', '<!-- anything else worth knowing -->');
  return lines.join('\n');
}

const PROBES = [
  { key: 'root',     label: 'steamcommunity.com',     url: URL_COMMUNITY },
  { key: 'deep',     label: '  \u21b3 deep path',         url: URL_DEEP_PATH },
  { key: 'redirect', label: '  \u21b3 redirect (/my/)',   url: URL_MY_REDIR },
  { key: 'feed',     label: '  \u21b3 games page',        url: URL_GAMES_HTML },
  { key: 'xml',      label: '  \u21b3 xml feed (retired)', url: URL_GAMES_XML, informational: true },
  { key: 'store',    label: 'store.steampowered.com', url: URL_USERDATA },
];

/**
 * Reads what a probe's body actually says. A 200 proves nothing on its own:
 * signed out, Steam answers 200 with a login page or an empty payload.
 */
function annotateProbe(report, steamIdFromRoot) {
  const body = (report.raw && report.raw.responseText) || '';
  if (!report.ok) return report;

  if (report.key === 'root') {
    report.steamId = parseSteamId(body);
    report.note = report.steamId ? 'signed in' : 'SIGNED OUT (no cookies)';
  }

  if (report.key === 'feed') {
    if (looksLikeLoginPage({ finalUrl: report.finalUrl || '', text: body })) {
      report.note = 'login page, not your library';
    } else {
      const rows = parseProfileGames(body);
      report.gamesFound = rows ? rows.length : null;
      report.token = parseWebApiToken(body);
      report.complete = Boolean(rows) && body.includes(SSR_BLOCK);
      report.note = (rows ? `${rows.length} parsed from page` : 'markup not recognised')
        + (report.token ? ', token found' : report.complete ? '' : ', NO token');
      if (!rows) report.hints = describeMarkup(body);
      report.steamId = steamIdFromRoot || parseProfileIdentity(body).steamId;
    }
  }

  if (report.key === 'store') {
    try {
      const data = JSON.parse(body);
      report.ownedCount = Array.isArray(data.rgOwnedApps) ? data.rgOwnedApps.length : 0;
    } catch {
      report.ownedCount = null;
    }
  }

  return report;
}

/** The web API row: the path Connect actually uses, reported separately. */
async function probeWebApi(feed) {
  if (!feed || !feed.token || !feed.steamId) return null;
  const games = await fetchOwnedViaApi(feed.token, feed.steamId).catch(() => null);
  return {
    key: 'api', label: '  \u21b3 web API (used)',
    ok: Boolean(games), status: games ? 200 : 0, informational: false,
    note: games ? `${games.length} games` : 'call failed',
    gamesFound: games ? games.length : null,
  };
}

export async function runConnectionTest() {
  if (state.testing) return;
  state.testing = true;
  state.test = null;
  renderPanel();

  const probes = [];
  const byKey = {};

  for (const spec of PROBES) {
    const report = Object.assign(await probeRequest(spec.url), {
      key: spec.key,
      label: spec.label,
      informational: spec.informational || false,
    });
    annotateProbe(report, byKey.root && byKey.root.steamId);
    delete report.raw; // whole page, token included, and console.log'd below
    probes.push(report);
    byKey[spec.key] = report;
  }

  const apiRow = await probeWebApi(byKey.feed);
  if (apiRow) {
    const at = probes.findIndex(r => r.key === 'xml');
    probes.splice(at === -1 ? probes.length : at, 0, apiRow);
    byKey.api = apiRow;
  }

  state.test = { probes, byKey, verdict: interpretProbes(byKey) };
  state.testing = false;
  renderPanel();

  console.log(LOG, 'connection test:', state.test.verdict.text);
  for (const r of probes) console.log(LOG, r.url || r.label, '->', r);
  return state.test;
}
