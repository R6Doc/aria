import { findProduct } from '../models/product.js';
export const TAX_RATE = 0.19;
export function cartLines(cart, products) {
  return cart.items.map((i) => {
    const p = findProduct(products, i.sku);
    if (!p) throw new Error(`Unknown product ${i.sku}`);
    return { sku: i.sku, name: p.name, category: p.category, qty: i.qty, unitPrice: p.price, lineTotal: p.price * i.qty };
  });
}
const bogotaDay = (d) => new Date(d.getTime() - 5 * 3600e3).toISOString().slice(0, 10);
export function evaluateCode(codeStr, lines, subtotal, codes = [], now = new Date()) {
  const c = codes.find((x) => x.code.toUpperCase() === String(codeStr).toUpperCase());
  if (!c) return { discount: 0, error: 'unknown code' };
  if (c.expires && bogotaDay(now) > c.expires) return { discount: 0, error: 'expired' };
  if (c.minSubtotal && subtotal < c.minSubtotal) return { discount: 0, error: 'minimum not reached' };
  const eligible = lines.filter((l) => !c.categories || c.categories.includes(l.category)).reduce((s, l) => s + l.lineTotal, 0);
  if (eligible <= 0) return { discount: 0, error: 'no eligible items' };
  const discount = c.type === 'percent' ? Math.round((eligible * c.value) / 100) : Math.min(c.value, eligible);
  return { discount, error: null, code: c.code.toUpperCase() };
}
export function computeTotals(cart, products, options = {}) {
  const lines = cartLines(cart, products);
  const subtotal = lines.reduce((s, l) => s + l.lineTotal, 0);
  let discount = 0, code = null, codeError = null;
  if (cart.code) {
    const r = evaluateCode(cart.code, lines, subtotal, options.codes, options.now);
    discount = r.discount; codeError = r.error; code = r.error ? null : r.code;
  }
  const tax = Math.round((subtotal - discount) * TAX_RATE);
  return { lines, subtotal, discount, tax, total: subtotal - discount + tax, code, codeError };
}
