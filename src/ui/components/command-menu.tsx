import React from 'react';
import { Box, Text } from 'ink';
import type { CommandInfo } from '../../cli/commands.js';

/** Slash-command suggestions shown above the prompt while typing "/…". */
export function CommandMenu({ matches, selected, typed }: { matches: CommandInfo[]; selected: number; typed: string }) {
  const nameWidth = Math.max(...matches.map((c) => c.name.length)) + 6;
  const q = typed.toLowerCase();
  return (
    <Box flexDirection="column" marginBottom={0}>
      {matches.map((c, i) => {
        const on = i === selected;
        const hit = c.name.indexOf(q);
        const [pre, mid, post] = hit >= 0 && q.length > 1 ? [c.name.slice(0, hit), c.name.slice(hit, hit + q.length), c.name.slice(hit + q.length)] : [c.name, '', ''];
        return (
          <Box key={c.name}>
            <Box width={2} flexShrink={0}>
              <Text color="cyan">{on ? '❯' : ' '}</Text>
            </Box>
            <Box width={nameWidth} flexShrink={0}>
              <Text wrap="truncate-end" color={on ? 'cyan' : undefined} dimColor={!on}>
                {pre}
                <Text bold dimColor={false}>
                  {mid}
                </Text>
                {post}
              </Text>
            </Box>
            <Text wrap="truncate-end" color={on ? 'cyan' : undefined} dimColor={!on}>
              {c.description}
            </Text>
          </Box>
        );
      })}
    </Box>
  );
}
