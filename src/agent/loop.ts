import path from 'node:path';
import type { AriaConfig } from '../config/defaults.js';
import { chatCompletion, isAbortError, type ChatMessage, type ToolCall } from '../providers/openai-compatible.js';
import type { ToolRegistry, ToolResult } from '../tools/registry.js';
import { truncate } from '../tools/registry.js';
import type { PermissionManager } from '../permissions/manager.js';
import type { Session } from '../memory/sessions.js';
import { buildSystemPrompt, estimateTokens } from './context.js';
import { compactMessages } from './compaction.js';
import { log } from '../utils/logger.js';

export type PermissionAnswer = 'yes' | 'always' | 'no';

export interface PermissionRequest {
  toolName: string;
  summary: string;
  preview?: string;
  key: string;
  reason?: string;
  canRemember: boolean;
}

export interface AgentEvents {
  onReasoning(delta: string): void;
  onContent(delta: string): void;
  /** A complete assistant turn (content may be empty when it only calls tools). */
  onAssistantMessage(content: string, reasoning: string, hasToolCalls: boolean): void;
  onToolStart(call: ToolCall, summary: string): void;
  onToolEnd(call: ToolCall, summary: string, result: ToolResult): void;
  onInfo(message: string): void;
  askPermission(req: PermissionRequest): Promise<PermissionAnswer>;
}

export type RunOutcome = 'done' | 'interrupted' | 'iteration_limit';

const AUTO_COMPACT_RATIO = 0.75;

export class Agent {
  constructor(
    public session: Session,
    public readonly config: AriaConfig,
    public readonly registry: ToolRegistry,
    public readonly permissions: PermissionManager,
    public readonly cwd: string,
    public readonly projectDir: string,
  ) {}

  systemPrompt(): string {
    return buildSystemPrompt({ cwd: this.cwd, projectDir: this.projectDir });
  }

  contextUsage(): { tokens: number; ratio: number } {
    const tokens = estimateTokens(this.systemPrompt(), this.session.data.context);
    return { tokens, ratio: tokens / this.config.contextLimit };
  }

  /** Run one user request through the agent loop until the model stops calling tools. */
  async run(input: string, events: AgentEvents, signal: AbortSignal, images: string[] = []): Promise<RunOutcome> {
    const session = this.session;
    session.addMessage({ role: 'user', content: input, ...(images.length ? { images } : {}) });
    session.setStatus('active', input);

    const failures = new Map<string, number>();
    let toolCount = 0;
    try {
      for (let i = 0; i < this.config.maxIterations; i++) {
        if (signal.aborted) throw abort();

        // Leave room for the model's reply (reasoning + answer) inside the context window.
        const budget = this.config.contextLimit * AUTO_COMPACT_RATIO;
        if (this.contextUsage().tokens + Math.min(this.config.maxTokens, 8192) > budget) {
          events.onInfo('Context is getting full; compacting older messages…');
          await this.compact(signal);
        }

        const result = await chatCompletion(
          this.config,
          [{ role: 'system', content: this.systemPrompt() }, ...session.data.context],
          this.registry.schemas(),
          { onContent: events.onContent, onReasoning: events.onReasoning },
          signal,
        );

        if (!result.content && result.toolCalls.length === 0) {
          events.onAssistantMessage('', result.reasoning, false);
          if (result.finishReason === 'length') {
            events.onInfo(`The model used its whole token budget (${this.config.maxTokens}) while thinking and produced no answer. Try a narrower request or raise maxTokens in ~/.aria/config.json.`);
          } else {
            events.onInfo('The model returned an empty response.');
          }
          break;
        }

        const assistant: ChatMessage = {
          role: 'assistant',
          content: result.content || null,
          ...(result.toolCalls.length ? { tool_calls: result.toolCalls } : {}),
        };
        session.addMessage(assistant);
        events.onAssistantMessage(result.content, result.reasoning, result.toolCalls.length > 0);

        if (result.toolCalls.length === 0) {
          if (result.finishReason === 'length') events.onInfo('(Response was cut off at the token limit.)');
          session.setStatus('idle', null);
          return 'done';
        }

        const toolImages: string[] = [];
        for (const call of result.toolCalls) {
          if (signal.aborted) throw abort();
          const { summary, result: toolResult } = await this.executeTool(call, events, signal);
          const sig = `${call.function.name}:${call.function.arguments}`;
          if (!toolResult.ok) {
            const n = (failures.get(sig) ?? 0) + 1;
            failures.set(sig, n);
            if (n >= 2) {
              toolResult.output += `\n\nYou have now made this exact call ${n} times and it failed each time. Do not repeat it. Re-read the relevant file or use a different approach.`;
            }
          }
          toolCount++;
          // Long runs drift: every few tool calls, restate what the user actually asked for. It is stored
          // with the result (not injected per request) so the server's prompt cache stays valid.
          const reminder = toolCount % TASK_REMINDER_EVERY === 0 ? taskReminder(input) : '';
          session.addMessage({ role: 'tool', tool_call_id: call.id, content: truncate(toolResult.output) + reminder }, toolResult.ok);
          events.onToolEnd(call, summary, toolResult);
          if (toolResult.ok && toolResult.images?.length) toolImages.push(...toolResult.images);
        }
        // Tool messages can only carry text, so images from tools follow as a user message.
        if (toolImages.length) {
          session.addMessage({ role: 'user', content: `[Images from view_image: ${toolImages.map((p) => path.basename(p)).join(', ')}]`, images: toolImages });
        }
      }
      events.onInfo(`Stopped after ${this.config.maxIterations} iterations (maxIterations). Say "continue" to keep going.`);
      session.setStatus('idle', null);
      return 'iteration_limit';
    } catch (e) {
      this.answerPendingToolCalls('Cancelled by the user before it ran.');
      if (isAbortError(e) || signal.aborted) {
        session.setStatus('interrupted');
        return 'interrupted';
      }
      session.setStatus('interrupted');
      log('error', 'Agent run failed', e);
      throw e;
    }
  }

  private async executeTool(
    call: ToolCall,
    events: AgentEvents,
    signal: AbortSignal,
  ): Promise<{ summary: string; result: ToolResult }> {
    const tool = this.registry.get(call.function.name);
    if (!tool) {
      return {
        summary: call.function.name,
        result: { ok: false, output: `Unknown tool "${call.function.name}". Available: ${this.registry.list().map((t) => t.name).join(', ')}` },
      };
    }

    let args: any;
    try {
      args = call.function.arguments.trim() ? JSON.parse(call.function.arguments) : {};
      if (typeof args !== 'object' || args === null) throw new Error('arguments must be a JSON object');
    } catch (e) {
      return { summary: tool.name, result: { ok: false, output: `Invalid JSON arguments for ${tool.name}: ${(e as Error).message}` } };
    }

    args = coerceArgs(args, tool.parameters);

    let summary = tool.name;
    try {
      summary = tool.summary(args);
    } catch {}
    const ctx = { cwd: this.cwd, projectDir: this.projectDir, config: this.config, signal };

    const check = this.permissions.check(tool, args, this.cwd);
    if (check.decision === 'deny') {
      return { summary, result: { ok: false, output: `Permission denied: ${check.reason}. Do not try to work around this.` } };
    }
    if (check.decision === 'ask') {
      let preview: string | undefined;
      try {
        preview = tool.preview?.(args, ctx);
      } catch {}
      const answer = await events.askPermission({
        toolName: tool.name,
        summary,
        preview,
        key: check.key,
        reason: check.reason,
        canRemember: check.canRemember,
      });
      if (signal.aborted) throw abort();
      if (answer === 'no') {
        return { summary, result: { ok: false, output: 'The user denied this action. Do not retry it; ask the user how they would like to proceed.' } };
      }
      if (answer === 'always') this.permissions.allowForSession(check.key);
    }

    events.onToolStart(call, summary);
    try {
      return { summary, result: await tool.execute(args, ctx) };
    } catch (e) {
      if (signal.aborted) throw abort();
      const err = e as NodeJS.ErrnoException;
      const msg = err.code === 'ENOENT' ? `No such file or directory: ${err.path ?? ''}` : err.message;
      return { summary, result: { ok: false, output: `Error: ${msg}` } };
    }
  }

  /** Keep the transcript valid if a run stops between a tool call and its result. */
  private answerPendingToolCalls(message: string): void {
    const ctx = this.session.data.context;
    const lastAssistant = [...ctx].reverse().find((m) => m.role === 'assistant');
    if (!lastAssistant?.tool_calls) return;
    const answered = new Set(ctx.filter((m) => m.role === 'tool').map((m) => m.tool_call_id));
    for (const c of lastAssistant.tool_calls) {
      if (!answered.has(c.id)) this.session.addMessage({ role: 'tool', tool_call_id: c.id, content: message }, false);
    }
  }

  async compact(signal?: AbortSignal): Promise<{ replaced: number } | null> {
    const res = await compactMessages(this.session.data.context, this.config, signal);
    if (!res) return null;
    // Don't replace a short conversation with a longer summary.
    const sys = this.systemPrompt();
    if (estimateTokens(sys, res.messages) >= estimateTokens(sys, this.session.data.context)) return null;
    this.session.replaceContext(res.messages, res.summary, res.replaced);
    return { replaced: res.replaced };
  }
}

function abort(): Error {
  const e = new Error('Aborted');
  e.name = 'AbortError';
  return e;
}

/**
 * Make arguments match the tool's JSON schema. Models sometimes pass JSON file content as a nested
 * object instead of a string (seen with Qwen3-Coder writing package.json), or numbers as strings.
 */
export function coerceArgs(args: Record<string, unknown>, schema: object): Record<string, unknown> {
  const props = (schema as { properties?: Record<string, { type?: string }> }).properties ?? {};
  const out: Record<string, unknown> = { ...args };
  for (const [key, def] of Object.entries(props)) {
    const v = out[key];
    if (v === undefined || v === null) continue;
    switch (def.type) {
      case 'string':
        if (typeof v === 'object') out[key] = JSON.stringify(v, null, 2);
        else if (typeof v !== 'string') out[key] = String(v);
        break;
      case 'number':
      case 'integer':
        if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) out[key] = Number(v);
        break;
      case 'boolean':
        if (v === 'true') out[key] = true;
        else if (v === 'false') out[key] = false;
        break;
    }
  }
  return out;
}

/** How often (in tool calls within one request) the user's latest request is restated to the model. */
export const TASK_REMINDER_EVERY = 10;

export function taskReminder(input: string): string {
  const req = input.trim().replace(/\s+/g, ' ');
  const shown = req.length > 300 ? `${req.slice(0, 300)}…` : req;
  return `\n\n[Reminder from Aria: the user's latest request is "${shown}". Stay on it; do not start unrelated or older tasks. When it is done, report back and stop.]`;
}
