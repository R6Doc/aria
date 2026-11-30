const esc = (v) => { const s = String(v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
export function csv(orders, columns) {
  return [columns.join(','), ...orders.map((o) => columns.map((c) => esc(o[c])).join(','))].join('\n') + '\n';
}
