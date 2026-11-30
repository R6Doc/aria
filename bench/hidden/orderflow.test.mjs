import { test } from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs';
const a = JSON.parse(fs.readFileSync(process.env.TASK_DIR + '/answer.json', 'utf8'));
const exp = {
  order1: { discount: 20000, total: 230000, emails: ['tier-upgrade', 'backorder-notice', 'order-confirmation'], points: 1030, tier: 'silver', audit: ['order.placed', 'loyalty.tier-changed', 'order.backordered'] },
  order2: { discount: 0, total: 400000, emails: ['order-confirmation'], points: 1630, tier: 'silver', audit: ['order.placed'] },
  stockAfter: { CAF: 48, PRE: 9, MUG: 0 },
};
for (const o of ['order1', 'order2']) {
  test(`${o} discount+total`, () => assert.deepEqual([a[o]?.discount ?? 0, a[o]?.total], [exp[o].discount, exp[o].total]));
  test(`${o} emails in order`, () => assert.deepEqual(a[o]?.emails, exp[o].emails));
  test(`${o} points+tier`, () => assert.deepEqual([a[o]?.points, a[o]?.tier], [exp[o].points, exp[o].tier]));
  test(`${o} audit`, () => assert.deepEqual(a[o]?.audit, exp[o].audit));
}
test('stock after', () => assert.deepEqual(a.stockAfter, exp.stockAfter));
