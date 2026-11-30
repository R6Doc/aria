import { Bus } from './bus.js';
import { audit } from './middleware/audit.js';
import { coupons } from './middleware/coupons.js';
import * as email from './handlers/email.js';
import * as loyalty from './handlers/loyalty.js';
import * as inventory from './handlers/inventory.js';
import * as fraud from './handlers/fraud.js';

export function createApp() {
  const bus = new Bus();
  bus.use(audit);
  bus.use(coupons);
  // Registration order matters only for handlers with equal priority.
  email.register(bus);
  loyalty.register(bus);
  inventory.register(bus);
  fraud.register(bus);
  return bus;
}
