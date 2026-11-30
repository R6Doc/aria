import fs from 'node:fs';
import type { ChatResult, ToolCall, ToolSchema } from './openai-compatible.js';

/**
 * Model-specific cleanup for Qwen-family output served by text-generation-webui.
 *
 * - Qwen3-VL-Thinking: server returns native tool_calls and reasoning_content, so this is a no-op.
 * - Qwen3-Coder: server does NOT parse its tool calls. They arrive as text in `content` using
 *   Coder's XML format (the opening <tool_call> tag is often stripped as a special token):
 *       <function=read_file>
 *       <parameter=path>
 *       package.json
 *       </parameter>
 *       </function>
 *       </tool_call>
 * - Hermes-style JSON (<tool_call>{"name":…,"arguments":…}</tool_call>) is also handled.
 * - Raw <think>…</think> blocks in content are moved to reasoning.
 */

/** Markers that begin a text-encoded tool call. Content from here on is hidden while streaming. */
export const TOOL_MARKERS = ['<tool_call>', '<function='];

type ParamTypes = Map<string, Record<string, string>>;

export function paramTypesFromSchemas(tools: ToolSchema[] | undefined): ParamTypes {
  const map: ParamTypes = new Map();
  for (const t of tools ?? []) {
    const props = (t.function.parameters as { properties?: Record<string, { type?: string }> }).properties ?? {};
    map.set(t.function.name, Object.fromEntries(Object.entries(props).map(([k, v]) => [k, v.type ?? 'string'])));
  }
  return map;
}

let callCounter = 0;
const newId = () => `call_${Date.now().toString(36)}_${callCounter++}`;

/** Coder emits "\nvalue\n": strip exactly one newline on each side, keep everything else verbatim. */
function stripOneNewline(v: string): string {
  return v.replace(/^\r?\n/, '').replace(/\r?\n$/, '');
}

function coerce(value: string, type: string | undefined): unknown {
  if (!type || type === 'string') return value;
  const t = value.trim();
  if (type === 'number' || type === 'integer') {
    const n = Number(t);
    return Number.isFinite(n) && t !== '' ? n : value;
  }
  if (type === 'boolean') return t === 'true' ? true : t === 'false' ? false : value;
  try {
    return JSON.parse(t); // object / array
  } catch {
    return value;
  }
}

function parseCoderXml(text: string, types: ParamTypes): { calls: ToolCall[]; rest: string } {
  const calls: ToolCall[] = [];
  // Closing </function> is optional to tolerate output cut off at a stop string.
  const fnRe = /<function=([^>\s]+)>([\s\S]*?)(?:<\/function>|$)/g;
  const rest = text.replace(fnRe, (_whole, name: string, body: string) => {
    const args: Record<string, unknown> = {};
    const pRe = /<parameter=([^>\s]+)>([\s\S]*?)(?:<\/parameter>|(?=<parameter=)|$)/g;
    let m: RegExpExecArray | null;
    while ((m = pRe.exec(body))) {
      const key = m[1];
      args[key] = coerce(stripOneNewline(m[2]), types.get(name)?.[key]);
    }
    calls.push({ id: newId(), type: 'function', function: { name, arguments: JSON.stringify(args) } });
    return '';
  });
  return { calls, rest };
}

function parseHermesJson(text: string): { calls: ToolCall[]; rest: string } {
  const calls: ToolCall[] = [];
  const rest = text.replace(/<tool_call>\s*(\{[\s\S]*?\})\s*<\/tool_call>/g, (whole, json: string) => {
    try {
      const parsed = JSON.parse(json);
      calls.push({
        id: newId(),
        type: 'function',
        function: {
          name: String(parsed.name),
          arguments: typeof parsed.arguments === 'string' ? parsed.arguments : JSON.stringify(parsed.arguments ?? {}),
        },
      });
      return '';
    } catch {
      return whole;
    }
  });
  return { calls, rest };
}

export function normalizeQwen(r: ChatResult, tools?: ToolSchema[]): ChatResult {
  if (process.env.ARIA_DEBUG_RAW) {
    fs.appendFileSync(process.env.ARIA_DEBUG_RAW, JSON.stringify({ content: r.content, toolCalls: r.toolCalls }) + '\n');
  }
  let content = r.content;
  let reasoning = r.reasoning;
  let toolCalls: ToolCall[] = [...r.toolCalls];

  if (content.includes('</think>')) {
    const m = content.match(/^\s*(?:<think>)?([\s\S]*?)<\/think>/);
    if (m) {
      reasoning += m[1];
      content = content.slice(m[0].length);
    }
  }

  if (toolCalls.length === 0 && TOOL_MARKERS.some((mk) => content.includes(mk))) {
    const hermes = parseHermesJson(content);
    toolCalls = hermes.calls;
    content = hermes.rest;
    if (content.includes('<function=')) {
      const coder = parseCoderXml(content, paramTypesFromSchemas(tools));
      toolCalls.push(...coder.calls);
      content = coder.rest;
    }
    content = content.replace(/<\/?tool_call>/g, '');
  }

  return {
    ...r,
    content: content.trim(),
    reasoning,
    toolCalls,
    finishReason: toolCalls.length ? 'tool_calls' : r.finishReason,
  };
}

/**
 * Streaming filter: forwards visible text and withholds anything from the first tool-call
 * marker onwards (also holding back a trailing partial marker like "<func").
 */
export class ToolMarkupFilter {
  private full = '';
  private emitted = 0;
  private hidden = false;

  push(delta: string): string {
    this.full += delta;
    if (this.hidden) return '';
    const idx = Math.min(...TOOL_MARKERS.map((m) => this.full.indexOf(m)).map((i) => (i < 0 ? Infinity : i)));
    let upto: number;
    if (idx !== Infinity) {
      this.hidden = true;
      upto = idx;
    } else {
      upto = this.full.length - this.partialMarkerLength();
    }
    if (upto <= this.emitted) return '';
    const out = this.full.slice(this.emitted, upto);
    this.emitted = upto;
    return out;
  }

  private partialMarkerLength(): number {
    const lt = this.full.lastIndexOf('<');
    if (lt < 0) return 0;
    const tail = this.full.slice(lt);
    return TOOL_MARKERS.some((m) => m.startsWith(tail)) ? tail.length : 0;
  }
}
