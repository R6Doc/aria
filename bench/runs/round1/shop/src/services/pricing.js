import { findProduct } from '../models/product.js';
export const TAX_RATE = 0.19; // IVA

// Lines with product info and line totals (integer pesos).
export function cartLines(cart, products) {
  return cart.items.map((i) => {
    const p = findProduct(products, i.sku);
    if (!p) throw new Error(`Unknown product ${i.sku}`);
    return { sku: i.sku, name: p.name, category: p.category, qty: i.qty, unitPrice: p.price, lineTotal: p.price * i.qty };
  });
}

// Colombia is UTC-5 year-round (no DST). Returns the local Colombia date of `now` as YYYY-MM-DD.
function colombiaDateString(now) {
  const d = new Date(now.getTime() - 5 * 3600 * 1000);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`;
}

export function computeTotals(cart, products, options = {}) {
  const { codes, now = new Date() } = options;
  const lines = cartLines(cart, products);
  const subtotal = lines.reduce((s, l) => s + l.lineTotal, 0);

  let discount = 0;
  let code = null;
  let codeError = null;

  const rawCode = cart && cart.code;
  if (rawCode && Array.isArray(codes)) {
    const def = codes.find((c) => c.code.toUpperCase() === String(rawCode).toUpperCase());
    if (!def) {
      codeError = 'unknown code';
    } else if (def.expires && colombiaDateString(now) > def.expires) {
      codeError = 'expired';
    } else if (def.minSubtotal != null && subtotal < def.minSubtotal) {
      codeError = 'minimum not reached';
    } else {
      const eligible = def.categories
        ? lines.filter((l) => def.categories.includes(l.category)).reduce((s, l) => s + l.lineTotal, 0)
        : subtotal;
      if (eligible <= 0) {
        codeError = 'no eligible items';
      } else {
        discount = def.type === 'percent' ? Math.round((eligible * def.value) / 100) : Math.min(def.value, eligible);
        code = def.code.toUpperCase();
      }
    }
  }

  const tax = Math.round((subtotal - discount) * TAX_RATE);
  return { lines, subtotal, discount, tax, total: subtotal - discount + tax, code, codeError };
}