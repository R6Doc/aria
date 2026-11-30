#!/usr/bin/env node
// Usage: node src/cli.js <command> [...args]   (state lives in SHOP_DATA dir, default ./data)
import path from 'node:path';
import { loadProducts } from './models/product.js';
import { emptyCart, addItem, removeItem } from './models/cart.js';
import { readJson, writeJson } from './services/store.js';
import { computeTotals } from './services/pricing.js';
import { cop } from './format.js';

const DATA = process.env.SHOP_DATA || path.resolve('data');
const products = loadProducts(DATA);
const codes = readJson(DATA, 'codes.json', []);
const cart = readJson(DATA, 'cart.json', emptyCart());
const [cmd, ...args] = process.argv.slice(2);

function totals() {
  return computeTotals(cart, products, { codes });
}

function show() {
  const t = totals();
  for (const l of t.lines) console.log(`${l.qty} x ${l.name}  ${cop(l.lineTotal)}`);
  console.log(`Subtotal  ${cop(t.subtotal)}`);
  if (cart.code) {
    if (t.code) console.log(`Discount ${t.code}  -${cop(t.discount)}`);
    else console.log(`Discount ${String(cart.code).toUpperCase()}  not applied (${t.codeError})`);
  }
  console.log(`IVA 19%  ${cop(t.tax)}`);
  console.log(`Total  ${cop(t.total)}`);
}

switch (cmd) {
  case 'add':
    addItem(cart, args[0], args[1] ? Number(args[1]) : 1);
    writeJson(DATA, 'cart.json', cart);
    break;
  case 'remove':
    removeItem(cart, args[0]);
    writeJson(DATA, 'cart.json', cart);
    break;
  case 'apply':
    cart.code = args[0];
    writeJson(DATA, 'cart.json', cart);
    {
      const t = totals();
      const upper = String(args[0]).toUpperCase();
      if (t.code) console.log(`Code ${upper} applied`);
      else console.log(`Code ${upper} not applied: ${t.codeError}`);
    }
    break;
  case 'remove-code':
    delete cart.code;
    writeJson(DATA, 'cart.json', cart);
    break;
  case 'show':
    show();
    break;
  case 'clear':
    writeJson(DATA, 'cart.json', emptyCart());
    break;
  default:
    console.error('usage: cli.js add <sku> [qty] | remove <sku> | apply <CODE> | remove-code | show | clear');
    process.exit(1);
}