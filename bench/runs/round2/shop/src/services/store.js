import fs from 'node:fs';
import path from 'node:path';
export function readJson(dir, file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
  } catch {
    return fallback;
  }
}
export function writeJson(dir, file, value) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, file), JSON.stringify(value, null, 2) + '\n');
}
