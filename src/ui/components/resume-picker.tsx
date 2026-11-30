import React from 'react';
import { Box, Text } from 'ink';
import type { SessionMeta } from '../../memory/sessions.js';

export function timeAgoLong(iso: string): string {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  const unit = (n: number, u: string) => `${n} ${u}${n === 1 ? '' : 's'} ago`;
  if (s < 60) return 'just now';
  if (s < 3600) return unit(Math.floor(s / 60), 'minute');
  if (s < 86400) return unit(Math.floor(s / 3600), 'hour');
  if (s < 7 * 86400) return unit(Math.floor(s / 86400), 'day');
  if (s < 30 * 86400) return unit(Math.floor(s / (7 * 86400)), 'week');
  return unit(Math.floor(s / (30 * 86400)), 'month');
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes}B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)}MB`;
}

export function filterSessions(list: SessionMeta[], query: string): SessionMeta[] {
  const q = query.trim().toLowerCase();
  if (!q) return list;
  return list.filter((s) => s.title.toLowerCase().includes(q) || s.id.startsWith(q));
}

/** Full-screen session picker: search box, two-line entries, scroll window. */
export function ResumePicker({
  sessions,
  total,
  query,
  selected,
  projectName,
  height,
}: {
  sessions: SessionMeta[]; // already filtered
  total: number;
  query: string;
  selected: number;
  projectName: string;
  height: number; // rows available for the whole picker
}) {
  // title(1) + search box(3) + project line(2) + more line(1) + footer(2) = 9 fixed rows; 3 rows per entry.
  const perPage = Math.max(1, Math.floor((height - 9) / 3));
  const start = Math.min(Math.max(0, selected - perPage + 1), Math.max(0, sessions.length - perPage));
  const shown = sessions.slice(start, start + perPage);
  const below = sessions.length - (start + shown.length);

  return (
    <Box flexDirection="column" height={height} paddingX={1}>
      <Text>
        <Text color="cyan" bold>
          Resume session
        </Text>
        <Text dimColor>
          {' '}
          ({sessions.length ? selected + 1 : 0} of {sessions.length}
          {sessions.length !== total ? `, ${total} total` : ''})
        </Text>
      </Text>
      <Box borderStyle="round" borderColor="gray" paddingX={1}>
        <Text dimColor>⌕ </Text>
        {query ? <Text>{query}</Text> : <Text dimColor>Search…</Text>}
        <Text inverse> </Text>
      </Box>
      <Box marginBottom={1} paddingLeft={2}>
        <Text dimColor>{projectName}</Text>
      </Box>
      <Box flexDirection="column" flexGrow={1}>
        {shown.length === 0 && (
          <Box paddingLeft={2}>
            <Text dimColor>No sessions match "{query}".</Text>
          </Box>
        )}
        {shown.map((s, i) => {
          const on = start + i === selected;
          const warn = s.status === 'active' || s.status === 'interrupted';
          return (
            <Box key={s.id} flexDirection="column" marginBottom={1}>
              <Box>
                <Box width={2} flexShrink={0}>
                  <Text color="cyan">{on ? '❯' : ' '}</Text>
                </Box>
                <Text wrap="truncate-end" color={on ? 'cyan' : undefined}>
                  {s.title}
                </Text>
              </Box>
              <Box paddingLeft={2}>
                <Text wrap="truncate-end" dimColor>
                  {timeAgoLong(s.updatedAt)} · {s.messageCount} message{s.messageCount === 1 ? '' : 's'} · {formatSize(s.sizeBytes)} · {s.id}
                  {warn ? ' · ' : ''}
                </Text>
                {warn && <Text color="yellow">interrupted</Text>}
              </Box>
            </Box>
          );
        })}
      </Box>
      <Box paddingLeft={2} height={1}>
        <Text dimColor>{below > 0 ? `↓ ${below} more` : ' '}</Text>
      </Box>
      <Box marginTop={1}>
        <Text dimColor italic wrap="truncate-end">
          ↑/↓ to select · Type to search · Enter to resume · Esc to close
        </Text>
      </Box>
    </Box>
  );
}
