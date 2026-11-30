Implement `calc.js` (ES module, no dependencies) exporting:

- `evaluate(source, env = {})` → number
- error classes `CalcSyntaxError`, `CalcNameError`, `CalcMathError` (all extend `Error`)

## Language
- Numbers: `12`, `2.5`, `.5` (no exponent notation).
- Binary operators: `+ - * / % ^`. Unary minus (and unary plus).
- Precedence, high to low:
  1. `^` (power), RIGHT-associative: `2^3^2` = 512
  2. unary `-`/`+`: so `-2^2` = -4, and `2^-1` = 0.5 (a unary minus may start the exponent)
  3. `* / %` (left-associative)
  4. `+ -` (left-associative)
- Parentheses for grouping.
- Variables: identifiers `[A-Za-z_][A-Za-z0-9_]*`. Values come from `env`. Built-in constants `pi` and `e` (env values take priority if defined).
- Assignment: `name = expr`. Right-associative (`a = b = 3` sets both). Assignment writes into the `env` object passed in, so values persist between calls.
- Several statements separated by `;`; the result is the value of the last statement. A trailing `;` is allowed.
- Functions: `min(a, ...)`, `max(a, ...)` (at least 1 argument), `abs(x)`, `sqrt(x)`, `round(x)` and `round(x, digits)` (rounds half away from zero: `round(2.5)` = 3, `round(-2.5)` = -3, `round(1.005, 2)` may be 1 or 1.01).
- No implicit multiplication: `2x` and `2(3)` are syntax errors.

## Errors
- `CalcSyntaxError` for invalid input, with a numeric `position` property: the 0-based index in `source` of the first character of the offending token (`source.length` if the input ended unexpectedly). Empty input or input with only `;`/spaces is a syntax error. Calling a function with the wrong number of arguments is also a `CalcSyntaxError`.
- `CalcNameError` for an unknown variable or function, with a `name` property.
- `CalcMathError` for division or modulo by zero, and `sqrt` of a negative number.

Write your own tests as you go.
