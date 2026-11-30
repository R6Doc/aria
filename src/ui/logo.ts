import chalk from 'chalk';

/**
 * The Aria mark (a white "A" whose right leg fades into the background), drawn with half-block
 * characters: each character cell holds two vertical pixels (▀ = top in the foreground color,
 * bottom in the background color). Values are gray levels; -1 is transparent.
 * Traced from the Aria logo outline at 16×14 pixels → 16 columns × 7 rows.
 */
const PIXELS: number[][] = [
  [-1, -1, -1, -1, -1, -1, -1, 81, -1, -1, -1, -1, -1, -1, -1, -1],
  [-1, -1, -1, -1, -1, -1, 236, 236, -1, -1, -1, -1, -1, -1, -1, -1],
  [-1, -1, -1, -1, -1, 106, 236, 236, 220, -1, -1, -1, -1, -1, -1, -1],
  [-1, -1, -1, -1, -1, 235, 234, 235, 236, 53, -1, -1, -1, -1, -1, -1],
  [-1, -1, -1, -1, 220, 235, 222, 135, 236, 236, -1, -1, -1, -1, -1, -1],
  [-1, -1, -1, -1, 236, 235, -1, -1, 234, 234, 173, -1, -1, -1, -1, -1],
  [-1, -1, -1, 236, 236, 201, -1, -1, -1, 216, 216, -1, -1, -1, -1, -1],
  [-1, -1, 120, 236, 236, 235, 220, 200, 164, 167, 194, 192, -1, -1, -1, -1],
  [-1, -1, 236, 236, 236, 235, 220, 200, 180, -1, 172, 171, 97, -1, -1, -1],
  [-1, 226, 236, 236, -1, -1, -1, -1, -1, -1, 52, 149, 149, -1, -1, -1],
  [53, 236, 236, -1, -1, -1, -1, -1, -1, -1, -1, 128, 127, 125, -1, -1],
  [143, 230, 135, -1, -1, -1, -1, -1, -1, -1, -1, -1, 105, 104, 43, -1],
  [-1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, 49, 82, 82, -1],
  [-1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, 62, 61, 47],

];

export const LOGO_WIDTH = PIXELS[0].length;

export function logoLines(): string[] {
  const lines: string[] = [];
  for (let y = 0; y < PIXELS.length; y += 2) {
    let line = '';
    for (let x = 0; x < LOGO_WIDTH; x++) {
      const top = PIXELS[y][x];
      const bottom = PIXELS[y + 1]?.[x] ?? -1;
      if (top < 0 && bottom < 0) line += ' ';
      else if (bottom < 0) line += chalk.rgb(top, top, top)('▀');
      else if (top < 0) line += chalk.rgb(bottom, bottom, bottom)('▄');
      else line += chalk.rgb(top, top, top).bgRgb(bottom, bottom, bottom)('▀');
    }
    lines.push(line);
  }
  return lines;
}
