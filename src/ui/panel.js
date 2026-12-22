import { disconnectLibrary, downloadLibrary, refresh } from '../actions.js';
import { URL_LOGIN, URL_SCRIPT, VERSION } from '../config.js';
import { steamIcon } from '../page/badge.js';
import { rescanAll } from '../page/scan.js';
import { DISPLAY_MODES, saveSettings } from '../settings.js';
import { onStateChange, setState, state } from '../state.js';
import { issueUrl, reportBody, runConnectionTest } from '../steam/connection-test.js';
import { store } from '../stores/index.js';
import { updateAvailable } from '../update-check.js';

const els = {};

function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (v != null) el.setAttribute(k, v);
  }
  for (const c of children) if (c) el.appendChild(c);
  return el;
}

function formatCount(n) { return Number(n).toLocaleString(); }

function formatAgo(ts) {
  if (!ts) return 'never';
  const secs = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (secs < 60)    return 'just now';
  const mins = Math.floor(secs / 60);
  if (mins < 60)    return mins + (mins === 1 ? ' minute ago' : ' minutes ago');
  const hours = Math.floor(mins / 60);
  if (hours < 24)   return hours + (hours === 1 ? ' hour ago' : ' hours ago');
  const days = Math.floor(hours / 24);
  return days + (days === 1 ? ' day ago' : ' days ago');
}

export function mountUI() {
  els.launcher = h('button', {
    class: 'steamowned-launcher',
    type: 'button',
    title: 'Steam ownership',
    onclick: togglePanel,
  });
  els.launcher.appendChild(steamIcon('steamowned-launcher__icon'));
  els.launcherLabel = h('span', { class: 'steamowned-launcher__label' });
  els.launcher.appendChild(els.launcherLabel);

  els.panel = h('div', { class: 'steamowned-panel', hidden: '' });
  els.root = h('div', { class: 'steamowned-root' }, els.panel, els.launcher);
  document.body.appendChild(els.root);

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !els.panel.hidden) closePanel();
  });

  // Prevent panel from closing when clicking a button inside
  let clickedInside = false;
  document.addEventListener('click', e => {
    clickedInside = els.root.contains(e.target);
  }, true);
  document.addEventListener('click', () => {
    if (!els.panel.hidden && !clickedInside) closePanel();
  });

  onStateChange(renderPanel);
  renderPanel();
}

function togglePanel() { els.panel.hidden ? openPanel() : closePanel(); }
function openPanel()  { els.panel.hidden = false; renderPanel(); }
function closePanel() { els.panel.hidden = true; }

/** Humble's library page. Browsing there does not reload the page, so ask each time. */
function onLibraryPage() { return location.pathname === store.libraryPath; }

function renderPanel() {
  const rec = state.record;

  els.launcher.classList.toggle('steamowned-launcher--connected', !!rec);
  els.launcherLabel.textContent =
    state.syncing            ? 'Syncing…' :
    onLibraryPage()          ? downloadLabel('Download library') :
    !rec                     ? 'Connect Steam' :
    state.stats.owned > 0    ? `${formatCount(state.stats.owned)} owned here` :
                               'Steam library';

  els.panel.textContent = '';
  if (updateAvailable()) els.panel.appendChild(updateNotice());
  if (onLibraryPage()) els.panel.appendChild(downloadView());
  els.panel.appendChild(rec ? connectedView(rec) : connectView());
}

/**
 * Clicking a .user.js link makes the userscript manager offer to install it,
 * so this link is the update button -- no separate mechanism needed.
 */
function updateNotice() {
  return h('a', {
    class: 'steamowned-update',
    href: URL_SCRIPT,
    target: '_blank',
    rel: 'noopener noreferrer',
    title: `You have ${VERSION}`,
  },
    h('span', { class: 'steamowned-update__dot' }),
    h('span', { text: `Version ${state.latestVersion} available \u2014 update` }));
}

function downloadLabel(idle) {
  const { page, pages, again } = state.download ?? {};
  if (!pages) return idle;
  if (pages === 1) return 'Reading your library…'; // how many parts is not known at first
  return `${again ? 'Checking' : 'Reading'} part ${page} of ${pages}…`;
}

function downloadView() {
  const { pages, saved, total, error } = state.download ?? {};
  const body = h('div', { class: 'steamowned-panel__body' });

  body.appendChild(h('h2', { class: 'steamowned-title', text: 'Download your Humble library' }));
  body.appendChild(h('p', { class: 'steamowned-copy', text:
    'Saves the list on this page as a spreadsheet (CSV): status, key, expiry date and ' +
    'whether you own it on Steam. Your search and filters apply. It never reveals a key.' }));

  if (error) {
    body.appendChild(h('div', { class: 'steamowned-alert' }, h('span', { text: error })));
  }
  if (saved != null) {
    body.appendChild(h('p', { class: 'steamowned-copy', text:
      `Saved ${formatCount(saved)} ${saved === 1 ? 'item' : 'items'}. The file has your keys in it, so keep it private.`
      + (saved < total ? ` Humble counts ${formatCount(total)}, so some may be missing: try again later.` : '') }));
  }

  const button = h('button', {
    class: 'steamowned-btn steamowned-btn--primary', type: 'button',
    text: downloadLabel('Download CSV'),
    onclick: downloadFromPanel,
  });
  if (pages) button.disabled = true;
  body.appendChild(h('div', { class: 'steamowned-actions' }, button));
  return body;
}

function displayControl() {
  const wrap = h('div', { class: 'steamowned-modes' });
  wrap.appendChild(h('span', { class: 'steamowned-modes__label', text: 'Owned games' }));

  const group = h('div', { class: 'steamowned-modes__group' });
  for (const [value, label, hint] of DISPLAY_MODES) {
    const active = state.settings.ownedDisplay === value;
    group.appendChild(h('button', {
      class: 'steamowned-mode' + (active ? ' is-active' : ''),
      type: 'button',
      title: hint,
      text: label,
      onclick: () => setDisplayMode(value),
    }));
  }
  wrap.appendChild(group);

  if (state.settings.ownedDisplay === 'hidden') {
    wrap.appendChild(h('p', { class: 'steamowned-modes__note', text:
      state.stats.hidden
        ? `${formatCount(state.stats.hidden)} hidden on this page.`
        : 'Nothing hidden on this page yet.' }));
    wrap.appendChild(h('p', { class: 'steamowned-modes__note', text:
      'Uncertain matches are dimmed rather than hidden, so a game you may not ' +
      'own never disappears silently.' }));
  }
  return wrap;
}

async function setDisplayMode(mode) {
  if (state.settings.ownedDisplay === mode) return;
  setState({ settings: { ...state.settings, ownedDisplay: mode } });
  await saveSettings();
  rescanAll();      // reapplies badges and treatments from scratch
}

/** You may have closed the panel while waiting, so a failure opens it again. */
async function refreshFromPanel() {
  await refresh();
  if (state.error) openPanel();
}

async function downloadFromPanel() {
  await downloadLibrary();
  if (state.download.error && onLibraryPage()) openPanel(); // elsewhere it would open without a word about it
}

function connectView() {
  const body = h('div', { class: 'steamowned-panel__body' });

  body.appendChild(h('h2', { class: 'steamowned-title', text: 'Connect your Steam library' }));
  body.appendChild(h('p', { class: 'steamowned-copy', text:
    'Sign in to Steam in this browser, then connect. Your library is read from ' +
    'your own Steam session - no API key, no profile URL, and private libraries work too.' }));

  if (state.error) {
    body.appendChild(errorAlert());
  }

  const connect = h('button', {
    class: 'steamowned-btn steamowned-btn--primary', type: 'button',
    text: state.syncing ? 'Connecting…' : 'Connect Steam',
    onclick: refreshFromPanel,
  });
  if (state.syncing) connect.disabled = true;

  body.appendChild(h('div', { class: 'steamowned-actions' }, connect));
  body.appendChild(signInLink('Not signed in? Open Steam →'));
  body.appendChild(h('p', { class: 'steamowned-fineprint', text:
    'Your library never leaves this browser.' }));
  body.appendChild(diagnosticsSection());
  return body;
}

function connectedView(rec) {
  const body = h('div', { class: 'steamowned-panel__body' });

  body.appendChild(h('div', { class: 'steamowned-status' },
    h('span', { class: 'steamowned-check', text: '✓' }),
    h('span', { text: 'Steam connected' })));

  if (rec.persona) {
    body.appendChild(h('p', { class: 'steamowned-persona', text: rec.persona }));
  }
  body.appendChild(h('p', { class: 'steamowned-count', text: `${formatCount(rec.games.length)} games found` }));
  body.appendChild(h('p', { class: 'steamowned-sub', text: `Last synced: ${formatAgo(rec.syncedAt)}` }));
  body.appendChild(h('p', { class: 'steamowned-sub', text:
    `${formatCount(state.stats.owned)} of ${formatCount(state.stats.seen)} items on this page`
    + (state.stats.hidden ? ` \u00b7 ${formatCount(state.stats.hidden)} hidden` : '') }));

  if (state.error) {
    body.appendChild(errorAlert());
  }

  body.appendChild(displayControl());

  const refreshBtn = h('button', {
    class: 'steamowned-btn', type: 'button',
    text: state.syncing ? 'Refreshing…' : 'Refresh library',
    onclick: refreshFromPanel,
  });
  if (state.syncing) refreshBtn.disabled = true;

  const disconnect = h('button', {
    class: 'steamowned-btn steamowned-btn--ghost', type: 'button', text: 'Disconnect',
    onclick: disconnectLibrary,
  });

  body.appendChild(h('div', { class: 'steamowned-actions' }, refreshBtn, disconnect));
  body.appendChild(h('p', { class: 'steamowned-fineprint', text:
    'To use a different account, switch accounts on Steam, then refresh.' }));
  body.appendChild(diagnosticsSection());
  return body;
}

function signInLink(text) {
  return h('a', { class: 'steamowned-link', href: URL_LOGIN, target: '_blank', rel: 'noopener', text });
}

function errorAlert() {
  const alert = h('div', { class: 'steamowned-alert' },
    h('strong', { text: state.error.title }),
    h('span', { text: state.error.detail }));

  if (state.error.signIn) {
    alert.appendChild(h('br'));
    alert.appendChild(signInLink('Sign in to Steam →'));
  }
  if (state.error.report) {
    alert.appendChild(h('br'));
    alert.appendChild(issueLink('Sync failed: ' + String(state.error.detail).slice(0, 80)));
  }
  return alert;
}

function issueLink(title) {
  return h('a', {
    class: 'steamowned-link',
    href: issueUrl(title, reportBody()),
    target: '_blank',
    rel: 'noopener noreferrer',
    text: 'Report this on GitHub \u2192',
  });
}

/** "Run connection test" button plus its results. Shown in both panel states. */
function diagnosticsSection() {
  const wrap = h('div', { class: 'steamowned-diag' });

  const btn = h('button', {
    class: 'steamowned-linkbtn', type: 'button',
    text: state.testing ? 'Testing…' : 'Run connection test',
    onclick: runConnectionTest,
  });
  if (state.testing) btn.disabled = true;
  wrap.appendChild(btn);

  if (!state.test) return wrap;

  const { probes, verdict } = state.test;
  const rows = h('div', { class: 'steamowned-diag__rows' });
  for (const r of probes) {
    const status = r.ok
      ? `ok (${r.status})`
          + (r.ownedCount != null ? ` \u00b7 ${r.ownedCount} owned` : '')
          + (r.note ? ` \u00b7 ${r.note}` : '')
      : r.status ? `${r.kind} (${r.status})`
                 : `blocked (${r.kind}, status 0)`;
    rows.appendChild(h('div', { class: 'steamowned-diag__row' },
      h('span', { class: 'steamowned-diag__host', text: r.label || r.host }),
      h('span', { class: 'steamowned-diag__state' +
        (r.ok ? ' is-ok' : r.informational ? ' is-muted' : ' is-bad'), text: status })));
  }
  wrap.appendChild(rows);
  wrap.appendChild(h('p', { class: 'steamowned-diag__verdict steamowned-diag__verdict--' + verdict.level, text: verdict.text }));
  if (verdict.report) {
    wrap.appendChild(issueLink('Connection test: ' + verdict.text.slice(0, 80)));
  }

  // When the games page did not parse, show what it actually contains so the
  // details can be copied straight into an issue.
  const hints = state.test.byKey && state.test.byKey.feed && state.test.byKey.feed.hints;
  if (hints) {
    const lines = [
      `length: ${hints.length}`,
      `title: ${hints.title}`,
      `opens with: ${hints.opensWith}`,
      `scripts: ${hints.scriptCount}`,
      `cdn appids: ${hints.cdnAppIds}`,
      `store link appids: ${hints.storeLinkIds}`,
      `probes found: ${hints.probesFound.join(', ') || 'none'}`,
      `game ids: ${hints.gameIds.join(', ') || 'none'}`,
      `big data attrs: ${hints.bigDataAttrs.join(', ') || 'none'}`,
      `big vars: ${hints.bigVars.join(', ') || 'none'}`,
      'biggest scripts:',
      ...hints.biggestScripts.map(x => '  ' + x),
    ];
    wrap.appendChild(h('p', { class: 'steamowned-diag__label', text: 'Page structure' }));
    wrap.appendChild(h('pre', { class: 'steamowned-diag__pre', text: lines.join('\n') }));
  }

  return wrap;
}
