import { REQ_TIMEOUT, warn } from './config.js';

const GMAPI = (typeof GM !== 'undefined') ? GM : null;

// Violentmonkey/Tampermonkey sandbox the script when any @grant is used, so
// plain `window` is a proxy. This is the window the page itself uses.
export const pageWindow = (typeof unsafeWindow !== 'undefined') ? unsafeWindow : globalThis;

export async function storageGet(key) {
  try {
    if (typeof GM_getValue === 'function') return await GM_getValue(key, null);
    if (GMAPI && GMAPI.getValue) return await GMAPI.getValue(key, null);
  } catch (e) { warn('storage read failed, falling back to localStorage', e); }
  try { return localStorage.getItem(key); } catch { return null; }
}

export async function storageSet(key, value) {
  try {
    if (typeof GM_setValue === 'function') return await GM_setValue(key, value);
    if (GMAPI && GMAPI.setValue) return await GMAPI.setValue(key, value);
  } catch (e) { warn('storage write failed, falling back to localStorage', e); }
  try { localStorage.setItem(key, value); } catch { /* out of quota */ }
}

export async function storageDel(key) {
  try {
    if (typeof GM_deleteValue === 'function') return await GM_deleteValue(key);
    if (GMAPI && GMAPI.deleteValue) return await GMAPI.deleteValue(key);
  } catch (e) { warn('storage delete failed', e); }
  try { localStorage.removeItem(key); } catch { /* ignore */ }
}

function getXhr() {
  if (typeof GM_xmlhttpRequest === 'function') return GM_xmlhttpRequest;
  if (GMAPI && GMAPI.xmlHttpRequest) return GMAPI.xmlHttpRequest.bind(GMAPI);
  return null;
}

function hostOf(url) {
  try { return new URL(url).host; } catch { return url; }
}

/**
 * Managers report cross-origin failures through `onerror` with almost no
 * context, so squeeze out whatever the response object carries. A blocked
 * @connect permission looks like status 0 with an empty readyState; a real
 * network failure usually carries an `error` string.
 */
function describeFailure(kind, r, host) {
  const bits = [];
  if (r) {
    if (r.error)               bits.push('error=' + r.error);
    if (r.status)              bits.push('status=' + r.status + (r.statusText ? ' ' + r.statusText : ''));
    else if (r.status === 0)   bits.push('status=0 (request never left the browser)');
    if (r.readyState != null)  bits.push('readyState=' + r.readyState);
    if (r.finalUrl)            bits.push('finalUrl=' + r.finalUrl);
  }
  return `${kind} ${host}` + (bits.length ? ` - ${bits.join(', ')}` : '') +
         '. Run steamowned.debugFetch() in the console for the full response.';
}

/**
 * Like request(), but never rejects: it always resolves to a plain report.
 * Used by the connection test, where a failure IS the result we want to see.
 */
export function probeRequest(url) {
  const host = hostOf(url);
  const xhr = getXhr();
  if (!xhr) {
    return Promise.resolve({ host, url, kind: 'no-api', ok: false, status: null,
      detail: 'GM_xmlhttpRequest is unavailable' });
  }
  return new Promise(resolve => {
    const report = kind => r => resolve({
      host, url, kind,
      ok: kind === 'onload' && r && r.status > 0,
      status: r ? r.status : null,
      statusText: r ? r.statusText : null,
      readyState: r ? r.readyState : null,
      finalUrl: r ? r.finalUrl : null,
      error: r ? r.error : null,
      body: (r && r.responseText) ? r.responseText.slice(0, 400) : null,
      raw: r,
    });
    xhr({
      method: 'GET', url, timeout: REQ_TIMEOUT, anonymous: false,
      onload: report('onload'), onerror: report('onerror'),
      ontimeout: report('ontimeout'), onabort: report('onabort'),
    });
  });
}

export function request(url) {
  const xhr = getXhr();
  if (!xhr) {
    return Promise.reject(new Error(
      'GM_xmlhttpRequest is unavailable. Re-install the script so the manager grants it.'));
  }
  const host = hostOf(url);
  return new Promise((resolve, reject) => {
    xhr({
      method: 'GET',
      url,
      timeout: REQ_TIMEOUT,
      // Explicit: the whole design depends on the request carrying the user's
      // Steam session. Managers differ on the default.
      anonymous: false,
      headers: { Accept: 'text/xml,application/xml,application/json,text/html;q=0.9,*/*;q=0.8' },
      onload: r => resolve({ status: r.status, text: r.responseText || '', finalUrl: r.finalUrl || '' }),
      onerror: r => {
        warn('raw failure object for', host, r);
        reject(new Error(describeFailure('Could not reach', r, host)));
      },
      ontimeout: r => reject(new Error(describeFailure('Timed out reaching', r, host))),
      onabort:   r => reject(new Error(describeFailure('Request aborted for', r, host))),
    });
  });
}

/** Hands the browser a text file to download. */
export function saveFile(name, text) {
  // \ufeff tells Excel the text is UTF-8; without it, accents turn into garbage.
  const url = URL.createObjectURL(new Blob(['\ufeff', text], { type: 'text/csv' }));
  Object.assign(document.createElement('a'), { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60000); // some browsers read it after the click
}

export function addStyle(css) {
  if (typeof GM_addStyle === 'function') { try { return GM_addStyle(css); } catch { /* fall through */ } }
  const el = document.createElement('style');
  el.textContent = css;
  (document.head || document.documentElement).appendChild(el);
  return el;
}
