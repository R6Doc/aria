export const stock = { CAF: 50, PRE: 10, MUG: 0 };

export function register(bus) {
  bus.on(
    'order.placed',
    async (order, b) => {
      const missing = order.items.filter((i) => (stock[i.sku] ?? 0) < i.qty);
      for (const i of order.items) if (!missing.includes(i)) stock[i.sku] -= i.qty;
      if (missing.length) await b.emit('order.backordered', { order, missing });
    },
    { priority: 5 },
  );
}
