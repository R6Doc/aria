import chalk from 'chalk';
import stringWidth from 'string-width';
import wrapAnsi from 'wrap-ansi';

/**
 * Minimal Markdown → styled terminal lines, for assistant replies. Handles what models actually
 * write: headings, bold/italic/strike, inline code, fenced code blocks, lists (nested, numbered,
 * task lists), tables, block quotes, links and horizontal rules. Unclosed code fences (while a
 * reply is still streaming) render as code up to the end.
 */

const codeStyle = chalk.rgb(230, 180, 120);
const inlineCodeStyle = chalk.rgb(230, 180, 120);
const bullets = ['•', '◦', '▪'];

/** Wrap prose: spaces at wrap points are dropped. */
function wrapTo(text: string, width: number): string[] {
  return wrapAnsi(text, Math.max(4, width), { hard: true, trim: true }).split('\n');
}

/** Wrap code: whitespace is significant, so keep it. */
function wrapCode(text: string, width: number): string[] {
  return wrapAnsi(text, Math.max(4, width), { hard: true, trim: false }).split('\n');
}

/** Wrap with a first-line prefix and an indent for continuation lines. */
function hang(text: string, width: number, first: string, rest: string): string[] {
  const w = Math.max(4, width - stringWidth(first));
  return wrapTo(text, w).map((l, i) => (i === 0 ? first : rest) + l);
}

/** Inline formatting. Code spans are protected so their contents stay literal. */
export function inline(src: string): string {
  const parts = src.split(/(`+[^`]*?`+)/g);
  return parts
    .map((part, i) => {
      if (i % 2 === 1) return inlineCodeStyle(part.replace(/^`+\s?|\s?`+$/g, ''));
      return part
        .replace(/\\([\\`*_{}[\]()#+\-.!|~>])/g, (_, c) => `\u0000${c.charCodeAt(0)}\u0000`) // escaped chars
        .replace(/!\[([^\]]*)\]\(([^)\s]+)[^)]*\)/g, (_, alt, url) => chalk.dim(`[image: ${alt || url}]`))
        .replace(/\[([^\]]+)\]\(([^)\s]+)[^)]*\)/g, (_, t, url) => (t === url ? chalk.underline(url) : `${chalk.underline(t)} ${chalk.dim(`(${url})`)}`))
        .replace(/<(https?:\/\/[^>\s]+)>/g, (_, url) => chalk.underline(url))
        .replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, (_, __, t) => chalk.bold(t))
        .replace(/(^|[^\w*])\*(?=\S)([^*\n]*?\S)\*(?!\*)/g, (_, pre, t) => pre + chalk.italic(t))
        .replace(/(^|[^\w])_(?=\S)([^_\n]*?\S)_(?![\w])/g, (_, pre, t) => pre + chalk.italic(t))
        .replace(/~~(?=\S)([\s\S]*?\S)~~/g, (_, t) => chalk.strikethrough(t))
        .replace(/\u0000(\d+)\u0000/g, (_, c) => String.fromCharCode(Number(c)));
    })
    .join('');
}

const FENCE = /^(\s*)(`{3,}|~{3,})\s*([\w+#.-]*)/;
const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const HR = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;
const LIST = /^(\s*)([-*+]|\d{1,3}[.)])\s+(.*)$/;
const QUOTE = /^\s{0,3}>\s?(.*)$/;
const TABLE_SEP = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

function splitRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  return s.split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
}

function renderTable(rows: string[][], aligns: ('l' | 'c' | 'r')[], width: number): string[] {
  const n = Math.max(...rows.map((r) => r.length));
  const cells = rows.map((r) => Array.from({ length: n }, (_, i) => inline(r[i] ?? '')));
  const natural = Array.from({ length: n }, (_, i) => Math.max(3, ...cells.map((r) => stringWidth(r[i]))));
  const avail = Math.max(n * 4, width - 2 - (n - 1) * 3);
  const widths = [...natural];
  // Shrink the widest columns until the table fits: first never below 12 (keeps short values like
  // names and numbers intact while long text columns wrap), then down to 4 if it still doesn't fit.
  for (const floor of [12, 4]) {
    while (widths.reduce((a, b) => a + b, 0) > avail) {
      const candidates = widths.map((w, i) => (w > Math.min(floor, natural[i]) ? w : -1));
      const max = Math.max(...candidates);
      if (max < 0) break;
      widths[candidates.indexOf(max)]--;
    }
  }
  const pad = (s: string, w: number, a: 'l' | 'c' | 'r') => {
    const gap = Math.max(0, w - stringWidth(s));
    if (a === 'r') return ' '.repeat(gap) + s;
    if (a === 'c') return ' '.repeat(Math.floor(gap / 2)) + s + ' '.repeat(Math.ceil(gap / 2));
    return s + ' '.repeat(gap);
  };
  const out: string[] = [];
  const sep = chalk.dim(' │ ');
  cells.forEach((row, r) => {
    const wrapped = row.map((c, i) => wrapTo(c, widths[i]));
    const height = Math.max(...wrapped.map((w) => w.length));
    for (let k = 0; k < height; k++) {
      const line = wrapped.map((w, i) => pad(w[k] ?? '', widths[i], aligns[i] ?? 'l')).join(sep);
      out.push('  ' + (r === 0 ? chalk.bold(line) : line));
    }
    if (r === 0) out.push('  ' + chalk.dim(widths.map((w) => '─'.repeat(w)).join('─┼─')));
  });
  return out;
}

export function renderMarkdown(text: string, width: number): string[] {
  const src = text.replace(/\t/g, '  ').replace(/\r/g, '').split('\n');
  const out: string[] = [];
  let listIndent = -1; // indent of the current list's continuation text, -1 = not in a list
  let i = 0;
  const blank = () => {
    if (out.length && out[out.length - 1] !== '') out.push('');
  };

  while (i < src.length) {
    const line = src[i];

    // Fenced code block.
    const fence = line.match(FENCE);
    if (fence) {
      const [, ind, marker, lang] = fence;
      const body: string[] = [];
      i++;
      while (i < src.length && !new RegExp(`^\\s*${marker[0] === '`' ? '`' : '~'}{${marker.length},}\\s*$`).test(src[i])) {
        body.push(src[i].startsWith(ind) ? src[i].slice(ind.length) : src[i]);
        i++;
      }
      i++; // closing fence (or past the end while streaming)
      const bar = chalk.dim('│ ');
      if (lang) out.push(chalk.dim(`╭ ${lang}`));
      for (const b of body.length ? body : ['']) for (const w of wrapCode(b, width - 2)) out.push(bar + codeStyle(w));
      if (lang) out.push(chalk.dim('╰'));
      listIndent = -1;
      continue;
    }

    // Table: header row followed by a separator row.
    if (line.includes('|') && i + 1 < src.length && TABLE_SEP.test(src[i + 1])) {
      const aligns = splitRow(src[i + 1]).map((c) => (c.startsWith(':') && c.endsWith(':') ? 'c' : c.endsWith(':') ? 'r' : 'l')) as ('l' | 'c' | 'r')[];
      const rows = [splitRow(line)];
      i += 2;
      while (i < src.length && src[i].includes('|') && src[i].trim()) rows.push(splitRow(src[i++]));
      out.push(...renderTable(rows, aligns, width));
      listIndent = -1;
      continue;
    }

    const heading = line.match(HEADING);
    if (heading) {
      blank();
      const level = heading[1].length;
      const t = inline(heading[2]);
      const style = level === 1 ? chalk.bold.underline : level === 2 ? chalk.bold : chalk.bold.dim;
      out.push(...wrapTo(style(t), width));
      listIndent = -1;
      i++;
      continue;
    }

    if (HR.test(line)) {
      out.push(chalk.dim('─'.repeat(Math.min(width, 48))));
      listIndent = -1;
      i++;
      continue;
    }

    const quote = line.match(QUOTE);
    if (quote) {
      out.push(...hang(chalk.italic(inline(quote[1])), width, chalk.dim('│ '), chalk.dim('│ ')));
      i++;
      continue;
    }

    const item = line.match(LIST);
    if (item) {
      const level = Math.min(Math.floor(item[1].length / 2), 4);
      let marker = /\d/.test(item[2]) ? item[2].replace(')', '.') : bullets[level % bullets.length];
      let body = item[3];
      const task = body.match(/^\[([ xX])\]\s+(.*)$/);
      if (task) {
        marker = task[1] === ' ' ? '☐' : '☑';
        body = task[2];
      }
      const indent = '  '.repeat(level);
      const first = `${indent}${chalk.dim(marker)} `;
      const rest = indent + ' '.repeat(stringWidth(marker) + 1);
      out.push(...hang(inline(body), width, first, rest));
      listIndent = rest.length;
      i++;
      continue;
    }

    if (!line.trim()) {
      blank();
      // A blank line inside a list keeps the list going only if indented text follows.
      if (listIndent >= 0 && !(src[i + 1] && /^\s{2,}\S/.test(src[i + 1]))) listIndent = -1;
      i++;
      continue;
    }

    // Continuation of a list item (indented text under it).
    if (listIndent >= 0 && /^\s+\S/.test(line)) {
      const pad = ' '.repeat(listIndent);
      out.push(...hang(inline(line.trim()), width, pad, pad));
      i++;
      continue;
    }

    // Plain text. Single line breaks are kept: models use them on purpose (addresses, short lines).
    listIndent = -1;
    out.push(...wrapTo(inline(line.trim().replace(/( {2,}|\\)$/, '')), width));
    i++;
  }
  while (out.length && out[out.length - 1] === '') out.pop();
  return out;
}
