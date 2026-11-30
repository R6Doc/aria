import React from 'react';
import { Box, Text } from 'ink';
import TextInput from 'ink-text-input';

export function Prompt({
  value,
  onChange,
  onSubmit,
  active,
}: {
  value: string;
  onChange: (v: string) => void;
  onSubmit: (v: string) => void;
  active: boolean;
}) {
  return (
    // Rules above and below, no side borders (like Claude Code's input).
    <Box borderStyle="single" borderLeft={false} borderRight={false} borderColor={active ? 'gray' : 'blackBright'}>
      <Text color={active ? 'cyan' : 'gray'}>❯ </Text>
      {active ? (
        <TextInput value={value} onChange={onChange} onSubmit={onSubmit} placeholder="Ask Aria anything, or /help" />
      ) : (
        <Text dimColor>{value || ' '}</Text>
      )}
    </Box>
  );
}
