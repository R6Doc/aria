import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { truncate, type Tool, type ToolContext, type ToolResult } from './registry.js';

const execFileP = promisify(execFile);

export async function runGit(args: string[], ctx: Pick<ToolContext, 'cwd' | 'signal'>): Promise<ToolResult> {
  try {
    const { stdout } = await execFileP('git', args, {
      cwd: ctx.cwd,
      maxBuffer: 20 * 1024 * 1024,
      signal: ctx.signal,
      env: { ...process.env, GIT_PAGER: 'cat', NO_COLOR: '1' },
    });
    return { ok: true, output: truncate(stdout.trimEnd()) || '(no output)' };
  } catch (e: any) {
    const msg = String(e.stderr || e.message);
    if (msg.includes('not a git repository')) return { ok: false, output: 'This directory is not a git repository.' };
    return { ok: false, output: `git ${args[0]} failed: ${msg.trim()}` };
  }
}

export const gitStatus: Tool<Record<string, never>> = {
  name: 'git_status',
  description: 'Show the git working tree status (branch, staged, modified, untracked files).',
  parameters: { type: 'object', properties: {} },
  permission: 'safe',
  summary: () => 'Git status',
  execute: (_a, ctx) => runGit(['status', '--short', '--branch'], ctx),
};

export const gitDiff: Tool<{ staged?: boolean; path?: string }> = {
  name: 'git_diff',
  description: 'Show uncommitted changes as a unified diff. Set staged=true for staged changes; optionally limit to a path.',
  parameters: {
    type: 'object',
    properties: { staged: { type: 'boolean' }, path: { type: 'string' } },
  },
  permission: 'safe',
  summary: (a) => `Git diff${a.staged ? ' --staged' : ''}${a.path ? ` ${a.path}` : ''}`,
  execute: async (a, ctx) => {
    const r = await runGit(['diff', ...(a.staged ? ['--staged'] : []), ...(a.path ? ['--', a.path] : [])], ctx);
    return r.ok && r.output === '(no output)' ? { ok: true, output: 'No changes.' } : r;
  },
};

export const gitLog: Tool<{ count?: number }> = {
  name: 'git_log',
  description: 'Show recent commits (one line each).',
  parameters: { type: 'object', properties: { count: { type: 'number', description: 'Number of commits (default 15)' } } },
  permission: 'safe',
  summary: (a) => `Git log (${a.count ?? 15})`,
  execute: (a, ctx) => runGit(['log', '--oneline', '--decorate', '-n', String(Math.min(a.count ?? 15, 200))], ctx),
};
