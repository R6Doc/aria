export class CalcSyntaxError extends Error {
  constructor(message, position) { super(message); this.position = position; }
}
export class CalcNameError extends Error {
  constructor(message, name) { super(message); if (name !== undefined) this.name = name; }
}
export class CalcMathError extends Error {}

function tokenize(src) {
  const toks = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    if (/[0-9.]/.test(c)) {
      const m = /^(\d+\.?\d*|\.\d+)/.exec(src.slice(i));
      if (!m) throw new CalcSyntaxError(`bad number`, i);
      toks.push({ t: 'num', v: Number(m[0]), p: i }); i += m[0].length; continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i));
      toks.push({ t: 'id', v: m[0], p: i }); i += m[0].length; continue;
    }
    if ('+-*/%^()=,;'.includes(c)) { toks.push({ t: c, p: i }); i++; continue; }
    throw new CalcSyntaxError(`unexpected ${c}`, i);
  }
  toks.push({ t: 'eof', p: src.length });
  return toks;
}

const FUNCS = {
  min: [1, Infinity, (...a) => Math.min(...a)],
  max: [1, Infinity, (...a) => Math.max(...a)],
  abs: [1, 1, Math.abs],
  sqrt: [1, 1, (x) => { if (x < 0) throw new CalcMathError('sqrt of negative'); return Math.sqrt(x); }],
  round: [1, 2, (x, d = 0) => { const f = 10 ** d; return Math.sign(x) * Math.round(Math.abs(x) * f) / f; }],
};
const CONSTS = { pi: Math.PI, e: Math.E };

export function evaluate(source, env = {}) {
  const toks = tokenize(source);
  let k = 0;
  const peek = () => toks[k];
  const next = () => toks[k++];
  const expect = (t) => { const tok = next(); if (tok.t !== t) throw new CalcSyntaxError(`expected ${t}`, tok.p); return tok; };

  function statement() {
    if (peek().t === 'id' && toks[k + 1].t === '=') {
      const name = next().v; next();
      const v = statement();
      env[name] = v;
      return v;
    }
    return additive();
  }
  function additive() {
    let v = multiplicative();
    while (peek().t === '+' || peek().t === '-') { const op = next().t; const r = multiplicative(); v = op === '+' ? v + r : v - r; }
    return v;
  }
  function multiplicative() {
    let v = unary();
    while ('*/%'.includes(peek().t) && peek().t.length === 1) {
      const op = next().t; const r = unary();
      if ((op === '/' || op === '%') && r === 0) throw new CalcMathError('division by zero');
      v = op === '*' ? v * r : op === '/' ? v / r : v % r;
    }
    return v;
  }
  function unary() {
    if (peek().t === '-') { next(); return -unary(); }
    if (peek().t === '+') { next(); return unary(); }
    return power();
  }
  function power() {
    const base = primary();
    if (peek().t === '^') { next(); return base ** unary(); }
    return base;
  }
  function primary() {
    const tok = next();
    if (tok.t === 'num') return tok.v;
    if (tok.t === '(') { const v = additive(); expect(')'); return v; }
    if (tok.t === 'id') {
      if (peek().t === '(') {
        const f = FUNCS[tok.v];
        if (!f) throw new CalcNameError(`unknown function ${tok.v}`, tok.v);
        next();
        const args = [];
        if (peek().t !== ')') { args.push(additive()); while (peek().t === ',') { next(); args.push(additive()); } }
        const close = expect(')');
        if (args.length < f[0] || args.length > f[1]) throw new CalcSyntaxError(`wrong number of arguments`, close.p);
        return f[2](...args);
      }
      if (Object.prototype.hasOwnProperty.call(env, tok.v)) return env[tok.v];
      if (tok.v in CONSTS) return CONSTS[tok.v];
      throw new CalcNameError(`unknown variable ${tok.v}`, tok.v);
    }
    throw new CalcSyntaxError(`unexpected token`, tok.p);
  }

  let result;
  let any = false;
  while (peek().t !== 'eof') {
    if (peek().t === ';') { next(); continue; }
    result = statement(); any = true;
    const t = peek();
    if (t.t !== ';' && t.t !== 'eof') throw new CalcSyntaxError('unexpected token', t.p);
  }
  if (!any) throw new CalcSyntaxError('empty input', toks[k].p === source.length && !source.trim() ? 0 : toks[k].p);
  return result;
}
