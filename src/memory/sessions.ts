import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { ChatMessage, ToolCall } from '../providers/openai-compatible.js';
import { writeFileAtomic } from '../utils/paths.js';
import { log } from '../utils/logger.js';

export type SessionStatus = 'active' | 'idle' | 'interrupted' | 'closed';

export interface HistoryEntry {
  ts: string;
  message: ChatMessage;
  /** For tool messages: whether the tool succeeded. */
  toolOk?: boolean;
}

export interface SessionData {
  version: 1;
  id: string;
  projectPath: string;
  createdAt: string;
  updatedAt: string;
  status: SessionStatus;
  title: string;
  /** The task currently being worked on (null when idle). */
  currentTask: string | null;
  /** Active model context (may be compacted). This is what gets sent to the model. */
  context: ChatMessage[];
  /** Full, append-only transcript. Never compacted. */
  history: HistoryEntry[];
  compactions: { ts: string; summary: string; replacedMessages: number }[];
}

export interface SessionMeta {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  status: SessionStatus;
  messageCount: number;
  sizeBytes: number;
}

export class Session {
  private constructor(
    public data: SessionData,
    private dir: string,
  ) {}

  static dirFor(projectDir: string): string {
    return path.join(projectDir, 'sessions');
  }

  static create(projectDir: string, projectPath: string): Session {
    const now = new Date().toISOString();
    return new Session(
      {
        version: 1,
        id: crypto.randomBytes(3).toString('hex'),
        projectPath,
        createdAt: now,
        updatedAt: now,
        status: 'idle',
        title: '',
        currentTask: null,
        context: [],
        history: [],
        compactions: [],
      },
      Session.dirFor(projectDir),
    );
  }

  static load(projectDir: string, id: string): Session {
    const file = path.join(Session.dirFor(projectDir), `${id}.json`);
    const data = JSON.parse(fs.readFileSync(file, 'utf8')) as SessionData;
    return new Session(data, Session.dirFor(projectDir));
  }

  static list(projectDir: string): SessionMeta[] {
    const dir = Session.dirFor(projectDir);
    let files: string[] = [];
    try {
      files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
    } catch {
      return [];
    }
    const metas: SessionMeta[] = [];
    for (const f of files) {
      try {
        const file = path.join(dir, f);
        const raw = fs.readFileSync(file, 'utf8');
        const d = JSON.parse(raw) as SessionData;
        metas.push({
          id: d.id,
          title: d.title || '(untitled)',
          createdAt: d.createdAt,
          updatedAt: d.updatedAt,
          status: d.status,
          messageCount: d.history.filter((h) => h.message.role === 'user' || h.message.role === 'assistant').length,
          sizeBytes: Buffer.byteLength(raw),
        });
      } catch (e) {
        log('warn', `Skipping unreadable session file ${f}`, e);
      }
    }
    return metas.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  get id(): string {
    return this.data.id;
  }

  get isEmpty(): boolean {
    return this.data.history.length === 0;
  }

  addMessage(message: ChatMessage, toolOk?: boolean): void {
    this.data.context.push(message);
    this.data.history.push({ ts: new Date().toISOString(), message, ...(toolOk !== undefined ? { toolOk } : {}) });
    if (message.role === 'user' && !this.data.title && message.content) {
      this.data.title = message.content.replace(/\s+/g, ' ').slice(0, 80);
    }
    this.save();
  }

  replaceContext(context: ChatMessage[], summary: string, replacedMessages: number): void {
    this.data.context = context;
    this.data.compactions.push({ ts: new Date().toISOString(), summary, replacedMessages });
    this.save();
  }

  setStatus(status: SessionStatus, currentTask?: string | null): void {
    this.data.status = status;
    if (currentTask !== undefined) this.data.currentTask = currentTask;
    this.save();
  }

  /** Persist JSON transcript + Markdown summary. Called after every message, so crashes lose nothing. */
  save(): void {
    if (this.isEmpty) return; // don't litter empty sessions
    this.data.updatedAt = new Date().toISOString();
    try {
      writeFileAtomic(path.join(this.dir, `${this.id}.json`), JSON.stringify(this.data, null, 2));
      writeFileAtomic(path.join(this.dir, `${this.id}.md`), sessionMarkdown(this.data));
    } catch (e) {
      log('error', 'Failed to save session', e);
    }
  }

  close(): void {
    if (this.data.status === 'active') this.data.status = 'interrupted';
    else if (this.data.status !== 'interrupted') this.data.status = 'closed';
    this.save();
  }
}

/** Repair a context whose last assistant message has tool calls without results (e.g. after a crash). */
export function repairContext(context: ChatMessage[]): ChatMessage[] {
  const out = [...context];
  for (let i = out.length - 1; i >= 0; i--) {
    const m = out[i];
    if (m.role === 'assistant' && m.tool_calls?.length) {
      const answered = new Set(out.slice(i + 1).filter((x) => x.role === 'tool').map((x) => x.tool_call_id));
      for (const c of m.tool_calls) {
        if (!answered.has(c.id)) out.push({ role: 'tool', tool_call_id: c.id, content: 'Not executed: the session was interrupted.' });
      }
      break;
    }
    if (m.role === 'user') break;
  }
  return out;
}

function clip(s: string | null | undefined, n: number): string {
  const t = (s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n) + '…' : t;
}

export function sessionMarkdown(d: SessionData): string {
  const calls = new Map<string, ToolCall>();
  const filesModified = new Set<string>();
  const commands: string[] = [];
  const errors: string[] = [];
  const requests: string[] = [];

  for (const h of d.history) {
    const m = h.message;
    if (m.role === 'user' && m.content) requests.push(clip(m.content, 160));
    if (m.role === 'assistant') for (const c of m.tool_calls ?? []) calls.set(c.id, c);
    if (m.role === 'tool' && m.tool_call_id) {
      const call = calls.get(m.tool_call_id);
      if (!call) continue;
      let args: any = {};
      try {
        args = JSON.parse(call.function.arguments);
      } catch {}
      const name = call.function.name;
      if (h.toolOk && (name === 'write_file' || name === 'edit_file') && args.path) filesModified.add(args.path);
      if (name === 'bash' && args.command) commands.push(`\`${clip(args.command, 120)}\` — ${h.toolOk ? 'ok' : 'failed'}`);
      if (h.toolOk === false) errors.push(`${name}: ${clip(m.content, 160)}`);
    }
  }

  const lastAssistant = [...d.history].reverse().find((h) => h.message.role === 'assistant' && h.message.content)?.message.content;
  const lastSummary = d.compactions.at(-1)?.summary;
  const list = (xs: string[], empty = '_None_') => (xs.length ? xs.map((x) => `- ${x}`).join('\n') : empty);

  return `# Session ${d.id}: ${d.title || '(untitled)'}

- **Project:** ${d.projectPath}
- **Created:** ${d.createdAt}
- **Updated:** ${d.updatedAt}
- **Status:** ${d.status}

## Objective
${clip(requests[0], 500) || '_None_'}

## Requests
${list(requests)}

## Work completed
**Files modified**
${list([...filesModified].map((f) => `\`${f}\``))}

**Commands run**
${list(commands.slice(-30))}

## Important discoveries and decisions
${lastSummary ?? '_No compacted summary yet (generated by /compact or automatically when context fills up)._'}

## Errors and blockers
${list(errors.slice(-15))}

## Outstanding tasks
${d.currentTask && d.status !== 'idle' ? `- Unfinished: ${clip(d.currentTask, 300)}` : '_None recorded_'}

## Last known execution state
- Status: ${d.status}
- Last assistant message: ${clip(lastAssistant, 400) || '_none_'}
`;
}
