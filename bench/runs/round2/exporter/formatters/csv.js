const cell = (v) => {
  const s = String(v);
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};

export function csv(orders, columns) {
  const rows = orders.map((o) => columns.map((c) => cell(o[c])));
  // BOM so Excel/Sheets detect UTF-8 (accented names, etc.)
  return '\uFEFF' + [columns.map(cell).join(','), ...rows.map((r) => r.join(','))].join('\n') + '\n';
}