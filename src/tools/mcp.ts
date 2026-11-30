import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import { UnauthorizedError } from '@modelcontextprotocol/sdk/client/auth.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import { ARIA_HOME, readIfExists } from '../utils/paths.js';
import { log } from '../utils/logger.js';
import { truncate, type Tool, type ToolRegistry } from './registry.js';
import { makeAuthProvider } from './mcp-auth.js';

/**
 * MCP client: Aria connects to the servers in ~/.aria/mcp.json, lists their tools and exposes them
 * to the model as `mcp__<server>__<tool>`. Same file format as Claude Code / Claude Desktop:
 *
 * { "mcpServers": {
 *     "figma":  { "url": "http://127.0.0.1:3845/mcp" },
 *     "files":  { "command": "npx", "args": ["-y", "@modelcontextprotocol/server-filesystem", "~/Documents"] }
 * } }
 *
 * Optional per server: "env", "cwd", "headers", "disabled": true, "trust": true (run its tools
 * without asking). Tools a server marks read-only run without asking; all others need approval.
 *
 * Remote (https) servers that require OAuth trigger a browser sign-in on first connect
 * (tokens persist in ~/.aria/mcp-auth.json); see mcp-auth.ts.
 */

export interface McpServerConfig {
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  cwd?: string;
  url?: string;
  headers?: Record<string, string>;
  disabled?: boolean;
  trust?: boolean;
}

export interface McpServerStatus {
  name: string;
  state: 'connecting' | 'connected' | 'failed' | 'disabled';
  tools: string[];
  error?: string;
  target: string;
}

export const mcpConfigFile = () => path.join(ARIA_HOME, 'mcp.json');

const statuses = new Map<string, McpServerStatus>();
const clients: Client[] = [];

export function mcpStatus(): McpServerStatus[] {
  return [...statuses.values()];
}

export function readMcpConfig(): Record<string, McpServerConfig> {
  const raw = readIfExists(mcpConfigFile());
  if (!raw) return {};
  const parsed = JSON.parse(raw) as { mcpServers?: Record<string, McpServerConfig> };
  return parsed.mcpServers ?? {};
}

const expand = (s: string) => s.replace(/^~(?=$|\/)/, os.homedir());

/** Tool names must match ^[a-zA-Z0-9_-]{1,64}$ for most chat templates. */
export function mcpToolName(server: string, tool: string): string {
  const clean = (s: string) => s.replace(/[^a-zA-Z0-9_-]/g, '_');
  return `mcp__${clean(server)}__${clean(tool)}`.slice(0, 64);
}

type ContentPart =
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mimeType: string }
  | { type: 'resource'; resource: { uri: string; text?: string; blob?: string; mimeType?: string } }
  | { type: 'resource_link'; uri: string; name?: string }
  | { type: string; [k: string]: unknown };

/** Turn an MCP tool result into Aria's text + image-file result. */
export function convertMcpContent(content: ContentPart[], structured?: unknown): { text: string; images: string[] } {
  const texts: string[] = [];
  const images: string[] = [];
  for (const part of content ?? []) {
    if (part.type === 'text') texts.push(String((part as { text: string }).text));
    else if (part.type === 'image') {
      const p = part as { data: string; mimeType: string };
      const ext = (p.mimeType.split('/')[1] ?? 'png').replace('jpeg', 'jpg').split(/[;+]/)[0];
      const file = path.join(os.tmpdir(), `aria-mcp-${Date.now()}-${images.length}.${ext}`);
      fs.writeFileSync(file, Buffer.from(p.data, 'base64'));
      images.push(file);
    } else if (part.type === 'resource') {
      const r = (part as { resource: { uri: string; text?: string; mimeType?: string } }).resource;
      texts.push(r.text !== undefined ? `[${r.uri}]\n${r.text}` : `[resource ${r.uri} (${r.mimeType ?? 'binary'})]`);
    } else if (part.type === 'resource_link') {
      const r = part as { uri: string; name?: string };
      texts.push(`[link ${r.name ?? ''} ${r.uri}]`.replace('  ', ' '));
    }
  }
  if (!texts.length && structured !== undefined) texts.push(JSON.stringify(structured, null, 2));
  if (images.length) texts.push(`${images.length} image(s) attached in the next message.`);
  return { text: texts.join('\n\n') || '(no output)', images };
}

async function connect(name: string, cfg: McpServerConfig): Promise<Client> {
  const client = new Client({ name: 'aria', version: '0.1.0' });
  if (cfg.url) {
    const url = new URL(cfg.url);
    const requestInit = cfg.headers ? { headers: cfg.headers } : undefined;
    // OAuth (browser sign-in) is only relevant for remote servers; local ones never 401.
    const auth = url.protocol === 'https:' ? makeAuthProvider(name, cfg.url) : undefined;
    const httpTransport = new StreamableHTTPClientTransport(url, { requestInit, authProvider: auth?.provider });
    let transport: Transport = httpTransport;
    for (let attempt = 0; ; attempt++) {
      try {
        await client.connect(transport);
        return client;
      } catch (e) {
        if (e instanceof UnauthorizedError && auth) {
          // Browser was opened by the transport; wait for the callback, exchange the
          // code on the SAME transport (it holds the PKCE verifier), then retry.
          log('info', `MCP ${name}: waiting for browser sign-in…`);
          const code = await auth.waitForCode();
          await (transport as unknown as { finishAuth(code: string): Promise<void> }).finishAuth(code);
          continue;
        }
        if (e instanceof UnauthorizedError) throw new Error('server requires OAuth but only http URLs are supported');
        if (attempt === 0 && transport === httpTransport) {
          // Older servers only speak SSE.
          log('info', `MCP ${name}: streamable HTTP failed (${(e as Error).message}), trying SSE`);
          transport = new SSEClientTransport(url, { requestInit, authProvider: auth?.provider }) as Transport;
          continue;
        }
        throw e;
      }
    }
  }
  if (!cfg.command) throw new Error('needs "command" or "url"');
  const transport = new StdioClientTransport({
    command: expand(cfg.command),
    args: (cfg.args ?? []).map(expand),
    env: { ...(process.env as Record<string, string>), ...(cfg.env ?? {}) },
    cwd: cfg.cwd ? expand(cfg.cwd) : undefined,
    // The server's stderr would corrupt the full-screen UI, so it goes to the log instead.
    stderr: 'pipe',
  });
  transport.stderr?.on('data', (d: Buffer) => log('info', `MCP ${name} stderr: ${d.toString().trim().slice(0, 500)}`));
  await client.connect(transport);
  return client;
}

function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  return Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error(`${what} timed out after ${ms / 1000}s`)), ms).unref())]);
}

/** Connect to every configured server and register its tools. Never throws; failures go to mcpStatus(). */
export async function connectMcpServers(registry: ToolRegistry, onChange?: () => void): Promise<void> {
  let servers: Record<string, McpServerConfig>;
  try {
    servers = readMcpConfig();
  } catch (e) {
    statuses.set('mcp.json', { name: 'mcp.json', state: 'failed', tools: [], error: (e as Error).message, target: mcpConfigFile() });
    onChange?.();
    return;
  }
  await Promise.all(
    Object.entries(servers).map(async ([name, cfg]) => {
      const target = cfg.url ?? [cfg.command, ...(cfg.args ?? [])].join(' ');
      if (cfg.disabled) {
        statuses.set(name, { name, state: 'disabled', tools: [], target });
        return;
      }
      statuses.set(name, { name, state: 'connecting', tools: [], target });
      onChange?.();
      try {
        // https servers may trigger a browser OAuth sign-in, which can take minutes.
        const timeout = cfg.url?.startsWith('https:') ? 6 * 60_000 : 30_000;
        const client = await withTimeout(connect(name, cfg), timeout, 'connecting');
        clients.push(client);
        const tools = [];
        let cursor: string | undefined;
        do {
          const page = await withTimeout(client.listTools(cursor ? { cursor } : undefined), 15_000, 'listing tools');
          tools.push(...page.tools);
          cursor = page.nextCursor;
        } while (cursor);
        for (const t of tools) registry.register(wrapTool(name, cfg, client, t));
        statuses.set(name, { name, state: 'connected', tools: tools.map((t) => t.name), target });
      } catch (e) {
        log('error', `MCP ${name} failed`, e);
        statuses.set(name, { name, state: 'failed', tools: [], error: describeConnectError(e as Error), target });
      }
      onChange?.();
    }),
  );
}

interface McpToolDef {
  name: string;
  description?: string;
  inputSchema: object;
  annotations?: { readOnlyHint?: boolean; title?: string };
}

function wrapTool(server: string, cfg: McpServerConfig, client: Client, t: McpToolDef): Tool {
  const readOnly = cfg.trust || t.annotations?.readOnlyHint === true;
  return {
    name: mcpToolName(server, t.name),
    description: `[${server}] ${t.description ?? t.annotations?.title ?? t.name}`.slice(0, 4000),
    parameters: t.inputSchema ?? { type: 'object', properties: {} },
    permission: readOnly ? 'safe' : 'confirm',
    summary: (a) => {
      const brief = JSON.stringify(a ?? {});
      return `${server} · ${t.name}${brief && brief !== '{}' ? ` ${brief.slice(0, 90)}${brief.length > 90 ? '…' : ''}` : ''}`;
    },
    preview: (a) => JSON.stringify(a ?? {}, null, 2).slice(0, 2000),
    async execute(args, ctx) {
      try {
        const res = await client.callTool({ name: t.name, arguments: args ?? {} }, undefined, { signal: ctx.signal, timeout: 300_000 });
        const { text, images } = convertMcpContent((res.content ?? []) as ContentPart[], res.structuredContent);
        return { ok: !res.isError, output: truncate(text), images: images.length ? images : undefined };
      } catch (e) {
        return { ok: false, output: `MCP ${server}/${t.name} failed: ${(e as Error).message}` };
      }
    },
  };
}

export async function closeMcpServers(): Promise<void> {
  await Promise.allSettled(clients.map((c) => c.close()));
}

/** Turn SDK connection errors into something the user can act on. */
export function describeConnectError(e: Error): string {
  const m = e.message ?? String(e);
  if (/HTTP 40[13]/.test(m) && /register|Forbidden/i.test(m + (e.stack ?? ''))) {
    return 'The server refused to register Aria as a sign-in client (HTTP 403). Some services (e.g. Figma\'s remote server) only allow apps on their approved list; use their local/desktop server or an API token instead if they offer one.';
  }
  return m;
}
