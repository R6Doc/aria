import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import type { ChatMessage } from './openai-compatible.js';

/**
 * Images travel as file paths inside Aria (sessions stay small) and are turned into base64
 * data URLs only when a request is sent to the model server.
 */

export const IMAGE_EXT = /\.(png|jpe?g|gif|webp)$/i;
const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' };
const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
/** Rough token cost of one image for context accounting (vision encoders use a few hundred to ~1.5k). */
export const IMAGE_TOKENS = 1200;

export function imageDataUrl(file: string): string {
  const ext = path.extname(file).slice(1).toLowerCase();
  return `data:${MIME[ext] ?? 'image/png'};base64,${fs.readFileSync(file).toString('base64')}`;
}

/** Problem with an image file, or null if it can be sent. */
export function imageProblem(file: string): string | null {
  if (!IMAGE_EXT.test(file)) return 'not a supported image type (png, jpg, gif, webp)';
  let st: fs.Stats;
  try {
    st = fs.statSync(file);
  } catch {
    return 'file not found';
  }
  if (!st.isFile()) return 'not a file';
  if (st.size > MAX_IMAGE_BYTES) return `too large (${Math.round(st.size / 1024 / 1024)} MB, max 15 MB)`;
  return null;
}

/** Convert Aria messages to the OpenAI wire format (content parts for messages with images). */
export function toWireMessages(messages: ChatMessage[]): object[] {
  return messages.map((m) => {
    if (!m.images?.length) {
      const { images: _i, ...rest } = m;
      return rest;
    }
    const parts: object[] = [{ type: 'text', text: m.content ?? '' }];
    for (const img of m.images) {
      const problem = imageProblem(img);
      parts.push(problem ? { type: 'text', text: `[image ${img} unavailable: ${problem}]` } : { type: 'image_url', image_url: { url: imageDataUrl(img) } });
    }
    const { images: _i, ...rest } = m;
    return { ...rest, content: parts };
  });
}

/**
 * Find image files referenced in user input: plain paths, ~/paths, quoted paths, and paths with
 * backslash-escaped spaces (what terminals insert when you drag a file in).
 */
export function findImagePaths(text: string, cwd: string): string[] {
  const re = /'([^']+?\.(?:png|jpe?g|gif|webp))'|"([^"]+?\.(?:png|jpe?g|gif|webp))"|((?:[^\s'"\\]|\\.)+?\.(?:png|jpe?g|gif|webp))(?=[\s,;:!?)]|$)/gi;
  const found: string[] = [];
  for (const m of text.matchAll(re)) {
    let p = (m[1] ?? m[2] ?? m[3]).replace(/\\(.)/g, '$1');
    if (p.startsWith('~/')) p = path.join(os.homedir(), p.slice(2));
    const abs = path.resolve(cwd, p);
    if (!found.includes(abs) && imageProblem(abs) === null) found.push(abs);
  }
  return found;
}
