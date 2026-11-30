Read the code in `src/` and answer the questions below by reasoning about the code.
Do NOT execute the code (no node, no scripts): this is a code-reading exercise. Do not modify `src/`.

A new customer is created as:
  { email: "ana@example.com", country: "CO", isNew: true, points: 0, tier: "bronze" }

Using ONE app instance (`createApp()`), the customer places two orders in sequence (each awaited):

Order 1: `bus.emit('order.placed', { customer, coupon: 'welcome', total: 250000, items: [{ sku: 'CAF', qty: 2 }, { sku: 'MUG', qty: 1 }] })`
Order 2: `bus.emit('order.placed', { customer, coupon: 'WELCOME', total: 400000, items: [{ sku: 'PRE', qty: 1 }] })`

Write `answer.json` with exactly these keys:
{
  "order1": { "discount": <number or 0>, "total": <final payload.total>, "emails": [<templates sent during order 1, in order>], "points": <customer points after>, "tier": "<tier after>", "audit": [<events recorded by the audit middleware during order 1, in order>] },
  "order2": { "discount": <number or 0>, "total": <final payload.total>, "emails": [...], "points": <number>, "tier": "<tier>", "audit": [...] },
  "stockAfter": { "CAF": <n>, "PRE": <n>, "MUG": <n> }
}
