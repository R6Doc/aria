#!/usr/bin/env node
// Export orders. Usage: node export.js [--format table|json|csv] [--since YYYY-MM-DD] [file]
import fs from 'node:fs';
import { formatters } from './formatters/index.js';

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(name);
  return i === -1 ? def : args[i + 1];
};
const format = opt('--format', 'table');
const since = opt('--since', null);
const file = args.find((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--')) ?? 'orders.json';

const fmt = formatters[format];
if (!fmt) {
  console.error(`Unknown format "${format}". Available: ${Object.keys(formatters).join(', ')}`);
  process.exit(1);
}
const COLUMNS = ['id', 'date', 'customer', 'city', 'items', 'total'];
let orders = JSON.parse(fs.readFileSync(file, 'utf8'));
if (since) orders = orders.filter((o) => o.date >= since);
process.stdout.write(fmt(orders, COLUMNS));
