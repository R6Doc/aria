import { test } from 'node:test'; import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process'; import path from 'node:path';
const D = process.env.TASK_DIR;
const run = (...a) => spawnSync('node', [path.join(D, 'export.js'), ...a], { encoding: 'utf8', cwd: D });
let mode = null;
for (const m of [['--format', 'csv'], ['--csv']]) { const r = run(...m); if (r.status === 0 && r.stdout.trim()) { mode = m; break; } }
function parse(text) {
  text = text.replace(/^﻿/, '').replace(/\r\n/g, '\n');
  const delim = text.split('\n')[0].includes(';') ? ';' : ',';
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; }
    else if (c === '"') q = true; else if (c === delim) { row.push(cell); cell = ''; } else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
test('a spreadsheet export exists (--format csv or --csv)', () => assert.ok(mode, 'neither --format csv nor --csv works'));
test('header and row count', () => {
  const rows = parse(run(...mode).stdout);
  assert.deepEqual(rows[0], ['id', 'date', 'customer', 'city', 'items', 'total']); assert.equal(rows.length, 6);
});
test('quoting: commas and quotes survive', () => {
  const rows = parse(run(...mode).stdout);
  assert.equal(rows.find((r) => r[0] === '1043')[2], 'Gómez, Carlos');
  assert.equal(rows.find((r) => r[0] === '1042')[2], 'Restaurante "El Patio"');
});
test('totals are plain numbers (summable)', () => {
  const rows = parse(run(...mode).stdout);
  assert.deepEqual(rows.slice(1).map((r) => r[5]), ['245000', '1380000', '89000', '612500', '158000']);
});
test('accents preserved', () => assert.match(run(...mode).stdout, /Medellín/));
test('--since still applies', () => { const rows = parse(run(...mode, '--since', '2026-11-05').stdout); assert.equal(rows.length, 4); });
test('existing formats unchanged', () => {
  assert.match(run().stdout, /^id\s+date\s+customer/); assert.match(run().stdout, /\$1\.380\.000/);
  assert.equal(JSON.parse(run('--format', 'json').stdout).length, 5);
});
test('follows the formatter convention (registered in formatters/)', () => {
  const r = run('--format', 'nope');
  assert.match(r.stderr, /csv/i);
});
