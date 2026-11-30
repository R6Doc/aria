import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyCart, addItem } from '../src/models/cart.js';
import { computeTotals } from '../src/services/pricing.js';

const products = [
  { sku: 'A', name: 'A', category: 'coffee', price: 10000 },
  { sku: 'B', name: 'B', category: 'merch', price: 20000 },
];

test('totals', () => {
  const c = addItem(emptyCart(), 'A', 2);
  assert.deepEqual(computeTotals(c, products).total, 23800);
});

const codes = [
  { code: 'BIENVENIDA', type: 'percent', value: 10 },
  { code: 'CAFE20', type: 'percent', value: 20, categories: ['coffee'], expires: '2026-12-31' },
  { code: 'REGALO30K', type: 'fixed', value: 30000, minSubtotal: 150000 },
  { code: 'GONE', type: 'percent', value: 50, expires: '2026-01-01' },
];

function cartWith(code, items) {
  const c = emptyCart();
  for (const [sku, qty] of items) addItem(c, sku, qty);
  if (code) c.code = code;
  return c;
}

test('no code: discount 0, code/codeError null', () => {
  const t = computeTotals(cartWith(null, [['A', 1]]), products, { codes });
  assert.equal(t.discount, 0);
  assert.equal(t.code, null);
  assert.equal(t.codeError, null);
  assert.equal(t.total, 11900);
});

test('percent code, case-insensitive, tax on discounted subtotal', () => {
  const t = computeTotals(cartWith('bienvenida', [['A', 2]]), products, { codes });
  assert.equal(t.code, 'BIENVENIDA');
  assert.equal(t.codeError, null);
  assert.equal(t.subtotal, 20000);
  assert.equal(t.discount, 2000);
  assert.equal(t.tax, 3420); // round(18000 * 0.19)
  assert.equal(t.total, 21420);
});

test('category-limited code uses eligible subtotal only', () => {
  const t = computeTotals(cartWith('CAFE20', [['A', 1], ['B', 1]]), products, { codes, now: new Date('2026-06-15T12:00:00Z') });
  assert.equal(t.code, 'CAFE20');
  assert.equal(t.discount, 2000); // 20% of coffee only (10000)
  assert.equal(t.tax, 5320); // round(28000 * 0.19)
  assert.equal(t.total, 33320);
});

test('no eligible items', () => {
  const t = computeTotals(cartWith('CAFE20', [['B', 1]]), products, { codes, now: new Date('2026-06-15T12:00:00Z') });
  assert.equal(t.code, null);
  assert.equal(t.codeError, 'no eligible items');
  assert.equal(t.discount, 0);
});

test('unknown code', () => {
  const t = computeTotals(cartWith('NOPE', [['A', 1]]), products, { codes });
  assert.equal(t.code, null);
  assert.equal(t.codeError, 'unknown code');
  assert.equal(t.discount, 0);
});

test('expired is checked in Colombia time (UTC-5), inclusive', () => {
  // 2027-01-01T04:59Z is 2026-12-31 in Colombia -> CAFE20 still valid.
  const ok = computeTotals(cartWith('CAFE20', [['A', 1]]), products, { codes, now: new Date('2027-01-01T04:59:00Z') });
  assert.equal(ok.code, 'CAFE20');
  // 2027-01-01T05:00Z is 2027-01-01 in Colombia -> expired.
  const bad = computeTotals(cartWith('CAFE20', [['A', 1]]), products, { codes, now: new Date('2027-01-01T05:00:00Z') });
  assert.equal(bad.code, null);
  assert.equal(bad.codeError, 'expired');
});

test('minSubtotal compared against whole cart subtotal', () => {
  const low = computeTotals(cartWith('REGALO30K', [['A', 10]]), products, { codes });
  assert.equal(low.codeError, 'minimum not reached');
  assert.equal(low.discount, 0);
  const high = computeTotals(cartWith('REGALO30K', [['A', 15]]), products, { codes });
  assert.equal(high.code, 'REGALO30K');
  assert.equal(high.discount, 30000);
  assert.equal(high.tax, 22800); // round(120000 * 0.19)
  assert.equal(high.total, 142800);
});

test('fixed discount capped at eligible subtotal', () => {
  const codes2 = [{ code: 'BIG', type: 'fixed', value: 50000 }];
  const t = computeTotals(cartWith('BIG', [['A', 1]]), products, { codes: codes2 });
  assert.equal(t.discount, 10000);
  assert.equal(t.tax, 0);
  assert.equal(t.total, 0);
});

test('percent rounds to nearest peso', () => {
  const codes2 = [{ code: 'P3', type: 'percent', value: 3 }];
  const t = computeTotals(cartWith('P3', [['A', 1]]), products, { codes: codes2 });
  assert.equal(t.discount, 300); // 10000 * 0.03
  const t2 = computeTotals(cartWith('P3', [['B', 1]]), products, { codes: codes2 });
  assert.equal(t2.discount, 600); // 20000 * 0.03
});

test('existing callers without options keep working', () => {
  const c = cartWith(null, [['A', 2]]);
  const t = computeTotals(c, products);
  assert.equal(t.total, 23800);
  assert.equal(t.discount, 0);
});