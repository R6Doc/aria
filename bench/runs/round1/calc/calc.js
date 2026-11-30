// calc.js — a small expression language (ES module, no dependencies).

const BUILTIN_CONSTANTS = { pi: Math.PI, e: Math.E };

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
    this.name = name;
  }
}

export class CalcMathError extends Error {
  constructor(message) {
    super(message);
    this.name = 'CalcMathError';
  }
}

function isDigit(c) {
  return c >= '0' && c <= '9';
}

function isIdentStart(c) {
  return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c === '_';
}

function isIdentPart(c) {
  return isIdentStart(c) || isDigit(c);
}

function tokenize(source) {
  const tokens = [];
  let i = 0;
  while (i < source.length) {
    const c = source[i];
    if (c === ' ' || c === '\t' || c === '\n' || c === '\r') {
      i++;
      continue;
    }
    if (isDigit(c) || c === '.') {
      let j = i;
      let seenDot = false;
      while (j < source.length) {
        const d = source[j];
        if (isDigit(d)) {
          j++;
        } else if (d === '.' && !seenDot) {
          seenDot = true;
          j++;
        } else {
          break;
        }
      }
      const text = source.slice(i, j);
      if (text === '.') {
        throw new CalcSyntaxError('Invalid number', i);
      }
      tokens.push({ type: 'number', value: parseFloat(text), pos: i });
      i = j;
      continue;
    }
    if (isIdentStart(c)) {
      let j = i + 1;
      while (j < source.length && isIdentPart(source[j])) j++;
      tokens.push({ type: 'ident', value: source.slice(i, j), pos: i });
      i = j;
      continue;
    }
    if ('+-*/%^();=,'.includes(c)) {
      tokens.push({ type: c, pos: i });
      i++;
      continue;
    }
    throw new CalcSyntaxError(`Unexpected character "${c}"`, i);
  }
  return tokens;
}

function roundHalfAwayFromZero(x, digits = 0) {
  const f = Math.pow(10, digits);
  return (Math.sign(x) || 1) * Math.round(Math.abs(x) * f) / f;
}

class Parser {
  constructor(source, tokens, env) {
    this.source = source;
    this.tokens = tokens;
    this.env = env;
    this.pos = 0;
  }

  peek() {
    return this.tokens[this.pos];
  }

  next() {
    const t = this.tokens[this.pos];
    this.pos++;
    return t;
  }

  parseProgram() {
    if (this.peek() === undefined) {
      throw new CalcSyntaxError('Empty input', this.source.length);
    }
    let value = this.parseAssignment();
    while (this.peek() && this.peek().type === ';') {
      this.next();
      if (this.peek() === undefined) break; // trailing ';'
      value = this.parseAssignment();
    }
    const t = this.peek();
    if (t !== undefined) {
      throw new CalcSyntaxError(`Unexpected token "${t.type === 'number' ? t.value : t.type}"`, t.pos);
    }
    return value;
  }

  parseAssignment() {
    const first = this.peek();
    if (first && first.type === 'ident' && this.tokens[this.pos + 1] && this.tokens[this.pos + 1].type === '=') {
      this.next(); // ident
      this.next(); // '='
      const value = this.parseAssignment(); // right-associative
      this.env[first.value] = value;
      return value;
    }
    return this.parseAdditive();
  }

  parseAdditive() {
    let left = this.parseMultiplicative();
    for (;;) {
      const t = this.peek();
      if (t && (t.type === '+' || t.type === '-')) {
        this.next();
        const right = this.parseMultiplicative();
        left = t.type === '+' ? left + right : left - right;
      } else {
        return left;
      }
    }
  }

  parseMultiplicative() {
    let left = this.parseUnary();
    for (;;) {
      const t = this.peek();
      if (t && (t.type === '*' || t.type === '/' || t.type === '%')) {
        this.next();
        const right = this.parseUnary();
        if (t.type === '*') {
          left = left * right;
        } else if (t.type === '/') {
          if (right === 0) throw new CalcMathError('Division by zero');
          left = left / right;
        } else {
          if (right === 0) throw new CalcMathError('Modulo by zero');
          left = left % right;
        }
      } else {
        return left;
      }
    }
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
    const t = this.peek();
    if (t && t.type === '^') {
      this.next();
      const exp = this.parseUnary(); // right-associative; exponent may be signed
      return Math.pow(base, exp);
    }
    return base;
  }

  parsePrimary() {
    const t = this.peek();
    if (t === undefined) {
      throw new CalcSyntaxError('Unexpected end of input', this.source.length);
    }
    if (t.type === 'number') {
      this.next();
      return t.value;
    }
    if (t.type === '(') {
      this.next();
      const v = this.parseAdditive();
      const close = this.peek();
      if (!close || close.type !== ')') {
        throw new CalcSyntaxError(
          'Expected ")"',
          close ? close.pos : this.source.length
        );
      }
      this.next();
      return v;
    }
    if (t.type === 'ident') {
      this.next();
      if (this.peek() && this.peek().type === '(') {
        return this.callFunction(t);
      }
      if (Object.hasOwn(this.env, t.value)) return this.env[t.value];
      if (Object.hasOwn(BUILTIN_CONSTANTS, t.value)) return BUILTIN_CONSTANTS[t.value];
      throw new CalcNameError(t.value);
    }
    throw new CalcSyntaxError(`Unexpected token "${t.type}"`, t.pos);
  }

  callFunction(nameToken) {
    this.next(); // '('
    const args = [];
    if (this.peek() && this.peek().type !== ')') {
      args.push(this.parseAdditive());
      while (this.peek() && this.peek().type === ',') {
        this.next();
        args.push(this.parseAdditive());
      }
    }
    const close = this.peek();
    if (!close || close.type !== ')') {
      throw new CalcSyntaxError('Expected ")"', close ? close.pos : this.source.length);
    }
    this.next();

    const badArity = () =>
      new CalcSyntaxError(`Wrong number of arguments for ${nameToken.value}()`, nameToken.pos);

    switch (nameToken.value) {
      case 'min':
        if (args.length < 1) throw badArity();
        return Math.min(...args);
      case 'max':
        if (args.length < 1) throw badArity();
        return Math.max(...args);
      case 'abs':
        if (args.length !== 1) throw badArity();
        return Math.abs(args[0]);
      case 'sqrt':
        if (args.length !== 1) throw badArity();
        if (args[0] < 0) throw new CalcMathError('sqrt of a negative number');
        return Math.sqrt(args[0]);
      case 'round':
        if (args.length !== 1 && args.length !== 2) throw badArity();
        return roundHalfAwayFromZero(args[0], args.length === 2 ? args[1] : 0);
      default:
        throw new CalcNameError(nameToken.value);
    }
  }
}

export function evaluate(source, env = {}) {
  const tokens = tokenize(source);
  const parser = new Parser(source, tokens, env);
  return parser.parseProgram();
}