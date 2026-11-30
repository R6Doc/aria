import { FRAUD_LIMIT } from '../config.js';

export function register(bus) {
  bus.on(
    'order.placed',
    async (order, b) => {
      if (order.total > FRAUD_LIMIT || order.customer.country !== 'CO') {
        await b.emit('order.flagged', order);
        return { stop: true };
      }
    },
    { priority: 100 },
  );
}
