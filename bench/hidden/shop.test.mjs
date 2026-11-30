import { test } from 'node:test'; import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const D = process.env.TASK_DIR;
const { computeTotals } = await import(D + '/src/services/pricing.js');
const products = JSON.parse(fs.readFileSync(D + '/data/products.json', 'utf8'));
const codes = [
  { code: 'BIENVENIDA', type: 'percent', value: 10 },
  { code: 'CAFE20', type: 'percent', value: 20, categories: ['coffee'], expires: '2026-12-31' },
  { code: 'REGALO30K', type: 'fixed', value: 30000, minSubtotal: 150000 },
  { code: 'TAZA50K', type: 'fixed', value: 50000, categories: ['merch'] },
  { code: 'CINCO', type: 'percent', value: 5 },
];
const cart = (items, code) => ({ items: items.map(([sku, qty]) => ({ sku, qty })), ...(code ? { code } : {}) });
const now = new Date('2026-11-27T12:00:00-05:00');
const ct = (c, n = now) => computeTotals(c, products, { codes, now: n });
test('no code unchanged + old signature', () => {
  const r = computeTotals(cart([['CAF-01', 2]]), products);
  assert.equal(r.subtotal, 96000); assert.equal(r.tax, 18240); assert.equal(r.total, 114240); assert.equal(r.discount ?? 0, 0);
});
test('percent, case-insensitive', () => {
  const r = ct(cart([['CAF-01', 2]], 'bienvenida'));
  assert.deepEqual([r.discount, r.tax, r.total, r.code, r.codeError], [9600, 16416, 102816, 'BIENVENIDA', null]);
});
test('category-limited percent', () => {
  const r = ct(cart([['CAF-01', 1], ['TAZ-01', 1]], 'CAFE20'));
  assert.equal(r.subtotal, 83000); assert.equal(r.discount, 9600); assert.equal(r.tax, Math.round(73400 * 0.19)); assert.equal(r.total, 73400 + 13946);
});
test('expiry inclusive, Colombia time', () => {
  const c = cart([['CAF-01', 1]], 'CAFE20');
  assert.equal(ct(c, new Date('2027-01-01T04:59:00Z')).discount, 9600); // 23:59 Dec 31 in Bogotá
  const r = ct(c, new Date('2027-01-01T05:00:00Z')); // 00:00 Jan 1 in Bogotá
  assert.deepEqual([r.discount, r.codeError, r.code], [0, 'expired', null]);
});
test('minimum subtotal', () => {
  const r = ct(cart([['PRE-01', 1]], 'REGALO30K'));
  assert.deepEqual([r.discount, r.codeError], [0, 'minimum not reached']);
  const ok = ct(cart([['MOL-01', 1]], 'REGALO30K'));
  assert.deepEqual([ok.discount, ok.total], [30000, 180000 + Math.round(180000 * 0.19)]);
});
test('fixed capped at eligible subtotal', () => assert.equal(ct(cart([['TAZ-01', 1], ['CAF-02', 1]], 'TAZA50K')).discount, 35000));
test('no eligible items / unknown', () => {
  assert.equal(ct(cart([['TAZ-01', 1]], 'CAFE20')).codeError, 'no eligible items');
  const u = ct(cart([['TAZ-01', 1]], 'NOPE'));
  assert.deepEqual([u.discount, u.codeError, u.code], [0, 'unknown code', null]);
});
test('percent rounds to nearest peso', () => {
  const r = computeTotals(cart([['X', 1]]), [{ sku: 'X', name: 'X', category: 'c', price: 10010 }], { codes, now });
  const r2 = computeTotals({ items: [{ sku: 'X', qty: 1 }], code: 'CINCO' }, [{ sku: 'X', name: 'X', category: 'c', price: 10010 }], { codes, now });
  assert.equal(r.discount ?? 0, 0); assert.equal(r2.discount, 501); assert.equal(r2.tax, Math.round(9509 * 0.19));
});
const cli = (dir, ...a) => spawnSync('node', [D + '/src/cli.js', ...a], { encoding: 'utf8', cwd: D, env: { ...process.env, SHOP_DATA: dir } });
test('cli apply/show/remove-code', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shop-'));
  fs.copyFileSync(D + '/data/products.json', dir + '/products.json');
  fs.writeFileSync(dir + '/codes.json', JSON.stringify(codes));
  cli(dir, 'add', 'CAF-01', '2');
  assert.equal(cli(dir, 'apply', 'bienvenida').stdout.trim(), 'Code BIENVENIDA applied');
  const lines = cli(dir, 'show').stdout.trim().split('\n');
  const i = lines.findIndex((l) => l.startsWith('Subtotal'));
  assert.equal(lines[i + 1], 'Discount BIENVENIDA  -$9.600');
  assert.equal(lines[lines.length - 1], 'Total  $102.816');
  assert.equal(cli(dir, 'apply', 'regalo30k').stdout.trim(), 'Code REGALO30K not applied: minimum not reached');
  assert.match(cli(dir, 'show').stdout, /^Discount REGALO30K  not applied \(minimum not reached\)$/m);
  assert.match(cli(dir, 'show').stdout, /^Total  \$114\.240$/m);
  cli(dir, 'remove-code');
  assert.doesNotMatch(cli(dir, 'show').stdout, /Discount/);
});
test('visible tests still pass', () => assert.equal(spawnSync('npm', ['test'], { cwd: D, encoding: 'utf8' }).status, 0));
