import fs from 'node:fs';
import path from 'node:path';
import { ARIA_HOME } from './paths.js';

function logFile(): string {
  const day = new Date().toISOString().slice(0, 10);
  return path.join(ARIA_HOME, 'logs', `aria-${day}.log`);
}

export function log(level: 'info' | 'warn' | 'error', msg: string, extra?: unknown): void {
  try {
    const line = `${new Date().toISOString()} [${level}] ${msg}${extra !== undefined ? ' ' + safe(extra) : ''}\n`;
    fs.mkdirSync(path.dirname(logFile()), { recursive: true });
    fs.appendFileSync(logFile(), line);
  } catch {
    // Logging must never crash the app.
  }
}

function safe(v: unknown): string {
  if (v instanceof Error) return v.stack || v.message;
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}
