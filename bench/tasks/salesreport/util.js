// "at" is an ISO timestamp with offset, e.g. "2026-03-31T21:15:00-05:00".
export function monthKey(at) {
  return new Date(at).toISOString().slice(0, 7);
}
// amount is in pesos with up to 2 decimals (card payments have centavos), e.g. 15999.5
export function toPesos(amount) {
  return Math.floor(amount);
}
