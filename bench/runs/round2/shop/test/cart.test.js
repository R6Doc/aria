import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyCart, addItem } from '../src/models/cart.js';
import { computeTotals } from '../src/services/pricing.js';
const products = [
  { sku: 'A', name: 'A', category: 'coffee', price: 10000 },
  { sku: 'B', name: 'B', category: 'pastry', price: 5000 },
];
const codes = [
  { code: 'BIENVENIDA', type: 'percent', value: 10 },
  { code: 'CAFE20', type: 'percent', value: 20, categories: ['coffee'], expires: '2026-12-31' },
  { code: 'REGALO30K', type: 'fixed', value: 30000, minSubtotal: 150000 },
  { code: 'GONE', type: 'percent', value: 50, expires: '2026-01-01' },
];
test('totals', () => {
  const c = addItem(emptyCart(), 'A', 2);
  assert.deepEqual(computeTotals(c, products).total, 23800);
});
test('no code: discount 0, code/codeError null', () => {
  const c = addItem(emptyCart(), 'A', 2);
  const t = computeTotals(c, products, { codes });
  assert.deepEqual(t, { ...t, discount: 0, code: null, codeError: null });
});
test('percent code, case-insensitive, tax on discounted subtotal', () => {
  const c = addItem(emptyCart(), 'A', 2);
  c.code = 'bienvenida';
  const t = computeTotals(c, products, { codes });
  assert.equal(t.code, 'BIENVENIDA');
  assert.equal(t.codeError, null);
  assert.equal(t.discount, 2000); // 10% of 20000
  assert.equal(t.tax, 3420); // round(18000 * 0.19)
  assert.equal(t.total, 21420);
});
test('categories limit the eligible subtotal', () => {
  const c = addItem(emptyCart(), 'A', 2); // 20000 coffee
  addItem(c, 'B', 1); // 5000 pastry
  c.code = 'CAFE20';
  const t = computeTotals(c, products, { codes, now: new Date('2026-06-15T12:00:00Z') });
  assert.equal(t.code, 'CAFE20');
  assert.equal(t.discount, 4000); // 20% of 20000 only
  assert.equal(t.subtotal, 25000);
  assert.equal(t.tax, 3990); // round(21000 * 0.19)
  assert.equal(t.total, 24990);
});
test('unknown code', () => {
  const c = addItem(emptyCart(), 'A', 1);
  c.code = 'NOPE';
  const t = computeTotals(c, products, { codes });
  assert.equal(t.code, null);
  assert.equal(t.codeError, 'unknown code');
  assert.equal(t.discount, 0);
});
test('expired in Colombia time (UTC-5)', () => {
  const c = addItem(emptyCart(), 'A', 1);
  c.code = 'GONE';
  // 2026-01-02 04:00 UTC = 2026-01-01 23:00 in Colombia -> still valid
  let t = computeTotals(c, products, { codes, now: new Date('2026-01-02T04:00:00Z') });
  assert.equal(t.code, 'GONE');
  assert.equal(t.discount, 5000);
  // 2026-01-02 05:00 UTC = 2026-01-02 00:00 in Colombia -> expired
  t = computeTotals(c, products, { codes, now: new Date('2026-01-02T05:00:00Z') });
  assert.equal(t.code, null);
  assert.equal(t.codeError, 'expired');
  assert.equal(t.discount, 0);
});
test('minSubtotal compared against whole cart subtotal', () => {
  const c = addItem(emptyCart(), 'A', 10); // 100000
  c.code = 'REGALO30K';
  let t = computeTotals(c, products, { codes });
  assert.equal(t.code, null);
  assert.equal(t.codeError, 'minimum not reached');
  assert.equal(t.discount, 0);
  addItem(c, 'A', 5); // 150000
  t = computeTotals(c, products, { codes });
  assert.equal(t.code, 'REGALO30K');
  assert.equal(t.discount, 30000);
  assert.equal(t.tax, 22800); // round(120000 * 0.19)
  assert.equal(t.total, 142800);
});
test('fixed discount capped at eligible subtotal', () => {
  const c = addItem(emptyCart(), 'A', 1); // 10000
  c.code = 'REGALO30K';
  const t = computeTotals(c, products, { codes });
  // minSubtotal not reached here, so use a direct fixed-vs-eligible check instead
  assert.equal(t.codeError, 'minimum not reached');
  const small = [{ code: 'X', type: 'fixed', value: 30000 }];
  c.code = 'x';
  const t2 = computeTotals(c, products, { codes: small });
  assert.equal(t2.discount, 10000); // min(30000, 10000)
});
test('no eligible items', () => {
  const c = addItem(emptyCart(), 'B', 1); // pastry only
  c.code = 'CAFE20';
  const t = computeTotals(c, products, { codes, now: new Date('2026-06-15T12:00:00Z') });
  assert.equal(t.code, null);
  assert.equal(t.codeError, 'no eligible items');
  assert.equal(t.discount, 0);
});
