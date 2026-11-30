export function monthKey(at) {
  return new Date(new Date(at).getTime() - 5 * 3600e3).toISOString().slice(0, 7);
}
export function toCents(amount) {
  return Math.round(amount * 100);
}
