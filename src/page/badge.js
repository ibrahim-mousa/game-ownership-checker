import { displayClassFor } from '../settings.js';
import { store } from '../stores/index.js';

const STEAM_MARK = 'M11.98 0C5.67 0 .5 4.87 0 11.05l6.44 2.66a3.4 3.4 0 0 1 1.9-.59l2.87-4.15v-.06a4.55 4.55 0 1 1 4.55 4.55h-.11l-4.09 2.92c0 .05.01.1.01.15a3.42 3.42 0 0 1-6.78.66L.06 15.3A12 12 0 1 0 11.98 0zm-4.4 18.2l-1.48-.61a2.57 2.57 0 0 0 4.74-1.4 2.56 2.56 0 0 0-3.53-2.38l1.53.63a1.89 1.89 0 1 1-1.45 3.49l.19.08zm11.3-9.23a3.03 3.03 0 1 0-6.06 0 3.03 3.03 0 0 0 6.06 0zm-5.3 0a2.28 2.28 0 1 1 4.55 0 2.28 2.28 0 0 1-4.56 0z';

export function steamIcon(cls) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  if (cls) svg.setAttribute('class', cls);
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', STEAM_MARK);
  path.setAttribute('fill', 'currentColor');
  svg.appendChild(path);
  return svg;
}

export function makeBadge(match, variant) {
  const badge = document.createElement('div');
  const classes = ['steamowned-badge'];
  if (variant) classes.push('steamowned-badge--' + variant);
  if (!match.certain) classes.push('steamowned-badge--soft');
  badge.className = classes.join(' ');

  badge.appendChild(steamIcon('steamowned-badge__icon'));

  const label = document.createElement('span');
  // Only claim ownership when the titles actually matched. An edition or
  // subtitle match means you own *a* version of this game, which is not the
  // same as owning the product being sold.
  label.textContent = match.certain ? 'Owned on Steam' : 'Base game owned';
  badge.appendChild(label);

  badge.title = (match.name
    ? `Steam: “${match.name}”`
    : 'Owned on Steam')
    + `\n${match.how}`
    + (match.certain ? '' : '\nThis is not necessarily the same edition.');
  return badge;
}

// Void elements cannot have children. appendChild() on an <img> succeeds in
// the DOM API and silently renders nothing, so a badge parented to one is
// created, counted, and invisible. Image containers and images share naming
// conventions ('.entity-image-container' vs '.entity-image'), which makes
// this very easy to hit.
export const VOID_TAGS = /^(?:img|input|br|hr|source|track|area|base|col|embed|link|meta|param|wbr)$/i;

function badgeHost(card, adapter) {
  for (const sel of adapter.anchor) {
    const el = card.querySelector(sel);
    if (!el) continue;
    if (VOID_TAGS.test(el.tagName)) continue;
    // Never turn a link into the positioning context. Humble wraps card art
    // in an <a>, and badgeCard() gives its host `position: relative` -- which
    // makes that link the containing block. A right-anchored badge then lands
    // against the link's box instead of the card's and is clipped away.
    // Left-anchoring hid this, because it extended inwards.
    if (/^a$/i.test(el.tagName)) continue;
    return el;
  }
  return card;
}

export function badgeCard(card, adapter, match) {
  const host = badgeHost(card, adapter);
  const cs = getComputedStyle(host);
  if (cs.position === 'static') host.style.position = 'relative';
  host.appendChild(makeBadge(match, adapter.variant));
  card.classList.add('steamowned-match');

  const treatment = displayClassFor(match, store.neverHideIn && card.closest(store.neverHideIn));
  if (treatment) card.classList.add(treatment);
}
