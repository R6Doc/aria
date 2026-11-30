import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';

export const ARIA_HOME = process.env.ARIA_HOME || path.join(os.homedir(), '.aria');

export function expandHome(p: string): string {
  if (p === '~') return os.homedir();
  if (p.startsWith('~/')) return path.join(os.homedir(), p.slice(2));
  return p;
}

/** Canonical absolute path (symlinks resolved when the path exists). */
export function canonicalPath(p: string): string {
  const abs = path.resolve(expandHome(p));
  try {
    return fs.realpathSync(abs);
  } catch {
    return abs;
  }
}

/** Deterministic project id derived from the canonical absolute path. */
export function projectHash(projectPath: string): string {
  return crypto.createHash('sha256').update(canonicalPath(projectPath)).digest('hex').slice(0, 16);
}

export function projectStorageDir(projectPath: string): string {
  return path.join(ARIA_HOME, 'projects', projectHash(projectPath));
}

/** Resolve a tool-supplied path against the working directory. */
export function resolveIn(cwd: string, p: string): string {
  return path.resolve(cwd, expandHome(p));
}

export function writeFileAtomic(file: string, content: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, content);
  fs.renameSync(tmp, file);
}

export function readIfExists(file: string): string | null {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

export function isGitRepo(dir: string): boolean {
  let d = dir;
  while (true) {
    if (fs.existsSync(path.join(d, '.git'))) return true;
    const parent = path.dirname(d);
    if (parent === d) return false;
    d = parent;
  }
}
