import { spawn, type ChildProcess } from 'node:child_process';
import { truncate, type Tool, type ToolContext } from './registry.js';

const OUTPUT_CAP = 400_000;

interface BgProcess {
  id: string;
  command: string;
  proc: ChildProcess;
  output: string;
  readOffset: number;
  exitCode: number | null;
  done: boolean;
}

const background = new Map<string, BgProcess>();
let bgCounter = 0;

function shell(): string {
  return process.env.SHELL || '/bin/bash';
}

function spawnCommand(command: string, cwd: string): ChildProcess {
  return spawn(shell(), ['-c', command], {
    cwd,
    detached: true, // own process group so we can kill children too
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, TERM: 'dumb', PAGER: 'cat', GIT_PAGER: 'cat', CI: '1', FORCE_COLOR: '0' },
  });
}

function killTree(proc: ChildProcess, signal: NodeJS.Signals = 'SIGTERM'): void {
  if (proc.pid === undefined) return;
  try {
    process.kill(-proc.pid, signal);
  } catch {
    try {
      proc.kill(signal);
    } catch {}
  }
}

export function killAllBackground(): void {
  for (const p of background.values()) if (!p.done) killTree(p.proc, 'SIGKILL');
}

function runForeground(command: string, ctx: ToolContext, timeoutMs: number) {
  return new Promise<{ code: number | null; stdout: string; stderr: string; timedOut: boolean; aborted: boolean }>((resolve) => {
    const proc = spawnCommand(command, ctx.cwd);
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let aborted = false;
    proc.stdout!.on('data', (d) => (stdout.length < OUTPUT_CAP ? (stdout += d) : null));
    proc.stderr!.on('data', (d) => (stderr.length < OUTPUT_CAP ? (stderr += d) : null));
    const stop = () => {
      killTree(proc);
      setTimeout(() => killTree(proc, 'SIGKILL'), 2000).unref();
    };
    const timer = setTimeout(() => {
      timedOut = true;
      stop();
    }, timeoutMs);
    const onAbort = () => {
      aborted = true;
      stop();
    };
    ctx.signal?.addEventListener('abort', onAbort, { once: true });
    proc.on('error', (e) => {
      stderr += e.message;
    });
    proc.on('close', (code) => {
      clearTimeout(timer);
      ctx.signal?.removeEventListener('abort', onAbort);
      resolve({ code, stdout, stderr, timedOut, aborted });
    });
  });
}

export const bashTool: Tool<{ command: string; timeout_ms?: number; run_in_background?: boolean }> = {
  name: 'bash',
  description:
    'Run a shell command in the project directory. Returns exit code, stdout and stderr. ' +
    'Commands are non-interactive (no stdin). For long-running processes (dev servers, watchers) set run_in_background=true, ' +
    'then use bash_output to read their output and kill_process to stop them.',
  parameters: {
    type: 'object',
    properties: {
      command: { type: 'string', description: 'Shell command to execute' },
      timeout_ms: { type: 'number', description: 'Timeout in milliseconds (default from config, max 600000)' },
      run_in_background: { type: 'boolean', description: 'Start the command in the background and return immediately' },
    },
    required: ['command'],
  },
  permission: 'confirm',
  summary: (a) => `${a.run_in_background ? 'Background: ' : 'Bash: '}${String(a.command).split('\n')[0].slice(0, 100)}`,
  preview: (a) => `$ ${a.command}${a.run_in_background ? '\n(runs in background)' : ''}`,
  async execute(a, ctx) {
    if (!a.command?.trim()) return { ok: false, output: 'command is empty' };

    if (a.run_in_background) {
      const id = `bg${++bgCounter}`;
      const proc = spawnCommand(a.command, ctx.cwd);
      const entry: BgProcess = { id, command: a.command, proc, output: '', readOffset: 0, exitCode: null, done: false };
      const append = (d: Buffer) => {
        entry.output += d.toString();
        if (entry.output.length > OUTPUT_CAP) {
          const drop = entry.output.length - OUTPUT_CAP;
          entry.output = entry.output.slice(drop);
          entry.readOffset = Math.max(0, entry.readOffset - drop);
        }
      };
      proc.stdout!.on('data', append);
      proc.stderr!.on('data', append);
      proc.on('close', (code) => {
        entry.exitCode = code;
        entry.done = true;
      });
      proc.on('error', (e) => {
        entry.output += `\n[spawn error] ${e.message}`;
        entry.done = true;
      });
      background.set(id, entry);
      await new Promise((r) => setTimeout(r, 1500)); // capture startup output / immediate failures
      const first = entry.output;
      entry.readOffset = first.length;
      return {
        ok: !(entry.done && entry.exitCode !== 0),
        output: `Started background process ${id} (pid ${proc.pid}).${entry.done ? ` It already exited with code ${entry.exitCode}.` : ''}\n${truncate(first, 5000) || '(no output yet)'}\nUse bash_output with id "${id}" to read more output.`,
      };
    }

    const timeout = Math.min(Math.max(1000, a.timeout_ms ?? ctx.config.bashTimeoutMs), 600_000);
    const r = await runForeground(a.command, ctx, timeout);
    const parts = [`exit_code: ${r.code ?? 'killed'}`];
    if (r.timedOut) parts.push(`[Command timed out after ${timeout / 1000}s and was killed. Consider run_in_background.]`);
    if (r.aborted) parts.push('[Command cancelled by user]');
    if (r.stdout.trim()) parts.push(`--- stdout ---\n${r.stdout.trimEnd()}`);
    if (r.stderr.trim()) parts.push(`--- stderr ---\n${r.stderr.trimEnd()}`);
    if (!r.stdout.trim() && !r.stderr.trim()) parts.push('(no output)');
    return { ok: r.code === 0 && !r.timedOut, output: truncate(parts.join('\n')) };
  },
};

export const bashOutputTool: Tool<{ id: string }> = {
  name: 'bash_output',
  description: 'Read new output from a background process started with bash run_in_background, and whether it is still running.',
  parameters: { type: 'object', properties: { id: { type: 'string', description: 'Background process id, e.g. "bg1"' } }, required: ['id'] },
  permission: 'safe',
  summary: (a) => `Output of ${a.id}`,
  async execute(a) {
    const p = background.get(a.id);
    if (!p) return { ok: false, output: `No background process "${a.id}". Known: ${[...background.keys()].join(', ') || 'none'}` };
    const fresh = p.output.slice(p.readOffset);
    p.readOffset = p.output.length;
    const status = p.done ? `exited with code ${p.exitCode}` : 'running';
    return { ok: true, output: `[${p.id}: ${status}] $ ${p.command}\n${truncate(fresh) || '(no new output)'}` };
  },
};

export const killProcessTool: Tool<{ id: string }> = {
  name: 'kill_process',
  description: 'Stop a background process started with bash run_in_background.',
  parameters: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
  permission: 'safe',
  summary: (a) => `Kill ${a.id}`,
  async execute(a) {
    const p = background.get(a.id);
    if (!p) return { ok: false, output: `No background process "${a.id}".` };
    if (p.done) return { ok: true, output: `${a.id} had already exited with code ${p.exitCode}.` };
    killTree(p.proc);
    setTimeout(() => !p.done && killTree(p.proc, 'SIGKILL'), 2000).unref();
    return { ok: true, output: `Sent SIGTERM to ${a.id}.` };
  },
};
