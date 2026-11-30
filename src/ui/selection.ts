import chalk from 'chalk';
import stringWidth from 'string-width';

/**
 * Mouse text selection inside Aria's own transcript. Aria captures the mouse (so the wheel scrolls
 * in every terminal), which stops the terminal's native drag-to-select; this re-implements it:
 * drag to highlight, release to copy.
 *
 * Positions are { line, col }: line = index into the transcript's rendered lines (stable while
 * scrolling), col = display column (wide characters count as 2).
 */
export interface Point {
  line: number;
  col: number;
}
export interface Selection {
  anchor: Point;
  head: Point;
}

export const stripAnsi = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, '').replace(/\x1b\]8;[^\x07]*\x07/g, '');

/** Character index in `plain` at display column `col` (clamped to the string). */
export function colToIndex(plain: string, col: number): number {
  let w = 0;
  let i = 0;
  for (const ch of plain) {
    const cw = stringWidth(ch);
    if (w + cw > col) return i;
    w += cw;
    i += ch.length;
  }
  return plain.length;
}

export function ordered(sel: Selection): [Point, Point] {
  const { anchor: a, head: b } = sel;
  return a.line < b.line || (a.line === b.line && a.col <= b.col) ? [a, b] : [b, a];
}

export const isEmpty = (sel: Selection) => sel.anchor.line === sel.head.line && sel.anchor.col === sel.head.col;

/** Selected [start, end) character range on one line, or null if the line isn't selected. */
export function rangeOnLine(sel: Selection, line: number, plain: string): [number, number] | null {
  const [s, e] = ordered(sel);
  if (line < s.line || line > e.line) return null;
  const from = line === s.line ? colToIndex(plain, s.col) : 0;
  const to = line === e.line ? colToIndex(plain, e.col + 1) : plain.length;
  return [from, Math.max(from, to)];
}

/** The selected text: whole lines in between, trailing spaces trimmed. */
export function selectedText(lines: string[], sel: Selection): string {
  const [s, e] = ordered(sel);
  const out: string[] = [];
  for (let i = s.line; i <= e.line && i < lines.length; i++) {
    const plain = stripAnsi(lines[i] ?? '');
    const r = rangeOnLine(sel, i, plain);
    if (r) out.push(plain.slice(r[0], r[1]).replace(/\s+$/, ''));
  }
  return out.join('\n');
}

/** A rendered line with the selected part shown inverted (that line loses its colors while selected). */
export function highlightLine(line: string, sel: Selection, index: number): string {
  const plain = stripAnsi(line);
  const r = rangeOnLine(sel, index, plain);
  if (!r) return line;
  const [a, b] = r;
  const mid = plain.slice(a, b);
  // An empty line inside a multi-line selection gets a 1-column marker so the selection looks continuous.
  return plain.slice(0, a) + chalk.inverse(mid || (plain.length === 0 ? ' ' : '')) + plain.slice(b);
}
