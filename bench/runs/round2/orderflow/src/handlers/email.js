import { send } from '../mailer.js';

export function register(bus) {
  bus.on('order.placed', (order) => send('order-confirmation', order.customer.email));
  bus.on('order.flagged', (order) => send('review-notice', order.customer.email));
  bus.on('order.backordered', ({ order }) => send('backorder-notice', order.customer.email));
  bus.on('loyalty.tier-changed', ({ customer }) => send('tier-upgrade', customer.email));
}
