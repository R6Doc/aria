// calc.js — a small expression language evaluator (ES module, no dependencies).

export class CalcSyntaxError extends Error {
  constructor(message, position) {
    super(message);
    this.name = 'CalcSyntaxError';
    this.position = position;
  }
}

export class CalcNameError extends Error {
  constructor(name) {
    super(`Unknown name: ${name}`);
    // Per spec, `name` holds the unknown variable/function name.
    this.name = name;
  }
}

export class CalcMathError extends Error {
  constructor(message) {
    super(message);
    this.name = 'CalcMathError';
  }
}

const BUILTINS = { pi: Math.PI, e: Math.E };

function tokenize(source) {
  const tokens = [];
  let i = 0;
  while (i < source.length) {
    const c = source[i];
    if (c === ' ' || c === '\t' || c === '\n' || c === '\r') {
      i++;
      continue;
    }
    if ((c >= '0' && c <= '9') || c === '.') {
      const start = i;
      let sawDot = false;
      while (i < source.length) {
        const ch = source[i];
        if (ch >= '0' && ch <= '9') i++;
        else if (ch === '.' && !sawDot) { sawDot = true; i++; }
        else break;
      }
      const text = source.slice(start, i);
      if (text === '.') {
        throw new CalcSyntaxError(`Invalid number at position ${start}`, start);
      }
      tokens.push({ type: 'number', value: parseFloat(text), pos: start });
      continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      const start = i;
      while (i < source.length && /[A-Za-z0-9_]/.test(source[i])) i++;
      tokens.push({ type: 'ident', value: source.slice(start, i), pos: start });
      continue;
    }
    if ('+-*/%^()=;,'.includes(c)) {
      tokens.push({ type: c, pos: i });
      i++;
      continue;
    }
    throw new CalcSyntaxError(`Unexpected character '${c}' at position ${i}`, i);
  }
  return tokens;
}

const FUNCTIONS = {
  min: { minArgs: 1, maxArgs: Infinity, fn: (args) => Math.min(...args) },
  max: { minArgs: 1, maxArgs: Infinity, fn: (args) => Math.max(...args) },
  abs: { minArgs: 1, maxArgs: 1, fn: ([x]) => Math.abs(x) },
  sqrt: {
    minArgs: 1,
    maxArgs: 1,
    fn: ([x]) => {
      if (x < 0) throw new CalcMathError('sqrt of a negative number');
      return Math.sqrt(x);
    },
  },
  round: {
    minArgs: 1,
    maxArgs: 2,
    fn: (args) => {
      const x = args[0];
      const digits = args[1];
      if (digits === undefined) {
        // Round half away from zero.
        return Math.sign(x) * Math.round(Math.abs(x));
      }
      const factor = 10 ** digits;
      return (Math.sign(x) * Math.round(Math.abs(x) * factor)) / factor;
    },
  },
};

class Parser {
  constructor(tokens, env, sourceLength) {
    this.tokens = tokens;
    this.i = 0;
    this.env = env;
    this.sourceLength = sourceLength;
  }

  peek() { return this.tokens[this.i]; }
  next() { return this.tokens[this.i++]; }
  eof() { return this.i >= this.tokens.length; }

  endError(token) {
    const pos = token ? token.pos : this.sourceLength;
    throw new CalcSyntaxError(`Unexpected end of input at position ${pos}`, pos);
  }

  parseProgram() {
    if (this.eof()) {
      throw new CalcSyntaxError('Empty input', 0);
    }
    let value = this.parseStatement();
    while (!this.eof()) {
      const t = this.next();
      if (t.type !== ';') {
        throw new CalcSyntaxError(`Expected ';' at position ${t.pos}`, t.pos);
      }
      if (this.eof()) break; // trailing ';'
      value = this.parseStatement();
    }
    return value;
  }

  parseStatement() {
    return this.parseAssignment();
  }

  parseAssignment() {
    const t = this.peek();
    const nextTok = this.tokens[this.i + 1];
    if (t && t.type === 'ident' && nextTok && nextTok.type === '=') {
      this.next(); // ident
      this.next(); // '='
      const value = this.parseAssignment(); // right-associative
      this.env[t.value] = value;
      return value;
    }
    return this.parseExpression();
  }

  parseExpression() {
    return this.parseAdditive();
  }

  parseAdditive() {
    let left = this.parseMultiplicative();
    while (!this.eof() && (this.peek().type === '+' || this.peek().type === '-')) {
      const op = this.next().type;
      const right = this.parseMultiplicative();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  }

  parseMultiplicative() {
    let left = this.parseUnary();
    while (!this.eof() && (this.peek().type === '*' || this.peek().type === '/' || this.peek().type === '%')) {
      const op = this.next().type;
      const right = this.parseUnary();
      if (op === '*') {
        left = left * right;
      } else if (op === '/') {
        if (right === 0) throw new CalcMathError('Division by zero');
        left = left / right;
      } else {
        if (right === 0) throw new CalcMathError('Modulo by zero');
        left = left % right;
      }
    }
    return left;
  }

  parseUnary() {
    const t = this.peek();
    if (t && (t.type === '+' || t.type === '-')) {
      this.next();
      const v = this.parseUnary();
      return t.type === '-' ? -v : v;
    }
    return this.parsePower();
  }

  parsePower() {
    const base = this.parsePrimary();
    if (!this.eof() && this.peek().type === '^') {
      this.next();
      // Right-associative; the exponent may start with a unary minus/plus.
      const exp = this.parseUnary();
      return Math.pow(base, exp);
    }
    return base;
  }

  parsePrimary() {
    const t = this.next();
    if (!t) this.endError(null);
    if (t.type === 'number') return t.value;
    if (t.type === '(') {
      const v = this.parseExpression();
      const close = this.next();
      if (!close || close.type !== ')') this.endError(close);
      return v;
    }
    if (t.type === 'ident') {
      if (!this.eof() && this.peek().type === '(') {
        this.next(); // '('
        const args = [];
        if (!this.eof() && this.peek().type !== ')') {
          args.push(this.parseExpression());
          while (!this.eof() && this.peek().type === ',') {
            this.next();
            args.push(this.parseExpression());
          }
        }
        const close = this.next();
        if (!close || close.type !== ')') this.endError(close);
        return this.callFunction(t.value, args, t.pos);
      }
      return this.lookup(t.value);
    }
    throw new CalcSyntaxError(`Unexpected token at position ${t.pos}`, t.pos);
  }

  callFunction(name, args, pos) {
    const f = FUNCTIONS[name];
    if (!f) throw new CalcNameError(name);
    if (args.length < f.minArgs || args.length > f.maxArgs) {
      throw new CalcSyntaxError(
        `Function '${name}' expects ${f.minArgs === f.maxArgs ? f.minArgs : `${f.minArgs} or more`} argument(s), got ${args.length}`,
        pos
      );
    }
    return f.fn(args);
  }

  lookup(name) {
    if (Object.prototype.hasOwnProperty.call(this.env, name)) {
      return this.env[name];
    }
    if (name in BUILTINS) return BUILTINS[name];
    throw new CalcNameError(name);
  }
}

export function evaluate(source, env = {}) {
  const tokens = tokenize(source);
  const parser = new Parser(tokens, env, source.length);
  return parser.parseProgram();
}