import { evaluate, CalcSyntaxError, CalcNameError, CalcMathError } from './calc.js';

let passed = 0;
let failed = 0;

function ok(value, expected, label) {
  const good = Object.is(value, expected) || (typeof expected === 'number' && typeof value === 'number' && Math.abs(value - expected) < 1e-9);
  if (good) { passed++; }
  else {
    failed++;
    console.error(`FAIL ${label}: got ${value}, expected ${expected}`);
  }
}

function throws(fn, ErrClass, label, check) {
  try {
    const v = fn();
    failed++;
    console.error(`FAIL ${label}: expected ${ErrClass.name}, got value ${v}`);
  } catch (e) {
    if (!(e instanceof ErrClass)) {
      failed++;
      console.error(`FAIL ${label}: expected ${ErrClass.name}, got ${e.constructor.name}: ${e.message}`);
    } else if (check && !check(e)) {
      failed++;
      console.error(`FAIL ${label}: ${ErrClass.name} thrown but check failed: ${JSON.stringify({ position: e.position, name: e.name })}`);
    } else {
      passed++;
    }
  }
}

// --- numbers ---
ok(evaluate('12'), 12, 'integer');
ok(evaluate('2.5'), 2.5, 'decimal');
ok(evaluate('.5'), 0.5, 'leading dot');
ok(evaluate('0.25'), 0.25, 'zero decimal');

// --- basic arithmetic ---
ok(evaluate('1 + 2 * 3'), 7, 'precedence');
ok(evaluate('(1 + 2) * 3'), 9, 'parens');
ok(evaluate('10 - 4 - 3'), 3, 'left assoc -');
ok(evaluate('100 / 10 / 2'), 5, 'left assoc /');
ok(evaluate('7 % 3'), 1, 'modulo');
ok(evaluate('1 + 2 - 3 + 4'), 4, 'mixed add/sub');

// --- power ---
ok(evaluate('2^3^2'), 512, 'power right assoc');
ok(evaluate('2^10'), 1024, 'power');
ok(evaluate('-2^2'), -4, 'unary minus binds looser than ^');
ok(evaluate('2^-1'), 0.5, 'unary minus in exponent');
ok(evaluate('2^+3'), 8, 'unary plus in exponent');
ok(evaluate('(-2)^2'), 4, 'parens around base');
ok(evaluate('4^0.5'), 2, 'fractional power');

// --- unary ---
ok(evaluate('-5'), -5, 'unary minus');
ok(evaluate('+-5'), -5, 'unary plus of minus');
ok(evaluate('--5'), 5, 'double minus');
ok(evaluate('3 * -2'), -6, 'minus after *');
ok(evaluate('-2^2 * 3'), -12, 'combined');

// --- variables ---
{
  const env = { x: 10 };
  ok(evaluate('x + 1', env), 11, 'variable from env');
  ok(evaluate('x = 5', env), 5, 'assignment');
  ok(env.x, 5, 'assignment writes to env');
  ok(evaluate('x + 1', env), 6, 'persisted value');
  const env2 = {};
  ok(evaluate('a = b = 3', env2), 3, 'chained assignment');
  ok(env2.a, 3, 'chained a');
  ok(env2.b, 3, 'chained b');
  ok(evaluate('a = 1; b = a * 2; b + a', env2), 3, 'statements');
  ok(env2.b, 2, 'b value');
  ok(evaluate('x = 7;', env), 7, 'trailing semicolon');
  ok(evaluate('1; 2; 3', {}), 3, 'last statement value');
}

// --- builtins ---
ok(evaluate('pi'), Math.PI, 'pi');
ok(evaluate('e'), Math.E, 'e');
{
  const env = { pi: 3 };
  ok(evaluate('pi', env), 3, 'env overrides builtin');
}

// --- functions ---
ok(evaluate('min(1, 2, 3)'), 1, 'min');
ok(evaluate('max(1, 2, 3)'), 3, 'max');
ok(evaluate('max(5)'), 5, 'max single');
ok(evaluate('abs(-4)'), 4, 'abs');
ok(evaluate('abs(4)'), 4, 'abs positive');
ok(evaluate('sqrt(16)'), 4, 'sqrt');
ok(evaluate('round(2.5)'), 3, 'round half up');
ok(evaluate('round(-2.5)'), -3, 'round half away from zero');
ok(evaluate('round(2.4)'), 2, 'round down');
ok(evaluate('round(-2.4)'), -2, 'round toward zero');
ok(evaluate('round(1.004, 2)'), 1, 'round digits');
ok(evaluate('round(1.015, 2)'), 1.01, 'round digits 2');
{
  const r = evaluate('round(1.005, 2)');
  ok(r >= 1 && r <= 1.01, true, 'round 1.005 tolerance');
}
ok(evaluate('min(max(1,2), 3)'), 2, 'nested calls');
ok(evaluate('sqrt(abs(-4))'), 2, 'nested calls 2');

// --- no implicit multiplication ---
throws(() => evaluate('2x'), CalcSyntaxError, '2x', (e) => e.position === 1);
throws(() => evaluate('2(3)'), CalcSyntaxError, '2(3)', (e) => e.position === 1);
throws(() => evaluate('x(2)'), CalcNameError, 'call to unknown function', (e) => e.name === 'x');

// --- syntax errors ---
throws(() => evaluate(''), CalcSyntaxError, 'empty input', (e) => e.position === 0);
throws(() => evaluate('   '), CalcSyntaxError, 'spaces only', (e) => e.position === 0);
throws(() => evaluate(';'), CalcSyntaxError, 'semicolon only', (e) => e.position === 0);
throws(() => evaluate(';;'), CalcSyntaxError, 'two semicolons', (e) => e.position === 0);
throws(() => evaluate('1 +'), CalcSyntaxError, 'dangling +', (e) => e.position === 3);
throws(() => evaluate('(1 + 2'), CalcSyntaxError, 'unclosed paren', (e) => e.position === 6);
throws(() => evaluate('1 2'), CalcSyntaxError, 'two numbers', (e) => e.position === 2);
throws(() => evaluate('1 + +'), CalcSyntaxError, 'dangling unary', (e) => e.position === 5);
throws(() => evaluate('$'), CalcSyntaxError, 'bad char', (e) => e.position === 0);
throws(() => evaluate('.'), CalcSyntaxError, 'bare dot', (e) => e.position === 0);
throws(() => evaluate('1.2.3'), CalcSyntaxError, 'two dots', (e) => e.position === 3);
throws(() => evaluate('min()'), CalcSyntaxError, 'min no args', (e) => e.position === 0);
throws(() => evaluate('abs(1, 2)'), CalcSyntaxError, 'abs too many args', (e) => e.position === 0);
throws(() => evaluate('round(1, 2, 3)'), CalcSyntaxError, 'round too many args', (e) => e.position === 0);
throws(() => evaluate('1 = 2'), CalcSyntaxError, 'assign to number', (e) => e.position === 2);
throws(() => evaluate('foo(1)'), CalcNameError, 'unknown function', (e) => e.name === 'foo');

// --- name errors ---
throws(() => evaluate('y + 1'), CalcNameError, 'unknown var', (e) => e.name === 'y');
ok(evaluate('y = 5; y'), 5, 'assigned var usable in same program');
throws(() => evaluate('x'), CalcNameError, 'unknown var x', (e) => e.name === 'x');

// --- math errors ---
throws(() => evaluate('1 / 0'), CalcMathError, 'div by zero');
throws(() => evaluate('5 % 0'), CalcMathError, 'mod by zero');
throws(() => evaluate('1 / (2 - 2)'), CalcMathError, 'div by zero expr');
throws(() => evaluate('sqrt(-1)'), CalcMathError, 'sqrt negative');
throws(() => evaluate('sqrt(0 - 4)'), CalcMathError, 'sqrt negative expr');

// --- error classes ---
{
  const se = new CalcSyntaxError('m', 3);
  ok(se instanceof Error, true, 'syntax is Error');
  ok(se.position, 3, 'syntax position');
  const ne = new CalcNameError('zz');
  ok(ne instanceof Error, true, 'name is Error');
  ok(ne.name, 'zz', 'name property');
  const me = new CalcMathError('m');
  ok(me instanceof Error, true, 'math is Error');
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);