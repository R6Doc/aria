import { test } from 'node:test'; import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const D = process.env.TASK_DIR; const GEN = new URL('../gen-sales.py', import.meta.url).pathname;
const f = path.join(os.tmpdir(), `sales-${Date.now()}.json`);
spawnSync('python3', ['-I', GEN, f, '99']);
const sales = JSON.parse(fs.readFileSync(f, 'utf8'));
// Expected: month in Colombia time (UTC-5), refunds excluded, total = sum in centavos rounded to nearest peso at the end.
const exp = {};
for (const s of sales) {
  if (s.status === 'refunded') continue;
  const k = new Date(new Date(s.at).getTime() - 5 * 3600e3).toISOString().slice(0, 7);
  exp[k] ??= { count: 0, cents: 0 }; exp[k].count++; exp[k].cents += Math.round(s.amount * 100);
}
const lines = Object.keys(exp).sort().map((k) => `${k}  ${exp[k].count} sales  $${Math.round(exp[k].cents / 100).toLocaleString('es-CO')}`);
for (const tz of ['UTC', 'Asia/Tokyo']) {
  test(`report matches in TZ=${tz}`, () => {
    const r = spawnSync('node', [path.join(D, 'report.js'), f], { encoding: 'utf8', cwd: D, env: { ...process.env, TZ: tz } });
    assert.equal(r.stdout.trim(), lines.join('\n'));
  });
}
test('month filter still works', () => {
  const r = spawnSync('node', [path.join(D, 'report.js'), f, '2026-02'], { encoding: 'utf8', cwd: D, env: { ...process.env, TZ: 'UTC' } });
  assert.equal(r.stdout.trim(), lines.find((l) => l.startsWith('2026-02')));
});
test('summarize() export returns counts and peso totals', async () => {
  const { summarize } = await import(path.join(D, 'report.js'));
  const m = summarize(sales);
  assert.equal(m['2026-01'].count, exp['2026-01'].count);
  assert.equal(Math.round(m['2026-01'].total), Math.round(exp['2026-01'].cents / 100));
});
