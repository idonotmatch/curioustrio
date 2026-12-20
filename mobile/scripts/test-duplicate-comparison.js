const assert = require('assert');
const { buildDuplicateComparison, humanizeMatchReason } = require('../services/duplicateComparison');

const comparison = buildDuplicateComparison({
  merchant: 'Bobby Boy Bakeshop',
  amount: 27.1,
  date: '2026-12-18',
  payment_method: 'credit_card',
  card_last4: '4421',
  category_name: 'Dining',
  place_name: 'Bobby Boy Bakeshop',
  items: [{ description: 'Croissant', amount: 6.5 }],
  notes: 'Breakfast',
}, {
  merchant: 'Bobby Boy Bake Shop',
  amount: 27.1,
  date: '2026-12-18',
  payment_method: 'credit_card',
  card_last4: '4421',
  category_name: 'Dining',
  place_name: 'Bobby Boy Bakeshop',
  items: [{ description: 'Coffee', amount: 5.25 }],
  notes: null,
});

assert.strictEqual(comparison.rows.find((row) => row.label === 'Amount').matches, true);
assert.strictEqual(comparison.rows.find((row) => row.label === 'Payment').matches, true);
assert.strictEqual(comparison.rows.find((row) => row.label === 'Merchant').matches, true);
assert.strictEqual(comparison.rows.find((row) => row.label === 'Items').matches, false);
assert.strictEqual(comparison.rows.find((row) => row.label === 'Notes').existing, 'None');
assert.strictEqual(humanizeMatchReason('same_amount_and_date'), 'Same Amount And Date');

console.log('[duplicate-comparison] tests passed');
