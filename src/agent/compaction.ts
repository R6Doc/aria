import type { AriaConfig } from '../config/defaults.js';
import { chatCompletion, type ChatMessage } from '../providers/openai-compatible.js';

const KEEP_RECENT = 6;

const SUMMARY_PROMPT = `You are compressing the earlier part of a conversation between a user and their AI assistant, Aria, so Aria can continue seamlessly without the original messages. The summary replaces those messages completely: anything you leave out is forgotten.

Preserve meaning, not wording. Keep everything that still matters for where the conversation is going; drop chit-chat, dead ends that taught nothing, and raw tool output.
{{PREVIOUS}}
Use these sections (skip a section only if it would be empty):

## User's goals
What the user is ultimately trying to achieve, and why, in their terms.

## Key facts and context
Names, numbers, dates, prices, URLs, file paths, commands, people, constraints and preferences the user stated. Be exact; copy values verbatim.

## Decisions made
Each decision with its reason, and options that were explicitly rejected (so they are not proposed again).

## Work done
What was produced or changed (files modified, things created or sent), and the result.

## Open threads
Unanswered questions, things the assistant promised to do, pending approvals, and next steps, most important first.

## Current state
Where things stand right now and what the user was last focused on, so the next reply continues naturally.

Write in compact bullet points. Be specific and concrete; never write "various" or "some details". Keep it under 900 words.

<conversation>
{{CONVERSATION}}
</conversation>`;

const PREVIOUS_NOTE = `
The conversation starts with a summary from an earlier compaction. Merge it into your new summary: carry over every item that is still relevant (especially goals, facts, decisions and open threads), update items that changed, and drop only what is resolved or obsolete.
`;

const SUMMARY_MARKER = '[Summary of the earlier part of this session]';

function serialize(messages: ChatMessage[], maxChars: number): string {
  const parts = messages.map((m) => {
    if (m.role === 'tool') return `[tool result]\n${(m.content ?? '').slice(0, 1500)}`;
    if (m.role === 'assistant') {
      const calls = (m.tool_calls ?? []).map((c) => `[tool call] ${c.function.name}(${c.function.arguments.slice(0, 400)})`).join('\n');
      return `[assistant]\n${m.content ?? ''}${calls ? `\n${calls}` : ''}`;
    }
    return `[${m.role}]\n${m.content ?? ''}${m.images?.length ? `\n[${m.images.length} image(s) attached: ${m.images.map((i) => i.split('/').pop()).join(', ')}]` : ''}`;
  });
  let text = parts.join('\n\n');
  // If still too big, drop the oldest material (the start usually matters least once a summary exists).
  if (text.length > maxChars) {
    // Drop the oldest raw messages, but never an earlier summary: it already condenses everything before it.
    const first = parts[0]?.startsWith(`[user]\n${SUMMARY_MARKER}`) ? parts[0] + '\n\n' : '';
    text = first + '…[some earlier messages omitted]…\n' + text.slice(-(maxChars - first.length));
  }
  return text;
}

export interface CompactionResult {
  messages: ChatMessage[];
  summary: string;
  replaced: number;
}

/** Summarize all but the most recent messages. Returns null if there is too little to compact. */
export async function compactMessages(
  messages: ChatMessage[],
  config: AriaConfig,
  signal?: AbortSignal,
  onReasoning?: (d: string) => void,
): Promise<CompactionResult | null> {
  let split = Math.max(0, messages.length - KEEP_RECENT);
  // Never start the kept tail with a tool result (it must follow its assistant tool call).
  while (split < messages.length && messages[split].role === 'tool') split++;
  if (split < 2) return null;

  const head = messages.slice(0, split);
  const tail = messages.slice(split);
  const budget = Math.floor(config.contextLimit * 3.5 * 0.55);
  const hasPrevious = head.some((m) => m.role === 'user' && m.content?.startsWith(SUMMARY_MARKER));
  const prompt = SUMMARY_PROMPT.replace('{{PREVIOUS}}', hasPrevious ? PREVIOUS_NOTE : '').replace('{{CONVERSATION}}', serialize(head, budget));

  const result = await chatCompletion(
    config,
    [{ role: 'user', content: prompt }],
    undefined,
    { onReasoning },
    signal,
    { temperature: 0.3 },
  );
  const summary = result.content.trim();
  if (!summary) throw new Error('Compaction failed: the model returned an empty summary.');

  const compacted: ChatMessage[] = [
    { role: 'user', content: `${SUMMARY_MARKER}\n\n${summary}` },
    { role: 'assistant', content: 'Understood. I have the context from the summary and will continue from there.' },
  ];
  if (tail[0]?.role === 'assistant') compacted.pop(); // keep strict user/assistant alternation
  return { messages: [...compacted, ...tail], summary, replaced: head.length };
}
