import { readJson } from '../services/store.js';
export function loadProducts(dir) {
  return readJson(dir, 'products.json', []);
}
export function findProduct(products, sku) {
  return products.find((p) => p.sku === sku) ?? null;
}
