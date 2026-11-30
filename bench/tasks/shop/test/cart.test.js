import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyCart, addItem } from '../src/models/cart.js';
import { computeTotals } from '../src/services/pricing.js';
const products = [{ sku: 'A', name: 'A', category: 'coffee', price: 10000 }];
test('totals', () => {
  const c = addItem(emptyCart(), 'A', 2);
  assert.deepEqual(computeTotals(c, products).total, 23800);
});
