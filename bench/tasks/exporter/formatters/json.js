export function json(orders, columns) {
  return JSON.stringify(orders.map((o) => Object.fromEntries(columns.map((c) => [c, o[c]]))), null, 2) + '\n';
}
