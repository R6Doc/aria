import { test } from 'node:test'; import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const D = process.env.TASK_DIR; const GEN = new URL('../gen-messy.py', import.meta.url).pathname;
for (const seed of [2, 3]) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'messy-'));
  spawnSync('python3', ['-I', GEN, dir + '/in.csv', dir + '/exp.json', String(seed)]);
  const exp = JSON.parse(fs.readFileSync(dir + '/exp.json', 'utf8'));
  const r = spawnSync('python3', [path.join(D, 'clean.py'), dir + '/in.csv', dir + '/out.json'], { encoding: 'utf8' });
  let got = null;
  try { got = JSON.parse(fs.readFileSync(dir + '/out.json', 'utf8')); } catch {}
  test(`seed ${seed}: counts`, () => { assert.ok(got, r.stderr); assert.deepEqual([got.rows_read, got.duplicates, got.invalid], [exp.rows_read, exp.duplicates, exp.invalid]); });
  test(`seed ${seed}: by_city`, () => {
    assert.ok(got, r.stderr);
    assert.deepEqual(Object.keys(got.by_city), Object.keys(exp.by_city));
    for (const c of Object.keys(exp.by_city)) {
      assert.deepEqual(Object.keys(got.by_city[c]), Object.keys(exp.by_city[c]), c);
      for (const m of Object.keys(exp.by_city[c])) assert.ok(Math.abs(got.by_city[c][m] - exp.by_city[c][m]) < 0.006, `${c} ${m}: ${got.by_city[c][m]} != ${exp.by_city[c][m]}`);
    }
  });
  test(`seed ${seed}: grand total`, () => { assert.ok(got); assert.ok(Math.abs(got.grand_total - exp.grand_total) < 0.006, `${got.grand_total} != ${exp.grand_total}`); });
}
