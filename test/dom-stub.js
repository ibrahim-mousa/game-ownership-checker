/*
 * A DOM small enough to read and real enough to matter.
 *
 * It tracks parent links (so `contains()` reflects detachment) and dispatches
 * clicks through a genuine capture-then-bubble path. Both are load-bearing:
 * the panel bug this guards against only appears when a click handler detaches
 * its own button mid-dispatch.
 */

'use strict';

function mkNode(tag) {
  return {
    tagName: tag,
    children: [], parent: null,
    attrs: {}, style: {}, dataset: {},
    className: '', hidden: false, disabled: false, offsetWidth: 100,
    listeners: { capture: {}, bubble: {} },
    classList: { toggle() {}, add() {}, remove() {}, contains() { return false; } },

    setAttribute(k, v) { this.attrs[k] = v; if (k === 'hidden') this.hidden = true; },
    getAttribute(k) { return this.attrs[k] ?? null; },
    addEventListener(type, fn, capture) {
      const bucket = capture ? this.listeners.capture : this.listeners.bubble;
      (bucket[type] ||= []).push(fn);
    },
    appendChild(child) { child.parent = this; this.children.push(child); return child; },
    insertAdjacentElement(_where, node) { return node; },
    remove() {
      if (this.parent) this.parent.children = this.parent.children.filter(c => c !== this);
      this.parent = null;
    },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    closest(selector) {
      for (let n = this; n; n = n.parent) if (selector.split(',').some(s => matchesStep(n, s.trim()))) return n;
      return null;
    },
    contains(other) { for (let n = other; n; n = n.parent) if (n === this) return true; return false; },

    get textContent() { return (this._text ?? '') + this.children.map(c => c.textContent).join(' '); },
    set textContent(v) {
      this._text = v;
      this.children.forEach(c => { c.parent = null; });
      this.children = [];
    },
  };
}

function pathTo(node) {
  const out = [];
  for (let n = node; n; n = n.parent) out.push(n);
  return out.reverse();
}

/** Fires a click with a real capture (root→target) then bubble (target→root) pass. */
function dispatchClick(target) {
  const event = { type: 'click', target };
  const path = pathTo(target);
  for (const n of path) (n.listeners.capture.click || []).forEach(fn => fn(event));
  for (const n of path.slice().reverse()) (n.listeners.bubble.click || []).forEach(fn => fn(event));
}

/** Depth-first search over the stub tree. */
function find(node, predicate) {
  if (predicate(node)) return node;
  for (const child of node.children) {
    const hit = find(child, predicate);
    if (hit) return hit;
  }
  return null;
}

/** One selector step: tag, *, #id, .class, [attr], [attr="v"], [attr*="v"], :not(...). */
function matchesStep(node, step) {
  return step.match(/^[\w-]+|\*|:not\([^)]+\)|[.#][\w-]+|\[[^\]]+\]/g).every(part => {
    if (part === '*') return true;
    if (part[0] === ':') return !matchesStep(node, part.slice(5, -1));
    if (part[0] === '#') return node.attrs.id === part.slice(1);
    if (part[0] === '.') return node.className.split(/\s+/).includes(part.slice(1));
    if (part[0] !== '[') return node.tagName === part;
    const [, name, op, want] = part.match(/^\[([\w-]+)(?:(\*?=)"(.*)")?\]$/);
    const key = name.replace(/^data-/, '').replace(/-(\w)/g, (_, c) => c.toUpperCase());
    const have = node.attrs[name] ?? node.dataset[key];
    return have != null && (!op || (op === '=' ? have === want : have.includes(want)));
  });
}

/** querySelectorAll for the selectors the page adapters use: steps joined by " " or " + ". */
function query(root, selector) {
  const test = (node, steps) => {
    if (!node || !matchesStep(node, steps.at(-1))) return false;
    const rest = steps.slice(0, -1);
    if (!rest.length) return true;
    if (rest.at(-1) === '+') {
      const siblings = node.parent ? node.parent.children : [];
      return test(siblings[siblings.indexOf(node) - 1], rest.slice(0, -1));
    }
    for (let up = node.parent; up; up = up.parent) if (test(up, rest)) return true;
    return false;
  };
  const found = [];
  const walk = node => node.children.forEach(child => {
    if (selector.split(',').some(s => test(child, s.trim().split(/\s+/)))) found.push(child);
    walk(child);
  });
  walk(root);
  return found;
}

/** Installs the globals the userscript expects. `xhr` fakes GM_xmlhttpRequest, `hostname` picks the store. */
function installGlobals({ xhr, hostname = 'www.humblebundle.com' } = {}) {
  const document = mkNode('#document');
  Object.assign(document, {
    createElement: mkNode,
    createElementNS: (_ns, tag) => mkNode(tag),
    querySelector: () => null,
    querySelectorAll: () => [],
    readyState: 'complete',
    head: mkNode('head'),
    documentElement: mkNode('html'),
  });
  document.body = document.appendChild(mkNode('body'));

  global.document = document;
  global.getComputedStyle = () => ({ position: 'static' });
  global.MutationObserver = class { observe() {} };
  global.location = { hostname, pathname: '/store' };
  global.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  global.GM_addStyle = () => {};
  global.navigator ??= { userAgent: 'test-agent' }; // newer Node has its own, and it is read-only
  global.GM_xmlhttpRequest = xhr
    || (opts => setTimeout(() => opts.onerror({ status: 0, readyState: 4 }), 0));

  return document;
}

module.exports = { mkNode, dispatchClick, find, query, installGlobals };
