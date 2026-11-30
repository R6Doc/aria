import { table } from './table.js';
import { json } from './json.js';
import { csv } from './csv.js';

// Each formatter: (orders, columns) => string (ending with a newline).
export const formatters = { table, json, csv };
