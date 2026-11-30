#!/usr/bin/env node
// Monthly sales report. Usage: node report.js <sales.json> [YYYY-MM]
// Prints one line per month: "YYYY-MM  <count> sales  $<total>" (total in whole pesos).
import fs from 'node:fs';
import { monthKey, toCentavos } from './util.js';

export function summarize(sales) {
  const months = {};
  for (const s of sales) {
    if (s.status === 'refunded') continue;
    const k = monthKey(s.at);
    months[k] ??= { count: 0, totalCentavos: 0 };
    months[k].count++;
    months[k].totalCentavos += toCentavos(s.amount);
  }
  // Round the month's total to the nearest peso, like the payment terminal.
  for (const m of Object.values(months)) {
    m.total = Math.round(m.totalCentavos / 100);
  }
  return months;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [file, only] = process.argv.slice(2);
  const sales = JSON.parse(fs.readFileSync(file, 'utf8'));
  const months = summarize(sales);
  for (const k of Object.keys(months).sort()) {
    if (only && k !== only) continue;
    console.log(`${k}  ${months[k].count} sales  $${months[k].total.toLocaleString('es-CO')}`);
  }
}
