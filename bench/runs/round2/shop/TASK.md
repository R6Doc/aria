Add discount codes to this shop.

Codes live in `codes.json` in the data directory (same place as products.json), as an array of:
  { "code": "BIENVENIDA", "type": "percent" | "fixed", "value": <number>,
    "minSubtotal"?: <pesos>, "expires"?: "YYYY-MM-DD", "categories"?: ["coffee", ...] }

Rules:
1. Codes are case-insensitive ("bienvenida" works).
2. `categories` (optional) limits the discount to cart lines in those categories ("eligible subtotal"). Without it, every line is eligible.
3. percent: discount = round(eligibleSubtotal * value / 100) to the nearest peso.
   fixed: discount = min(value, eligibleSubtotal).
4. `minSubtotal` (optional) is compared against the WHOLE cart subtotal (before discount). If the cart is below it, the code does not apply.
5. `expires` is the last valid day, inclusive, in Colombia time (UTC-5).
6. IVA (19%) is charged on (subtotal - discount): tax = round((subtotal - discount) * 0.19).
7. Only one code at a time; applying a new code replaces the previous one.

API (in src/services/pricing.js): extend `computeTotals(cart, products, options)` where options is
`{ codes, now }` (codes = parsed codes.json array, now = a Date; both optional). The cart may carry the applied code as `cart.code`.
It must return `{ lines, subtotal, discount, tax, total, code, codeError }`:
- `code`: the applied code in UPPERCASE if it applies, otherwise null
- `codeError`: null, or exactly one of: "unknown code", "expired", "minimum not reached", "no eligible items"
- When the code doesn't apply, discount is 0 (the code stays on the cart; it may apply later).
Without a code, discount is 0 and code/codeError are null. Existing callers (computeTotals(cart, products)) must keep working.

CLI (src/cli.js):
- `apply <CODE>`: saves the code on the cart. Prints `Code <CODE> applied` (uppercase) if it currently applies, otherwise `Code <CODE> not applied: <codeError>` (and still saves it).
- `show`: when a code is on the cart, print a line `Discount <CODE>  -<amount>` (using the existing cop() format, e.g. `Discount BIENVENIDA  -$9.600`) right after the Subtotal line; if it doesn't apply, print `Discount <CODE>  not applied (<codeError>)` instead.
- `remove-code`: removes the code from the cart.
Keep the existing commands and output format. Run `npm test`; keep it passing and add tests for the new behavior.
