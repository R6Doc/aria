export const TIERS = [
  { name: 'gold', min: 5000 },
  { name: 'silver', min: 1000 },
  { name: 'bronze', min: 0 },
];
export const MULTIPLIER = { bronze: 1, silver: 1.5, gold: 2 };
export const WELCOME_BONUS = 800;
export const FRAUD_LIMIT = 1_000_000;
export const COUPONS = {
  WELCOME: { percent: 10, max: 20_000, newCustomersOnly: true },
  BIGSPENDER: { fixed: 15_000, minTotal: 300_000 },
};
