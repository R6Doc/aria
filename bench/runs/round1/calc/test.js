import assert from 'node:assert/strict';
import { evaluate, CalcSyntaxError, CalcNameError, CalcMathError } from './calc.js';

let passed = 0;
let failed = 0;

function ok(desc, fn) {
  try {
    fn();
    passed++;
  } catch (err) {
    failed++;
    console.error(`FAIL: ${desc}`);
    console.error(`  ${err.message}`);
  }
}

function eq(src, expected, env) {
  ok(`${src} === ${expected}`, () => {
    const r = evaluate(src, env ?? {});
    assert.ok(Object.is(r, expected) || r === expected, `got ${r}`);
  });
}

function throws(src, ErrCls, check, env) {
  ok(`${src} throws ${ErrCls.name}`, () => {
    assert.throws(
      () => evaluate(src, env ?? {}),
      (e) => {
        assert.ok(e instanceof ErrCls, `got ${e.constructor.name}: ${e.message}`);
        if (check) check(e);
        return true;
      }
    );
  });
}

// --- basic numbers & operators ---
eq('12', 12);
eq('2.5', 2.5);
eq('.5', 0.5);
eq('1+2*3', 7);
eq('(1+2)*3', 9);
eq('10-4-3', 3); // left-assoc
eq('100/5/2', 10); // left-assoc
eq('2+3*4-5', 9);
eq('7%3', 1);
eq('-7%3', -1); // JS semantics

// --- precedence ---
eq('2^3^2', 512); // right-assoc
eq('2^3*2', 16); // ^ binds tighter than *
eq('-2^2', -4); // unary minus lower than ^
eq('2^-1', 0.5); // unary minus in exponent
eq('2^-3^2', 1 / 512); // 2^-(3^2)
eq('(-2)^2', 4);
eq('1+2^2', 5);
eq('2*3^2', 18);
eq('10-2^3', 2);
eq('+5', 5);
eq('--5', 5);
eq('2*-3', -6);
eq('2*-3^2', -18); // 2 * (-(3^2))

// --- variables & env ---
eq('x + 1', 3, { x: 2 });
eq('x', 2, { x: 2 });
eq('pi', Math.PI);
eq('e', Math.E);
eq('pi', 3, { pi: 3 }); // env overrides builtin
eq('e', 1, { e: 1 });
eq('_a', 1, { _a: 1 });
eq('a1', 1, { a1: 1 });

// --- assignment ---
ok('a = 5', () => {
  const env = {};
  assert.equal(evaluate('a = 5', env), 5);
  assert.equal(env.a, 5);
  assert.equal(evaluate('a * 2', env), 10); // persists between calls
});
ok('a = b = 3', () => {
  const env = {};
  assert.equal(evaluate('a = b = 3', env), 3);
  assert.equal(env.a, 3);
  assert.equal(env.b, 3);
});
ok('assignment as statement', () => {
  const env = {};
  assert.equal(evaluate('x = 2; x = x * 3; x + 1', env), 7);
});
ok('assignment over builtin name', () => {
  const env = {};
  assert.equal(evaluate('pi = 3; pi', env), 3);
  assert.equal(env.pi, 3);
});

// --- statements ---
eq('1; 2; 3', 3);
eq('1;', 1);
eq('  42  ', 42);
eq('1;2;3;', 3);

// --- functions ---
eq('min(1, 2, 3)', 1);
eq('min(1)', 1);
eq('max(1, 2, 3)', 3);
eq('max(4)', 4);
eq('abs(-5)', 5);
eq('abs(5)', 5);
eq('sqrt(16)', 4);
eq('round(2.5)', 3);
eq('round(-2.5)', -3);
eq('round(2.4)', 2);
eq('round(-2.4)', -2);
eq('round(1.5)', 2);
ok('round(1.005, 2) is 1 or 1.01', () => {
  const r = evaluate('round(1.005, 2)');
  assert.ok(r === 1 || r === 1.01, `got ${r}`);
});
eq('round(1.235, 2)', 1.24);
eq('round(0.05, 1)', 0.1);
eq('round(0.04, 1)', 0);
eq('min(1, 2) + max(3, 4)', 5);
eq('sqrt(abs(-16))', 4);
eq('round(2.5) ^ 2', 9);

// --- no implicit multiplication ---
throws('2x', CalcSyntaxError);
throws('2(3)', CalcSyntaxError);

// --- syntax errors ---
throws('', CalcSyntaxError, (e) => assert.equal(e.position, 0));
throws('   ', CalcSyntaxError, (e) => assert.equal(e.position, 3));
throws(';', CalcSyntaxError, (e) => assert.equal(e.position, 0));
throws(';;', CalcSyntaxError);
throws('1 +', CalcSyntaxError, (e) => assert.equal(e.position, 3));
throws('+', CalcSyntaxError, (e) => assert.equal(e.position, 1)); // ended unexpectedly
throws('(1+2', CalcSyntaxError, (e) => assert.equal(e.position, 4));
throws('1 2', CalcSyntaxError, (e) => assert.equal(e.position, 2));
throws('1 2 3', CalcSyntaxError, (e) => assert.equal(e.position, 2));
throws('1 $ 2', CalcSyntaxError, (e) => assert.equal(e.position, 2));
throws('.', CalcSyntaxError, (e) => assert.equal(e.position, 0));
throws('1..2', CalcSyntaxError, (e) => assert.equal(e.position, 2));
throws('1 + 2 +', CalcSyntaxError, (e) => assert.equal(e.position, 7)); // ended unexpectedly
throws('min()', CalcSyntaxError, (e) => assert.equal(e.position, 0));
throws('max()', CalcSyntaxError);
throws('abs(1, 2)', CalcSyntaxError);
throws('sqrt(1, 2)', CalcSyntaxError);
throws('round()', CalcSyntaxError);
throws('round(1, 2, 3)', CalcSyntaxError);
throws('1 + (2', CalcSyntaxError);
throws('(1)(2)', CalcSyntaxError);
throws('2 ^', CalcSyntaxError, (e) => assert.equal(e.position, 3));
throws('a =', CalcSyntaxError, (e) => assert.equal(e.position, 3)); // ended unexpectedly

// --- name errors ---
throws('x', CalcNameError, (e) => assert.equal(e.name, 'x'));
throws('foo(1)', CalcNameError, (e) => assert.equal(e.name, 'foo'));
throws('a + b', CalcNameError, (e) => assert.equal(e.name, 'a'));

// --- math errors ---
throws('1/0', CalcMathError);
throws('1 % 0', CalcMathError);
throws('5 / (3-3)', CalcMathError);
throws('sqrt(-1)', CalcMathError);
throws('0/0', CalcMathError);

// --- error classes extend Error ---
ok('error classes extend Error', () => {
  assert.ok(new CalcSyntaxError('x', 1) instanceof Error);
  assert.ok(new CalcNameError('x') instanceof Error);
  assert.ok(new CalcMathError('x') instanceof Error);
});

// --- misc ---
eq('2^0.5', Math.SQRT2);
eq('100 % 7', 2);
eq('1/3', 1 / 3);
eq('0.1 + 0.2', 0.1 + 0.2);
eq('2^-2', 0.25);
eq('3^-1', 1 / 3);

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);