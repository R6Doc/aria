import type { HistoryEntry } from '../memory/sessions.js';
import type { ToolRegistry, ToolResult } from '../tools/registry.js';
import type { NewItem } from './components/messages.js';

/** Long user messages (usually pastes) are shown shortened when replaying a session. */
const MAX_USER_LINES = 25;

/**
 * Rebuild the visible transcript from a session's full history, so a resumed session looks like it
 * did live: every user message, reply and tool call (with its result summary), plus a marker where
 * the context was compacted.
 */
export function replayItems(
  history: HistoryEntry[],
  registry: Pick<ToolRegistry, 'get'>,
  toolDetail: (name: string, r: ToolResult) => string,
  compactions: { ts: string }[] = [],
): NewItem[] {
  const out: NewItem[] = [];
  const calls = new Map<string, { name: string; summary: string }>();
  const marks = [...compactions].map((c) => c.ts).sort();
  let mark = 0;
  for (const entry of history) {
    while (mark < marks.length && marks[mark] <= entry.ts) {
      out.push({ kind: 'info', text: '── Context compacted here: older messages were summarized for the model (the full transcript is kept) ──' });
      mark++;
    }
    const m = entry.message;
    if (m.role === 'user') {
      const text = m.content ?? '';
      const imgs = text.match(/^\[Images from (\w+): (.*)\]$/);
      if (imgs) {
        out.push({ kind: 'info', text: `📎 Images shown to the model: ${imgs[2]}` });
        continue;
      }
      const lines = text.split('\n');
      const shown = lines.length > MAX_USER_LINES ? `${lines.slice(0, MAX_USER_LINES).join('\n')}\n… (+${lines.length - MAX_USER_LINES} more lines)` : text;
      out.push({ kind: 'user', text: shown });
      if (m.images?.length) out.push({ kind: 'info', text: `📎 Attached ${m.images.map((p) => p.split('/').pop()).join(', ')}` });
    } else if (m.role === 'assistant') {
      if (m.content?.trim()) out.push({ kind: 'assistant', text: m.content.trim() });
      for (const c of m.tool_calls ?? []) {
        let summary = c.function.name;
        try {
          const tool = registry.get(c.function.name);
          if (tool) summary = tool.summary(JSON.parse(c.function.arguments || '{}'));
        } catch {}
        calls.set(c.id, { name: c.function.name, summary });
      }
    } else if (m.role === 'tool') {
      const call = calls.get(m.tool_call_id ?? '') ?? { name: 'tool', summary: 'Tool call' };
      const ok = entry.toolOk !== false;
      out.push({ kind: 'tool', summary: call.summary, ok, detail: toolDetail(call.name, { ok, output: m.content ?? '' }) });
    }
  }
  return out;
}
