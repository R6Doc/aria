import { MULTIPLIER, TIERS, WELCOME_BONUS } from '../config.js';

const tierFor = (points) => TIERS.find((t) => points >= t.min).name;

export function register(bus) {
  bus.on(
    'order.placed',
    async (order, b) => {
      const c = order.customer;
      // Points use the tier the customer had BEFORE this order.
      let earned = Math.floor(order.total / 1000) * MULTIPLIER[c.tier];
      if (c.isNew) {
        earned += WELCOME_BONUS;
        c.isNew = false;
      }
      c.points += Math.floor(earned);
      const newTier = tierFor(c.points);
      if (newTier !== c.tier) {
        const from = c.tier;
        c.tier = newTier;
        await b.emit('loyalty.tier-changed', { customer: c, from, to: newTier });
      }
    },
    { priority: 10 },
  );
}
