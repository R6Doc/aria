import { test } from 'node:test'; import assert from 'node:assert/strict';
const M = await import(process.env.TASK_DIR + '/calc.js');
const { evaluate, CalcSyntaxError, CalcNameError, CalcMathError } = M;
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);
test('arithmetic and precedence', () => {
  assert.equal(evaluate('1 + 2 * 3'), 7); assert.equal(evaluate('(1 + 2) * 3'), 9);
  assert.equal(evaluate('10 - 4 - 3'), 3); assert.equal(evaluate('2 * 3 % 4'), 2); assert.equal(evaluate('20 / 4 / 5'), 1);
  near(evaluate('.5 + 2.25'), 2.75);
});
test('power right-assoc and unary', () => {
  assert.equal(evaluate('2^3^2'), 512); assert.equal(evaluate('-2^2'), -4); assert.equal(evaluate('(-2)^2'), 4);
  assert.equal(evaluate('2^-1'), 0.5); assert.equal(evaluate('--3'), 3); assert.equal(evaluate('-3 * -2'), 6); assert.equal(evaluate('+4'), 4);
});
test('variables, constants, env priority', () => {
  assert.equal(evaluate('x * 2', { x: 21 }), 42); near(evaluate('pi'), Math.PI); near(evaluate('e'), Math.E);
  assert.equal(evaluate('pi', { pi: 3 }), 3); assert.equal(evaluate('_a1 + 1', { _a1: 1 }), 2);
});
test('assignment persists, right-assoc, statements', () => {
  const env = {};
  assert.equal(evaluate('a = b = 3; a + b', env), 6); assert.deepEqual([env.a, env.b], [3, 3]);
  assert.equal(evaluate('a = a * 10;', env), 30); assert.equal(env.a, 30);
  assert.equal(evaluate('x = 2; y = x ^ 3; y - x'), 6);
});
test('functions', () => {
  assert.equal(evaluate('min(4, 2, 8)'), 2); assert.equal(evaluate('max(1)'), 1); assert.equal(evaluate('abs(-7.5)'), 7.5);
  assert.equal(evaluate('sqrt(16) + 1'), 5); assert.equal(evaluate('round(2.5)'), 3); assert.equal(evaluate('round(-2.5)'), -3);
  near(evaluate('round(3.14159, 2)'), 3.14); assert.equal(evaluate('max(1, min(5, 3) * 2)'), 6);
});
const syn = (src, pos) => assert.throws(() => evaluate(src), (e) => e instanceof CalcSyntaxError && e.position === pos, `${src} -> position ${pos}`);
test('syntax errors with position', () => {
  syn('1 +', 3); syn('2x', 1); syn('(1 + 2', 6); syn('1 + * 2', 4); syn('3 )', 2); syn('2(3)', 1); syn('1 $ 2', 2);
});
test('empty / only separators', () => { syn('', 0); assert.throws(() => evaluate(' ; '), CalcSyntaxError); });
test('wrong arg counts', () => {
  assert.throws(() => evaluate('abs(1, 2)'), CalcSyntaxError); assert.throws(() => evaluate('min()'), CalcSyntaxError); assert.throws(() => evaluate('sqrt()'), CalcSyntaxError);
});
test('name errors', () => {
  assert.throws(() => evaluate('y + 1'), (e) => e instanceof CalcNameError && e.name === 'y');
  assert.throws(() => evaluate('foo(1)'), (e) => e instanceof CalcNameError && e.name === 'foo');
});
test('math errors', () => {
  assert.throws(() => evaluate('1 / 0'), CalcMathError); assert.throws(() => evaluate('5 % (2 - 2)'), CalcMathError); assert.throws(() => evaluate('sqrt(-1)'), CalcMathError);
});
test('error classes extend Error', () => { for (const C of [CalcSyntaxError, CalcNameError, CalcMathError]) assert.ok(new C('x') instanceof Error); });
