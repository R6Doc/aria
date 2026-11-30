import React from 'react';
import { Box, Text } from 'ink';
import Spinner from 'ink-spinner';
import type { PermissionRequest } from '../../agent/loop.js';
import { describeKey } from '../../permissions/manager.js';

export function WorkingIndicator({ label, reasoning, streaming }: { label: string; reasoning: string; streaming: boolean }) {
  const words = reasoning ? reasoning.split(/\s+/).length : 0;
  const lastThought = reasoning.replace(/\s+/g, ' ').trim().slice(-100);
  return (
    <Box flexDirection="column">
      <Text>
        <Text color="cyan">
          <Spinner type="dots" />
        </Text>
        <Text color="cyan"> {label}</Text>
        {!streaming && words > 0 && <Text dimColor> ({words} words)</Text>}
        <Text dimColor> · esc to interrupt</Text>
      </Text>
      {!streaming && lastThought && (
        <Text dimColor italic wrap="truncate-start">
          {'  '}…{lastThought}
        </Text>
      )}
    </Box>
  );
}

export function PermissionPrompt({ req, maxPreviewLines }: { req: PermissionRequest; maxPreviewLines: number }) {
  const lines = req.preview?.split('\n') ?? [];
  const shown = lines.length > maxPreviewLines ? [...lines.slice(0, maxPreviewLines - 1), `  … ${lines.length - maxPreviewLines + 1} more lines`] : lines;
  return (
    <Box flexDirection="column" borderStyle="round" borderColor="yellow" paddingX={1}>
      <Text bold color="yellow" wrap="truncate-end">
        Allow {req.summary}?
      </Text>
      {req.reason && <Text color="yellow">⚠ {req.reason}</Text>}
      {shown.length > 0 && (
        <Box flexDirection="column" marginY={1}>
          {shown.map((line, i) => (
            <Text key={i} color={line.startsWith('+ ') ? 'green' : line.startsWith('- ') ? 'red' : undefined} wrap="truncate-end">
              {line || ' '}
            </Text>
          ))}
        </Box>
      )}
      <Text>
        <Text bold color="green">[y]</Text> Yes{'   '}
        {req.canRemember && (
          <>
            <Text bold color="cyan">[a]</Text> Always allow {describeKey(req.key)} this session{'   '}
          </>
        )}
        <Text bold color="red">[n]</Text> No
      </Text>
    </Box>
  );
}
