import { test } from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs';
const raw = fs.readFileSync(process.env.TASK_DIR + '/email.md', 'utf8').replace(/\r/g, '').trim();
const lines = raw.split('\n');
const blocks = raw.split(/\n\s*\n/).map((b) => b.trim()).filter(Boolean);
test('subject line', () => {
  assert.match(lines[0], /^Asunto: \S/);
  assert.ok(lines[0].slice('Asunto: '.length).length <= 60, `subject is ${lines[0].length - 8} chars`);
});
test('structure: subject, 2 paragraphs, 4-item list, 1 paragraph, signature', () => {
  // The subject may be its own block or the first line of the first block.
  const body = blocks[0] === lines[0] ? blocks.slice(1) : [blocks[0].split('\n').slice(1).join('\n').trim(), ...blocks.slice(1)];
  assert.equal(body[body.length - 1], 'Equipo Oakline');
  const parts = body.slice(0, -1);
  const isList = (b) => b.split('\n').every((l) => l.startsWith('- '));
  assert.equal(parts.length, 4, `expected 4 blocks between subject and signature, got ${parts.length}`);
  assert.deepEqual(parts.map(isList), [false, false, true, false]);
  assert.equal(parts[2].split('\n').length, 4);
  const feats = [/nogal|walnut|madera/i, /led|regulable|intensidad|dimm/i, /1[.,]60|altura|alto/i, /lino|pantalla/i, /garant[ií]a/i, /env[ií]o|entrega|domicilio/i];
  for (const item of parts[2].split('\n')) assert.ok(feats.some((r) => r.test(item)), `not one of the features: ${item}`);
});
test('price exact', () => assert.ok(raw.includes('189.000 COP')));
test('no exclamation marks', () => assert.doesNotMatch(raw, /[!¡]/));
test('<= 180 words', () => { const n = raw.split(/\s+/).filter(Boolean).length; assert.ok(n <= 180, `${n} words`); });
test('last line', () => assert.equal(lines[lines.length - 1], 'Equipo Oakline'));
test('banned word, Spanish', () => { assert.doesNotMatch(raw, /incre[ií]ble/i); assert.match(raw, /\b(de|la|el|para|con)\b/); });
