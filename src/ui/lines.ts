import chalk from 'chalk';
import wrapAnsi from 'wrap-ansi';
import type { Item } from './components/messages.js';
import { LOGO_WIDTH, logoLines } from './logo.js';
import { renderMarkdown } from './markdown.js';

/** Transcript items are pre-rendered into wrapped, styled lines so the viewport can scroll by line. */

export function wrap(text: string, width: number): string[] {
  return wrapAnsi(text.replace(/\t/g, '  '), Math.max(10, width), { hard: true, trim: false }).split('\n');
}

function hanging(text: string, width: number, first: string, rest: string, indent: number, style: (s: string) => string): string[] {
  return wrap(text, width - indent).map((l, i) => (i === 0 ? first : rest) + style(l));
}

const plain = (s: string) => s;

export function itemLines(item: Item, width: number): string[] {
  switch (item.kind) {
    case 'header': {
      // Logo on the left, name / model / path beside it (like Claude Code's welcome header).
      const logo = logoLines();
      const textW = Math.max(10, width - LOGO_WIDTH - 3);
      const fit = (s: string) => (s.length > textW ? '…' + s.slice(-(textW - 1)) : s);
      const pad = Math.max(0, Math.floor((logo.length - 3) / 2));
      const text = [
        ...Array<string>(pad).fill(''),
        chalk.bold('Aria') + chalk.dim(` v${item.version}`),
        chalk.dim(fit(`${item.model} · ${item.server}`)),
        chalk.dim(fit(item.projectPath)),
      ];
      const out = logo.map((l, i) => ` ${l}  ${text[i] ?? ''}`);
      if (!item.serverOk) out.push('', ...hanging(`Model server is not reachable right now (${item.server}). Requests will fail until it is up.`, width, chalk.yellow('  ⚠ '), '    ', 4, chalk.yellow));
      out.push('', '  ' + chalk.dim('type / for commands · /resume to continue a session · scroll: mouse wheel, ↑/↓, PgUp/PgDn'));
      return out;
    }
    case 'user':
      return ['', ...hanging(item.text, width, chalk.gray('❯ '), '  ', 2, chalk.bold)];
    case 'assistant':
      return ['', ...renderMarkdown(item.text, width)];
    case 'thinking':
      return ['', ...hanging(item.text, width, chalk.dim('✻ '), '  ', 2, (s) => chalk.dim.italic(s))];
    case 'tool': {
      const out = hanging(item.summary, width, item.ok ? chalk.green('● ') : chalk.red('● '), '  ', 2, plain);
      if (item.detail) out.push(...hanging(item.detail, width, chalk.dim('  ⎿ '), '    ', 4, item.ok ? chalk.dim : chalk.red));
      return out;
    }
    case 'info':
      return ['', ...wrap(item.text, width).map((l) => chalk.dim(l))];
    case 'error':
      return ['', ...hanging(item.text, width, chalk.red('✗ '), '  ', 2, chalk.red)];
  }
}
