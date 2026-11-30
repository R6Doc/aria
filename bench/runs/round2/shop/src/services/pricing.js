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

// Calendar date (YYYY-MM-DD) of a Date in Colombia time (UTC-5).
function colombiaDate(date) {
  return new Date(date.getTime() - 5 * 3600 * 1000).toISOString().slice(0, 10);
}

// Returns { code, codeError, discount } for the code on the cart.
function applyCode(cart, codes, subtotal, lines, now) {
  const base = { code: null, codeError: null, discount: 0 };
  const raw = cart.code;
  if (!raw) return base;
  const code = codes.find((c) => c.code.toUpperCase() === String(raw).toUpperCase());
  if (!code) return { ...base, codeError: 'unknown code' };
  if (code.expires && colombiaDate(now) > code.expires) return { ...base, codeError: 'expired' };
  if (code.minSubtotal != null && subtotal < code.minSubtotal) return { ...base, codeError: 'minimum not reached' };
  const eligible = code.categories ? lines.filter((l) => code.categories.includes(l.category)) : lines;
  const eligibleSubtotal = eligible.reduce((s, l) => s + l.lineTotal, 0);
  if (eligible.length === 0) return { ...base, codeError: 'no eligible items' };
  const discount = code.type === 'percent' ? Math.round((eligibleSubtotal * code.value) / 100) : Math.min(code.value, eligibleSubtotal);
  return { code: code.code.toUpperCase(), codeError: null, discount };
}

export function computeTotals(cart, products, options = {}) {
  const { codes = [], now = new Date() } = options;
  const lines = cartLines(cart, products);
  const subtotal = lines.reduce((s, l) => s + l.lineTotal, 0);
  const { code, codeError, discount } = applyCode(cart, codes, subtotal, lines, now);
  const tax = Math.round((subtotal - discount) * TAX_RATE);
  return { lines, subtotal, discount, tax, total: subtotal - discount + tax, code, codeError };
}