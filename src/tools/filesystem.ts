import fs from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { execFile, spawnSync } from 'node:child_process';
import { promisify } from 'node:util';
import { resolveIn } from '../utils/paths.js';
import { MAX_TOOL_OUTPUT, truncate, type Tool } from './registry.js';

const execFileP = promisify(execFile);
const IGNORED_DIRS = ['node_modules', '.git', 'dist', 'build', '.next', '.cache', 'coverage', '.venv', '__pycache__'];

function rel(ctx: { cwd: string }, p: string): string {
  const r = path.relative(ctx.cwd, resolveIn(ctx.cwd, p));
  return r && !r.startsWith('..') ? r : resolveIn(ctx.cwd, p);
}

export const readFile: Tool<{ path: string; offset?: number; limit?: number }> = {
  name: 'read_file',
  description:
    'Read a text file. Returns lines prefixed with line numbers. Use offset (1-based start line) and limit to read part of a large file. Default: first 2000 lines.',
  parameters: {
    type: 'object',
    properties: {
      path: { type: 'string', description: 'File path, relative to the project or absolute' },
      offset: { type: 'number', description: '1-based line to start from' },
      limit: { type: 'number', description: 'Maximum number of lines to return' },
    },
    required: ['path'],
  },
  permission: 'safe',
  summary: (a) => `Read ${a.path}${a.offset ? `:${a.offset}${a.limit ? `-${a.offset + a.limit - 1}` : ''}` : ''}`,
  paths: (a) => [a.path],
  async execute(a, ctx) {
    const file = resolveIn(ctx.cwd, a.path);
    const st = await fs.stat(file);
    if (st.isDirectory()) return { ok: false, output: `${a.path} is a directory. Use list_directory instead.` };
    if (st.size > 5_000_000 && !a.offset) {
      return { ok: false, output: `${a.path} is ${(st.size / 1e6).toFixed(1)}MB. Use offset/limit or grep.` };
    }
    const buf = await fs.readFile(file);
    if (buf.subarray(0, 8000).includes(0)) return { ok: false, output: `${a.path} appears to be a binary file.` };
    const lines = buf.toString('utf8').split('\n');
    const start = Math.max(1, Math.floor(a.offset ?? 1));
    const limit = Math.max(1, Math.floor(a.limit ?? 2000));
    // Stop at whole lines once the output budget is used, and say exactly where to continue.
    // (Cutting the middle out of a long file, as generic truncation does, made the model believe it
    // had read lines it never saw.)
    const budget = MAX_TOOL_OUTPUT - 400;
    const out: string[] = [];
    let used = 0;
    let end = start - 1;
    for (let n = start; n <= Math.min(lines.length, start - 1 + limit); n++) {
      const l = lines[n - 1];
      const row = `${String(n).padStart(5)}\t${l.length > 2000 ? l.slice(0, 2000) + '…' : l}`;
      if (out.length && used + row.length + 1 > budget) break;
      out.push(row);
      used += row.length + 1;
      end = n;
    }
    const note =
      end < lines.length
        ? `\n\n[Showing lines ${start}-${end} of ${lines.length}${end < Math.min(lines.length, start - 1 + limit) ? ' (output size limit reached)' : ''}. ` +
          `Continue with offset ${end + 1}, or use grep to find specific parts.]`
        : '';
    return { ok: true, output: out.join('\n') + note };
  },
};

export const writeFile: Tool<{ path: string; content: string }> = {
  name: 'write_file',
  description: 'Create a new file or completely overwrite an existing one. Prefer edit_file for changes to existing files.',
  parameters: {
    type: 'object',
    properties: {
      path: { type: 'string', description: 'File path, relative to the project or absolute' },
      content: { type: 'string', description: 'Full file contents' },
    },
    required: ['path', 'content'],
  },
  permission: 'confirm',
  summary: (a) => `Write ${a.path}`,
  paths: (a) => [a.path],
  preview(a, ctx) {
    const exists = existsSync(resolveIn(ctx.cwd, a.path));
    const lines = String(a.content ?? '').split('\n');
    const shown = lines.slice(0, 20).map((l) => `+ ${l}`).join('\n');
    return `${exists ? 'OVERWRITE existing file' : 'New file'} · ${lines.length} lines\n${shown}${lines.length > 20 ? `\n… ${lines.length - 20} more lines` : ''}`;
  },
  async execute(a, ctx) {
    if (typeof a.content !== 'string') return { ok: false, output: 'content must be a string' };
    const file = resolveIn(ctx.cwd, a.path);
    const existed = existsSync(file);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, a.content);
    return { ok: true, output: `${existed ? 'Overwrote' : 'Created'} ${rel(ctx, a.path)} (${a.content.split('\n').length} lines)` };
  },
};

export const editFile: Tool<{ path: string; old_string: string; new_string: string; replace_all?: boolean }> = {
  name: 'edit_file',
  description:
    'Replace an exact text occurrence in a file. old_string must match the file exactly (including whitespace/indentation) and must occur exactly once unless replace_all is true. Include enough surrounding lines to make it unique. Read the file first.',
  parameters: {
    type: 'object',
    properties: {
      path: { type: 'string' },
      old_string: { type: 'string', description: 'Exact text to replace' },
      new_string: { type: 'string', description: 'Replacement text' },
      replace_all: { type: 'boolean', description: 'Replace every occurrence (default false)' },
    },
    required: ['path', 'old_string', 'new_string'],
  },
  permission: 'confirm',
  summary: (a) => `Edit ${a.path}`,
  paths: (a) => [a.path],
  preview: (a) => {
    const minus = String(a.old_string ?? '').split('\n').map((l) => `- ${l}`);
    const plus = String(a.new_string ?? '').split('\n').map((l) => `+ ${l}`);
    const cap = (xs: string[]) => (xs.length > 25 ? [...xs.slice(0, 25), `  … ${xs.length - 25} more lines`] : xs);
    return [...cap(minus), ...cap(plus)].join('\n');
  },
  async execute(a, ctx) {
    if (!a.old_string) return { ok: false, output: 'old_string must not be empty. Use write_file to create files.' };
    if (a.old_string === a.new_string) return { ok: false, output: 'old_string and new_string are identical.' };
    const file = resolveIn(ctx.cwd, a.path);
    const text = await fs.readFile(file, 'utf8');
    const count = text.split(a.old_string).length - 1;
    if (count === 0) {
      return { ok: false, output: `old_string was not found in ${a.path}. Re-read the file and copy the text exactly, including indentation.` };
    }
    if (count > 1 && !a.replace_all) {
      return { ok: false, output: `old_string occurs ${count} times in ${a.path}. Add more surrounding context to make it unique, or set replace_all.` };
    }
    const updated = a.replace_all ? text.split(a.old_string).join(a.new_string) : text.replace(a.old_string, () => a.new_string);
    await fs.writeFile(file, updated);
    return { ok: true, output: `Edited ${rel(ctx, a.path)} (${a.replace_all ? count : 1} replacement${count > 1 && a.replace_all ? 's' : ''})` };
  },
};

export const listDirectory: Tool<{ path?: string }> = {
  name: 'list_directory',
  description: 'List the entries of a directory (directories end with /).',
  parameters: { type: 'object', properties: { path: { type: 'string', description: 'Directory (default: project root)' } } },
  permission: 'safe',
  summary: (a) => `List ${a.path || '.'}`,
  paths: (a) => [a.path || '.'],
  async execute(a, ctx) {
    const dir = resolveIn(ctx.cwd, a.path || '.');
    const entries = await fs.readdir(dir, { withFileTypes: true });
    const sorted = entries
      .map((e) => (e.isDirectory() ? `${e.name}/` : e.name))
      .sort((x, y) => Number(y.endsWith('/')) - Number(x.endsWith('/')) || x.localeCompare(y));
    if (sorted.length === 0) return { ok: true, output: '(empty directory)' };
    const shown = sorted.slice(0, 500);
    return { ok: true, output: shown.join('\n') + (sorted.length > 500 ? `\n… ${sorted.length - 500} more` : '') };
  },
};

export const globTool: Tool<{ pattern: string; path?: string }> = {
  name: 'glob',
  description: 'Find files by glob pattern, e.g. "**/*.ts" or "src/**/product*.liquid". Ignores node_modules, .git and build output.',
  parameters: {
    type: 'object',
    properties: {
      pattern: { type: 'string' },
      path: { type: 'string', description: 'Directory to search from (default: project root)' },
    },
    required: ['pattern'],
  },
  permission: 'safe',
  summary: (a) => `Glob ${a.pattern}${a.path ? ` in ${a.path}` : ''}`,
  paths: (a) => [a.path || '.'],
  async execute(a, ctx) {
    const base = resolveIn(ctx.cwd, a.path || '.');
    const results: string[] = [];
    for await (const f of fs.glob(a.pattern, {
      cwd: base,
      exclude: (p: string) => IGNORED_DIRS.includes(path.basename(p)),
    })) {
      results.push(f as string);
      if (results.length >= 1000) break;
    }
    results.sort();
    if (results.length === 0) return { ok: true, output: 'No files matched.' };
    const shown = results.slice(0, 300);
    return { ok: true, output: shown.join('\n') + (results.length > 300 ? `\n… ${results.length - 300} more (narrow the pattern)` : '') };
  },
};

let hasRipgrep: boolean | undefined;

export const grepTool: Tool<{ pattern: string; path?: string; glob?: string; ignore_case?: boolean }> = {
  name: 'grep',
  description: 'Search file contents with a regular expression. Returns matching lines as file:line:text. Optionally filter files with a glob like "*.ts".',
  parameters: {
    type: 'object',
    properties: {
      pattern: { type: 'string', description: 'Regular expression' },
      path: { type: 'string', description: 'File or directory to search (default: project root)' },
      glob: { type: 'string', description: 'Only search files matching this glob, e.g. "*.liquid"' },
      ignore_case: { type: 'boolean' },
    },
    required: ['pattern'],
  },
  permission: 'safe',
  summary: (a) => `Grep "${a.pattern}"${a.glob ? ` (${a.glob})` : ''}${a.path ? ` in ${a.path}` : ''}`,
  paths: (a) => [a.path || '.'],
  async execute(a, ctx) {
    hasRipgrep ??= spawnSync('rg', ['--version']).status === 0;
    const target = a.path || '.';
    const [cmd, args] = hasRipgrep
      ? ['rg', ['-n', '--no-heading', '--color=never', '--max-columns=300', ...(a.ignore_case ? ['-i'] : []), ...(a.glob ? ['-g', a.glob] : []), '--', a.pattern, target]]
      : ['grep', ['-rnE', ...(a.ignore_case ? ['-i'] : []), ...IGNORED_DIRS.map((d) => `--exclude-dir=${d}`), ...(a.glob ? [`--include=${a.glob}`] : []), '--', a.pattern, target]];
    try {
      const { stdout } = await execFileP(cmd, args as string[], { cwd: ctx.cwd, maxBuffer: 20 * 1024 * 1024, signal: ctx.signal });
      const lines = stdout.trimEnd().split('\n');
      const shown = lines.slice(0, 200);
      return { ok: true, output: shown.join('\n') + (lines.length > 200 ? `\n… ${lines.length - 200} more matches (narrow the search)` : '') };
    } catch (e: any) {
      if (e.code === 1) return { ok: true, output: 'No matches.' };
      return { ok: false, output: `grep failed: ${e.stderr || e.message}` };
    }
  },
};
