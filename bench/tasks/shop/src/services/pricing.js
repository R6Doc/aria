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

export function computeTotals(cart, products) {
  const lines = cartLines(cart, products);
  const subtotal = lines.reduce((s, l) => s + l.lineTotal, 0);
  const tax = Math.round(subtotal * TAX_RATE);
  return { lines, subtotal, tax, total: subtotal + tax };
}
