import type { AriaConfig } from '../config/defaults.js';
import type { ToolSchema } from '../providers/openai-compatible.js';

export type ToolPermission = 'safe' | 'confirm';

export interface ToolContext {
  cwd: string;
  projectDir: string;
  config: AriaConfig;
  signal?: AbortSignal;
}

export interface ToolResult {
  ok: boolean;
  output: string;
  /** Image files to show the model (attached in a follow-up message). */
  images?: string[];
}

export interface Tool<A = any> {
  name: string;
  description: string;
  parameters: object;
  permission: ToolPermission;
  /** One-line label shown in the UI, e.g. "Read src/index.ts". */
  summary(args: A): string;
  /** Extra detail shown when asking for approval (diff, command, file preview). */
  preview?(args: A, ctx: ToolContext): string;
  /** Filesystem paths this call touches, for sensitive-path checks. */
  paths?(args: A): string[];
  execute(args: A, ctx: ToolContext): Promise<ToolResult>;
}

export const MAX_TOOL_OUTPUT = 30_000;

export function truncate(text: string, max = MAX_TOOL_OUTPUT): string {
  if (text.length <= max) return text;
  const head = text.slice(0, Math.floor(max * 0.7));
  const tail = text.slice(-Math.floor(max * 0.25));
  return `${head}\n\n… [${text.length - head.length - tail.length} characters truncated] …\n\n${tail}`;
}

export class ToolRegistry {
  private tools = new Map<string, Tool>();

  register(...tools: Tool[]): this {
    for (const t of tools) this.tools.set(t.name, t);
    return this;
  }

  get(name: string): Tool | undefined {
    return this.tools.get(name);
  }

  list(): Tool[] {
    return [...this.tools.values()];
  }

  schemas(): ToolSchema[] {
    return this.list().map((t) => ({
      type: 'function',
      function: { name: t.name, description: t.description, parameters: t.parameters },
    }));
  }
}
