// A cart is { items: [{ sku, qty }] }.
export function emptyCart() {
  return { items: [] };
}
export function addItem(cart, sku, qty = 1) {
  if (!Number.isInteger(qty) || qty <= 0) throw new Error('qty must be a positive integer');
  const existing = cart.items.find((i) => i.sku === sku);
  if (existing) existing.qty += qty;
  else cart.items.push({ sku, qty });
  return cart;
}
export function removeItem(cart, sku) {
  cart.items = cart.items.filter((i) => i.sku !== sku);
  return cart;
}
