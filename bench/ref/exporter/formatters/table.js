const money = (n) => '$' + n.toLocaleString('es-CO');

export function table(orders, columns) {
  const rows = orders.map((o) => columns.map((c) => (c === 'total' ? money(o[c]) : String(o[c]))));
  const widths = columns.map((c, i) => Math.max(c.length, ...rows.map((r) => r[i].length)));
  const line = (cells) => cells.map((v, i) => v.padEnd(widths[i])).join('  ').trimEnd();
  return [line(columns), line(widths.map((w) => '-'.repeat(w))), ...rows.map(line)].join('\n') + '\n';
}
