import fs from 'node:fs';
import path from 'node:path';
import { ARIA_HOME, canonicalPath, projectHash, projectStorageDir, readIfExists, writeFileAtomic } from '../utils/paths.js';
import type { Tool } from '../tools/registry.js';

export interface ProjectInfo {
  path: string;
  name: string;
  hash: string;
  dir: string; // ~/.aria/projects/<hash>
}

export function openProject(cwd: string): ProjectInfo {
  const p = canonicalPath(cwd);
  const info: ProjectInfo = { path: p, name: path.basename(p) || p, hash: projectHash(p), dir: projectStorageDir(p) };
  fs.mkdirSync(path.join(info.dir, 'sessions'), { recursive: true });
  fs.mkdirSync(path.join(info.dir, 'memory'), { recursive: true });
  const meta = path.join(info.dir, 'project.json');
  const now = new Date().toISOString();
  let existing: Record<string, unknown> = {};
  try {
    existing = JSON.parse(readIfExists(meta) ?? '{}');
  } catch {}
  writeFileAtomic(
    meta,
    JSON.stringify({ path: info.path, name: info.name, hash: info.hash, createdAt: existing.createdAt ?? now, lastOpenedAt: now }, null, 2) + '\n',
  );
  return info;
}

export const memoryFile = (projectDir: string) => path.join(projectDir, 'MEMORY.md');
export const globalInstructionsFile = () => path.join(ARIA_HOME, 'ARIA.md');
export const projectInstructionsFile = (projectPath: string) => path.join(projectPath, 'ARIA.md');

export const userMemoryFile = () => path.join(ARIA_HOME, 'USER.md');

export function readMemory(projectDir: string): string | null {
  return readIfExists(memoryFile(projectDir));
}

export function readUserMemory(): string | null {
  return readIfExists(userMemoryFile());
}

export type MemoryScope = 'user' | 'project';

const USER_NOTE_LIMIT = 25;
/** User notes are a profile: one short sentence each. Longer notes are almost always project details. */
export const USER_NOTE_MAX_CHARS = 160;
const PROJECT_NOTE_LIMIT = 40;

function scopeFile(scope: MemoryScope, projectDir: string): { file: string; heading: string } {
  return scope === 'user' ? { file: userMemoryFile(), heading: '# About the user\n\n' } : { file: memoryFile(projectDir), heading: '# Project memory\n\n' };
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * Add a note, or replace/remove an existing one. `replaces` matches an existing line by
 * (case-insensitive) substring, so the model can correct outdated facts instead of piling up
 * contradictions.
 */
export function writeMemory(scope: MemoryScope, projectDir: string, note: string, replaces?: string): string {
  const { file, heading } = scopeFile(scope, projectDir);
  const current = readIfExists(file) ?? heading;
  const lines = current.trimEnd().split('\n');
  const date = new Date().toISOString().slice(0, 10);
  const entry = note.trim() ? `- ${note.trim().replace(/\n+/g, ' ')} _(${date})_` : '';
  if (replaces?.trim()) {
    const idx = lines.findIndex((l) => l.startsWith('- ') && norm(l).includes(norm(replaces)));
    if (idx === -1) return `No existing note contains "${replaces}". Nothing was changed.`;
    if (entry) lines[idx] = entry;
    else lines.splice(idx, 1);
    writeFileAtomic(file, lines.join('\n') + '\n');
    return entry ? 'Updated the note.' : 'Removed the note.';
  }
  if (!entry) return 'note is empty';
  const plain = norm(note);
  if (lines.some((l) => norm(l.replace(/ _\(\d{4}-\d{2}-\d{2}\)_$/, '')).endsWith(plain))) return 'Already in memory.';
  lines.push(entry);
  writeFileAtomic(file, lines.join('\n') + '\n');
  return scope === 'user' ? 'Saved to user memory (loaded in every session).' : 'Saved to project memory.';
}

/** Kept for callers that only need to add a project note. */
export function appendMemory(projectDir: string, note: string): void {
  writeMemory('project', projectDir, note);
}

export const saveMemoryTool: Tool<{ note: string; scope?: MemoryScope; replaces?: string }> = {
  name: 'save_memory',
  description:
    'Save a durable fact to long-term memory, loaded into every future session. One concise sentence per call.\n' +
    `- scope "user" (max ${USER_NOTE_MAX_CHARS} characters per note): who the user is and what stays true for months: name, role, businesses, key people, preferences, how they ` +
    'like answers. For an ongoing project, keep ONE short line (what it is, the main goal or status), and update that same line ' +
    'with `replaces` when it changes. Never store project details here (budgets, prices, quotes, salaries, dates, menus, ' +
    'specs, task lists): they stay in the conversation and its summaries. Save user facts proactively, without asking.\n' +
    '- scope "project" (default): facts about the current code project: conventions, architecture, decisions, gotchas, build/test commands.\n' +
    'Before adding, check the memory already in your context: update an existing note instead of adding a near-duplicate. ' +
    'To delete a note, pass `replaces` with part of it and an empty note. Never log work you just completed, and never store secrets.',
  parameters: {
    type: 'object',
    properties: {
      note: { type: 'string', description: 'The fact to remember (empty string with `replaces` deletes the old note).' },
      scope: { type: 'string', enum: ['user', 'project'], description: 'user = about the person, everywhere; project = this project only. Default project.' },
      replaces: { type: 'string', description: 'Optional: text from an existing note to replace or delete.' },
    },
    required: ['note'],
  },
  permission: 'safe',
  summary: (a) => {
    const where = a.scope === 'user' ? 'user memory' : 'memory';
    if (a.replaces && !a.note?.trim()) return `Forget from ${where}: ${String(a.replaces).slice(0, 70)}`;
    return `${a.replaces ? 'Update' : 'Remember'} (${where}): ${String(a.note).slice(0, 80)}`;
  },
  async execute(a, ctx) {
    const scope: MemoryScope = a.scope === 'user' ? 'user' : 'project';
    const note = String(a.note ?? '');
    if (!note.trim() && !a.replaces) return { ok: false, output: 'note is empty' };
    // Smaller models tend to log completed work here despite instructions; keep memory clean.
    if (!a.replaces && /^(i\s+(have\s+)?)?(successfully\s+)?(added|fixed|created|updated|implemented|modified|changed|completed|removed|refactored|wrote|edited)\b/i.test(note.trim())) {
      return { ok: true, output: 'Not saved: memory is for durable facts, not a log of work done (the transcript already has that). No further action needed.' };
    }
    if (/(password|passwd|api[_ -]?key|secret|token)\s*[:=]\s*\S{6,}/i.test(note)) {
      return { ok: false, output: 'Not saved: this looks like a secret. Never store credentials in memory.' };
    }
    if (scope === 'user' && note.trim().length > USER_NOTE_MAX_CHARS) {
      return {
        ok: false,
        output:
          `Not saved: user notes are limited to ${USER_NOTE_MAX_CHARS} characters (this one has ${note.trim().length}). ` +
          'Keep only who/what and the current status (e.g. "Opening a café, Grano Alto, in Envigado with partner Lucía; target March 2027."). ' +
          'Budgets, prices, staff, menus and other details stay in the conversation.',
      };
    }
    const out = writeMemory(scope, ctx.projectDir, note, a.replaces);
    const ok = !out.startsWith('No existing') && out !== 'note is empty';
    const notes = (scope === 'user' ? readUserMemory() : readMemory(ctx.projectDir))?.split('\n').filter((l) => l.startsWith('- ')).length ?? 0;
    const limit = scope === 'user' ? USER_NOTE_LIMIT : PROJECT_NOTE_LIMIT;
    if (ok && notes > limit) {
      return { ok, output: `${out} Memory now has ${notes} notes (limit ${limit}); it is loaded into every request. Merge related notes and delete outdated or overly detailed ones with \`replaces\`.` };
    }
    return { ok, output: out };
  },
};
