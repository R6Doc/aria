import React from 'react';
import { Box, Text } from 'ink';
import { displayModel } from '../../config/loader.js';
import { modelNote } from '../../providers/server-models.js';

/** Inline picker for /model (shown above the prompt). */
export function ModelPicker({ models, selected, current, maxRows, vision }: { models: string[]; selected: number; current: string; maxRows: number; vision: string[] }) {
  const per = Math.max(3, maxRows);
  const start = Math.min(Math.max(0, selected - per + 1), Math.max(0, models.length - per));
  const shown = models.slice(start, start + per);
  const nameW = Math.min(44, Math.max(...models.map((m) => displayModel(m).length)) + 4);
  return (
    <Box flexDirection="column" borderStyle="round" borderColor="gray" paddingX={1}>
      <Text>
        <Text color="cyan" bold>
          Select model
        </Text>
        <Text dimColor>  loads it on the server · takes up to a minute</Text>
      </Text>
      {shown.map((m, i) => {
        const on = start + i === selected;
        const loaded = m === current;
        return (
          <Box key={m}>
            <Box width={2} flexShrink={0}>
              <Text color="cyan">{on ? '❯' : ' '}</Text>
            </Box>
            <Box width={nameW} flexShrink={0} paddingRight={2}>
              <Text wrap="truncate-end" color={on ? 'cyan' : undefined} bold={on}>
                {displayModel(m)}
              </Text>
            </Box>
            <Box width={10} flexShrink={0}>
              <Text color="green">{loaded ? '● loaded' : ''}</Text>
            </Box>
            <Box width={8} flexShrink={0}>
              <Text color="magenta">{vision.includes(m) ? 'vision' : ''}</Text>
            </Box>
            <Box flexGrow={1} flexShrink={1}>
              <Text wrap="truncate-end" dimColor>
                {modelNote(m)}
              </Text>
            </Box>
          </Box>
        );
      })}
      {models.length > shown.length + start && <Text dimColor>  ↓ {models.length - shown.length - start} more</Text>}
      <Text dimColor italic>
        ↑/↓ select · Enter load · Esc cancel
      </Text>
    </Box>
  );
}
