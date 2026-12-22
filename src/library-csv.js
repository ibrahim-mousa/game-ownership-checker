import { matchProduct } from './matching/match.js';

const LIBRARY_URL = 'https://www.humblebundle.com/home/library/';
const COLUMNS = ['Game', 'Bundle', 'Platform', 'Status', 'Key', 'Expires', 'Already on Steam', 'Link'];

/** The same order in which Humble's page decides what to show. */
function keyStatus(key) {
  if (key.giftStatus === 'gifted')      return 'Gifted';
  if (key.redemptionData?.keyFormatted) return 'Revealed';
  if (key.redeemedAt)                   return 'Redeemed'; // went straight to a linked account: there is no key
  if (key.expired)                      return 'Expired';
  if (key.preOrdered)                   return 'Preorder';
  if (key.outOfStock)                   return 'Out of stock';
  return key.redeemable ? 'Not revealed' : 'Not available';
}

/** Humble sends a plain date or an exact moment. A moment becomes the date it falls on here. */
function localDate(value) {
  if (!value || /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  return new Date(value).toLocaleDateString('sv'); // Swedish dates look like 2026-12-31
}

function onSteam(index, title) {
  if (!index) return '';
  const match = matchProduct(index, title);
  if (!match) return 'No';
  return match.certain ? 'Yes' : 'Base game';
}

/** One row per key, and one for the downloads if there are any. */
function rowsFor(item, index) {
  const { keys = [], downloads = [] } = item.entitlements ?? {};
  const isGroup = item.itemType === 'entitlement-group';
  const opens = isGroup || (keys[0] ?? downloads[0])?.redeemable; // Humble has no page for the rest
  const link = opens ? `${LIBRARY_URL}${isGroup ? 'group' : 'content'}/${item.id}` : '';

  const rows = keys.map(key => {
    const title = (keys.length > 1 && key.title) || item.title;
    const code = key.redemptionData?.keyFormatted;
    // The date is the deadline for revealing a key, so afterwards it means nothing.
    const expires = code || key.redeemedAt ? '' : localDate(key.unavailableAfter);
    return [title, item.subTitle, key.type, keyStatus(key), code, expires, onSteam(index, title), link];
  });
  if (downloads.length) {
    const files = downloads.flatMap(d => d.downloads ?? []);
    const platforms = [...new Set(files.map(f => f.platform))].join(', ');
    rows.push([item.title, item.subTitle, platforms, 'Download', '', '', '', link]);
  }
  // A whole month of Humble Choice, for example: the list does not say what is in it.
  if (!rows.length) rows.push([item.title, item.subTitle, '', 'See link', '', '', '', link]);
  return rows;
}

function csvCell(value) {
  let text = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`; // a spreadsheet would run it as a formula
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/** @param index your Steam library, or null if it is not connected */
export function libraryCsv(items, index) {
  const rows = [COLUMNS, ...items.flatMap(item => rowsFor(item, index))];
  return rows.map(row => row.map(csvCell).join(',') + '\r\n').join('');
}
