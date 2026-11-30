// "at" is an ISO timestamp with offset, e.g. "2026-03-31T21:15:00-05:00".
// The offset is the store's local time (Medellín, UTC-5), so take the month
// directly from the local timestamp instead of converting to UTC.
export function monthKey(at) {
  return at.slice(0, 7);
}
// amount is in pesos with up to 2 decimals (card payments have centavos), e.g. 15999.5
// Returns whole centavos so totals can be summed exactly; round the month
// total to the nearest peso at the end (like the payment terminal does).
export function toCentavos(amount) {
  return Math.round(amount * 100);
}
