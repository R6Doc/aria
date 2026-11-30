import type { AriaConfig } from '../config/defaults.js';
import { normalizeQwen, ToolMarkupFilter } from './qwen.js';
import { toWireMessages } from './images.js';

export interface ToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
  /** Absolute paths of images attached to this message (sent as image parts). */
  images?: string[];
}

export interface ToolSchema {
  type: 'function';
  function: { name: string; description: string; parameters: object };
}

export interface StreamHandlers {
  onContent?: (delta: string) => void;
  onReasoning?: (delta: string) => void;
}

export interface ChatResult {
  content: string;
  reasoning: string;
  toolCalls: ToolCall[];
  finishReason: string | null;
  usage?: { prompt_tokens: number; completion_tokens: number };
}

export class ProviderError extends Error {}

export function isAbortError(e: unknown): boolean {
  return e instanceof Error && (e.name === 'AbortError' || (e as { code?: string }).code === 'ABORT_ERR');
}

function abortError(): Error {
  const e = new Error('Aborted');
  e.name = 'AbortError';
  return e;
}

/** The socket closed while a response was streaming (undici reports this as "terminated"). */
export function isConnectionDrop(e: unknown): boolean {
  if (!(e instanceof Error)) return false;
  const code = (e as { cause?: { code?: string } }).cause?.code ?? (e as { code?: string }).code ?? '';
  return e.message === 'terminated' || /^(UND_ERR_SOCKET|ECONNRESET|EPIPE|UND_ERR_CLOSED)$/.test(code);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Startup check. Returns the id of the loaded model, or null if the server is unreachable. */
export async function ping(config: AriaConfig): Promise<string | null> {
  try {
    const res = await fetch(`${config.baseURL}/models`, {
      headers: { Authorization: `Bearer ${config.apiKey}` },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { data?: { id: string }[] };
    return body.data?.[0]?.id ?? '';
  } catch {
    return null;
  }
}

/**
 * Streaming chat completion. Handles both incremental tool-call deltas (OpenAI style)
 * and complete tool calls in one chunk (text-generation-webui style).
 */
export async function chatCompletion(
  config: AriaConfig,
  messages: ChatMessage[],
  tools: ToolSchema[] | undefined,
  handlers: StreamHandlers = {},
  signal?: AbortSignal,
  overrides: { maxTokens?: number; temperature?: number } = {},
): Promise<ChatResult> {
  const body = JSON.stringify({
    model: config.model,
    messages: toWireMessages(messages),
    temperature: overrides.temperature ?? config.temperature,
    max_tokens: overrides.maxTokens ?? config.maxTokens,
    stream: true,
    ...(tools?.length ? { tools, tool_choice: 'auto' } : {}),
  });

  // One controller for both user cancellation and the idle timeout.
  const ctrl = new AbortController();
  let timedOut = false;
  const onUserAbort = () => ctrl.abort();
  signal?.addEventListener('abort', onUserAbort, { once: true });
  let timer: NodeJS.Timeout | undefined;
  const resetTimer = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      timedOut = true;
      ctrl.abort();
    }, config.requestTimeoutMs);
  };

  try {
    resetTimer();
    const res = await fetchWithRetry(`${config.baseURL}/chat/completions`, body, config.apiKey, ctrl.signal, signal);
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new ProviderError(`Model server returned HTTP ${res.status}: ${text.slice(0, 500)}`);
    }
    if (!res.body) throw new ProviderError('Model server returned an empty body');

    let content = '';
    let reasoning = '';
    let finishReason: string | null = null;
    let usage: ChatResult['usage'];
    const calls: ToolCall[] = [];
    const filter = new ToolMarkupFilter();

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    let done = false;
    while (!done) {
      const { done: eof, value } = await reader.read();
      if (eof) break;
      resetTimer();
      buf += decoder.decode(value, { stream: true });
      let nl: number;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (data === '[DONE]') {
          done = true;
          break;
        }
        let chunk: any;
        try {
          chunk = JSON.parse(data);
        } catch {
          continue;
        }
        if (chunk.error) throw new ProviderError(`Model error: ${JSON.stringify(chunk.error).slice(0, 500)}`);
        if (chunk.usage) usage = chunk.usage;
        const choice = chunk.choices?.[0];
        if (!choice) continue;
        const d = choice.delta ?? {};
        if (d.reasoning_content) {
          reasoning += d.reasoning_content;
          handlers.onReasoning?.(d.reasoning_content);
        }
        if (d.content) {
          content += d.content;
          const visible = filter.push(d.content);
          if (visible) handlers.onContent?.(visible);
        }
        for (const tc of d.tool_calls ?? []) {
          const i = typeof tc.index === 'number' ? tc.index : calls.length;
          const cur = (calls[i] ??= { id: '', type: 'function', function: { name: '', arguments: '' } });
          if (tc.id) cur.id = tc.id;
          if (tc.function?.name) cur.function.name ||= tc.function.name;
          if (tc.function?.arguments) cur.function.arguments += tc.function.arguments;
        }
        if (choice.finish_reason) finishReason = choice.finish_reason;
      }
    }

    const toolCalls = calls.filter(Boolean).map((c, i) => ({
      ...c,
      id: c.id || `call_${Date.now().toString(36)}_${i}`,
    }));
    return normalizeQwen({ content, reasoning, toolCalls, finishReason, usage }, tools);
  } catch (e) {
    if (signal?.aborted) throw abortError();
    if (timedOut) throw new ProviderError(`Model server stopped responding (no data for ${config.requestTimeoutMs / 1000}s)`);
    if (isConnectionDrop(e)) {
      const alive = await ping(config);
      throw new ProviderError(
        alive !== null
          ? 'The connection to the model server dropped in the middle of the reply (the server is reachable again). Your conversation is saved: say "continue" to pick up where it stopped.'
          : `The model server stopped in the middle of the reply and is not reachable now (${new URL(config.baseURL).host}). It probably crashed or its window was closed. Restart it, then say "continue": your conversation is saved.`,
      );
    }
    throw e;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onUserAbort);
  }
}

async function fetchWithRetry(
  url: string,
  body: string,
  apiKey: string,
  signal: AbortSignal,
  userSignal?: AbortSignal,
): Promise<Response> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body,
        signal,
      });
    } catch (e) {
      if (signal.aborted || userSignal?.aborted) throw e;
      lastErr = e;
      await sleep(1000 * (attempt + 1));
    }
  }
  const cause = (lastErr as { cause?: { code?: string } })?.cause?.code ?? (lastErr as Error)?.message;
  throw new ProviderError(`Cannot reach model server at ${url} (${cause}). Is text-generation-webui running?`);
}
