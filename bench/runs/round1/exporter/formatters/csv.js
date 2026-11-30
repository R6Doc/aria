const escapeCell = (v) => {
  const s = String(v);
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};

export function csv(orders, columns) {
  const rows = orders.map((o) => columns.map((c) => escapeCell(o[c])));
  return [columns.join(','), ...rows.map((r) => r.join(','))].join('\n') + '\n';
}