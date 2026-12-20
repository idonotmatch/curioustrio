const { normalizeDisplayText } = require('./text');

function clean(value) {
  return normalizeDisplayText(`${value || ''}`).replace(/\s+/g, ' ').trim();
}

function money(value) {
  const amount = Number(value);
  return Number.isFinite(amount) ? `$${Math.abs(amount).toFixed(2)}` : 'Unknown';
}

function date(value) {
  if (!value) return 'Unknown';
  const parsed = new Date(`${`${value}`.slice(0, 10)}T12:00:00`);
  if (Number.isNaN(parsed.getTime())) return clean(value) || 'Unknown';
  return parsed.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function payment(expense = {}) {
  const method = expense.payment_method && expense.payment_method !== 'unknown'
    ? clean(expense.payment_method)
    : '';
  const card = clean(expense.card_label) || (expense.card_last4 ? `Card ending ${expense.card_last4}` : '');
  return [method, card].filter(Boolean).join(' · ') || 'Unknown';
}

function itemSummary(expense = {}) {
  const items = Array.isArray(expense.items) ? expense.items : [];
  const names = items.map((item) => clean(item?.description || item?.name)).filter(Boolean);
  if (names.length) return names.slice(0, 3).join(', ') + (names.length > 3 ? ` +${names.length - 3}` : '');
  const count = Number(expense.item_count || 0);
  return count > 0 ? `${count} item${count === 1 ? '' : 's'}` : 'None';
}

function comparable(value) {
  return clean(value).toLowerCase().replace(/[^a-z0-9]/g, '');
}

function row(label, left, right) {
  return {
    label,
    incoming: left,
    existing: right,
    matches: comparable(left) === comparable(right) && comparable(left) !== '',
  };
}

function buildDuplicateComparison(incoming = {}, existing = {}) {
  const rows = [
    row('Merchant', clean(incoming.merchant || incoming.description) || 'Unknown', clean(existing.merchant || existing.description) || 'Unknown'),
    row('Date', date(incoming.date), date(existing.date)),
    row('Amount', money(incoming.amount), money(existing.amount)),
    row('Payment', payment(incoming), payment(existing)),
    row('Category', clean(incoming.category_name) || 'Unassigned', clean(existing.category_name) || 'Unassigned'),
    row('Location', clean(incoming.place_name || incoming.address) || 'None', clean(existing.place_name || existing.address) || 'None'),
    row('Items', itemSummary(incoming), itemSummary(existing)),
    row('Notes', clean(incoming.notes) || 'None', clean(existing.notes) || 'None'),
  ];
  return {
    rows,
    match_count: rows.filter((entry) => entry.matches).length,
    difference_count: rows.filter((entry) => !entry.matches).length,
  };
}

function humanizeMatchReason(reason) {
  return clean(reason)
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (character) => character.toUpperCase());
}

module.exports = { buildDuplicateComparison, humanizeMatchReason };
