import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { IMAGE_EXT } from '../providers/images.js';

/**
 * Pastes, Claude Code style: long or multi-line text becomes a "[Pasted text #1 +42 lines]"
 * placeholder in the input (the single-line text field can't show it), and clipboard images become
 * "[Image #1]". Placeholders are expanded when the message is sent.
 */

const texts = new Map<number, string>();
const images = new Map<number, string>();
let textCount = 0;
let imageCount = 0;

/** Pastes at least this long, or with a line break, are collapsed into a placeholder. */
export const COLLAPSE_CHARS = 200;

const TEXT_TOKEN = /\[Pasted text #(\d+)(?: \+\d+ lines?)?\]/g;
const IMAGE_TOKEN = /\[Image #(\d+)\]/g;

/** What to type into the input for a paste: the text itself if short, otherwise a placeholder. */
export function placeholderForText(raw: string): string {
  const text = raw.replace(/\r\n?/g, '\n');
  if (!text.includes('\n') && text.length < COLLAPSE_CHARS) return text;
  const n = ++textCount;
  texts.set(n, text);
  const lines = text.split('\n').length;
  return `[Pasted text #${n}${lines > 1 ? ` +${lines} lines` : ''}]`;
}

export function placeholderForImage(file: string): string {
  const n = ++imageCount;
  images.set(n, file);
  return `[Image #${n}]`;
}

/** Expand pasted-text placeholders and collect pasted images referenced in the message. */
export function expandPastes(input: string): { text: string; images: string[] } {
  const found: string[] = [];
  for (const m of input.matchAll(IMAGE_TOKEN)) {
    const f = images.get(Number(m[1]));
    if (f && fs.existsSync(f) && !found.includes(f)) found.push(f);
  }
  const text = input.replace(TEXT_TOKEN, (tok, n) => {
    const t = texts.get(Number(n));
    return t === undefined ? tok : `\n${t}\n`;
  });
  return { text: text.trim(), images: found };
}

/** A pasted string that is just the path of an image file (e.g. a file dragged into the terminal). */
export function imagePathFromPaste(raw: string): string | null {
  let p = raw.trim().replace(/^['"]|['"]$/g, '').replace(/\\ /g, ' ');
  if (p.startsWith('file://')) p = decodeURIComponent(p.slice(7));
  if (p.startsWith('~/')) p = path.join(os.homedir(), p.slice(2));
  if (!path.isAbsolute(p) || !IMAGE_EXT.test(p)) return null;
  try {
    return fs.statSync(p).isFile() ? p : null;
  } catch {
    return null;
  }
}

const run = (cmd: string, args: string[]) =>
  new Promise<{ ok: boolean; out: string }>((resolve) =>
    execFile(cmd, args, { timeout: 10_000 }, (err, stdout) => resolve({ ok: !err, out: String(stdout ?? '') })),
  );

/**
 * Save the clipboard's image to a temporary PNG. Terminals never send image data when pasting,
 * so this reads the system clipboard directly (macOS: AppleScript; Linux: wl-paste / xclip).
 * Returns null if the clipboard holds no image.
 */
export async function clipboardImage(): Promise<string | null> {
  const file = path.join(os.tmpdir(), `aria-paste-${Date.now()}.png`);
  if (process.platform === 'darwin') {
    const info = await run('osascript', ['-e', 'clipboard info']);
    if (!info.ok) return null;
    // Screenshots and most apps provide PNG; some (Preview, browsers) only TIFF, which sips converts.
    const cls = /PNGf/.test(info.out) ? 'PNGf' : /TIFF/.test(info.out) ? 'TIFF' : null;
    if (!cls) return null;
    const raw = cls === 'PNGf' ? file : file.replace(/\.png$/, '.tiff');
    const script = [
      `set img to (the clipboard as «class ${cls}»)`,
      `set f to open for access (POSIX file "${raw}") with write permission`,
      'set eof f to 0',
      'write img to f',
      'close access f',
    ];
    const res = await run('osascript', script.flatMap((l) => ['-e', l]));
    if (!res.ok || !fs.existsSync(raw)) return null;
    if (raw !== file) {
      const conv = await run('sips', ['-s', 'format', 'png', raw, '--out', file]);
      fs.rmSync(raw, { force: true });
      if (!conv.ok) return null;
    }
    return fs.statSync(file).size > 0 ? file : null;
  }
  if (process.platform === 'linux') {
    for (const [cmd, args] of [
      ['wl-paste', ['--type', 'image/png']],
      ['xclip', ['-selection', 'clipboard', '-t', 'image/png', '-o']],
    ] as const) {
      const ok = await new Promise<boolean>((resolve) => {
        const child = execFile(cmd, [...args], { encoding: 'buffer', timeout: 10_000, maxBuffer: 50 * 1024 * 1024 }, (err, stdout) => {
          if (err || !stdout?.length) return resolve(false);
          fs.writeFileSync(file, stdout as unknown as Buffer);
          resolve(true);
        });
        child.on('error', () => resolve(false));
      });
      if (ok) return file;
    }
  }
  return null;
}
