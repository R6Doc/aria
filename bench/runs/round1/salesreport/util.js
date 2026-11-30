// "at" is an ISO timestamp with offset, e.g. "2026-03-31T21:15:00-05:00".
// Returns the month the sale happened in the store's local time zone
// (Medellín, America/Bogota), not in UTC — otherwise evening sales
// (after 19:00 local) would be counted in the following month.
export function monthKey(at) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Bogota',
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(new Date(at));
  const year = parts.find((p) => p.type === 'year').value;
  const month = parts.find((p) => p.type === 'month').value;
  return `${year}-${month}`;
}
// amount is in pesos with up to 2 decimals (card payments have centavos), e.g. 15999.5
// Returns the amount as integer centavos so monthly sums are exact.
// (The monthly total is rounded to the nearest peso at the end, matching
// the payment terminal — not per transaction.)
export function toCentavos(amount) {
  return Math.round(amount * 100);
}