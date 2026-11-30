import { COUPONS } from '../config.js';

// Applies payload.coupon to order.placed events: sets payload.discount and reduces payload.total.
export async function coupons(event, payload) {
  if (event !== 'order.placed' || !payload.coupon) return;
  const c = COUPONS[payload.coupon.toUpperCase()];
  if (!c) return;
  if (c.newCustomersOnly && !payload.customer.isNew) return;
  if (c.minTotal && payload.total < c.minTotal) return;
  let discount = c.fixed ?? Math.round((payload.total * c.percent) / 100);
  if (c.max) discount = Math.min(discount, c.max);
  payload.discount = discount;
  payload.total -= discount;
}
