import { spawnSync } from 'node:child_process';
import { clipboardImage, imagePathFromPaste, placeholderForImage, placeholderForText } from './paste.js';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';

/**
 * Full-screen terminal handling: alternate screen buffer (like vim/htop/Claude Code). The
 * alternate screen also keeps Warp from mangling the UI, since Warp treats alt-screen programs
 * as full-screen apps instead of trying to manage them as a command block.
 *
 * Scrolling: by default we capture the mouse so the wheel scrolls in every terminal (many embedded
 * terminals ignore "alternate scroll mode"). Ctrl+S toggles "select mode", which releases the mouse
 * so text can be selected and copied natively; /copy copies the last reply. `mouse: false` starts
 * in select mode, relying on alternate scroll mode (wheel → ↑/↓ keys) where the terminal supports it.
 */

const ENTER_ALT = '\x1b[?1049h\x1b[H\x1b[2J';
const LEAVE_ALT = '\x1b[?1049l';
const ALT_SCROLL_ON = '\x1b[?1007h';
const ALT_SCROLL_OFF = '\x1b[?1007l';
// 1000: clicks and wheel, 1002: also motion while a button is held (drag-to-select), 1006: SGR encoding.
const MOUSE_ON = '\x1b[?1000h\x1b[?1002h\x1b[?1006h';
const MOUSE_OFF = '\x1b[?1002l\x1b[?1000l\x1b[?1006l';
const SHOW_CURSOR = '\x1b[?25h';
// The input draws its own cursor. Ink hides the terminal's cursor via stderr, once, which some
// terminals miss or undo on the alternate screen, leaving a stray block below the frame.
export const HIDE_CURSOR = '\x1b[?25l';
// Bracketed paste: the terminal wraps pasted text in ESC[200~ … ESC[201~, so a paste can be told
// apart from typing (long pastes become placeholders instead of flooding the input).
const PASTE_ON = '\x1b[?2004h';
const PASTE_OFF = '\x1b[?2004l';
const PASTE_START = '\x1b[200~';
const PASTE_END = '\x1b[201~';

/**
 * Tab/window title (OSC 0). Warp, iTerm2, Terminal.app and others show it on the tab, the same way
 * Claude Code shows "✳ <session title>". Terminals restore their own title when we clear it.
 */
let titled = false;
export function setTitle(text: string): void {
  if (!process.stdout.isTTY) return;
  titled = true;
  process.stdout.write(`\x1b]0;${text.replace(/[\x00-\x1f\x7f]/g, ' ')}\x07`);
}
function clearTitle(): void {
  if (titled) process.stdout.write('\x1b]0;\x07');
  titled = false;
}

export const screenEvents = new EventEmitter(); // emits 'wheel' with -1 (up) | 1 (down), and 'toggleSelect' (Ctrl+S)

let active = false;
let mouse = false;

export function enterFullscreen(captureMouse: boolean): void {
  if (!process.stdout.isTTY || active) return;
  active = true;
  mouse = captureMouse;
  process.stdout.write(ENTER_ALT + (mouse ? MOUSE_ON : ALT_SCROLL_ON) + PASTE_ON + HIDE_CURSOR);
}

/**
 * Switch mouse capture on (wheel scrolls in every terminal, but drag-select is taken over) or off
 * (native text selection works; the wheel only scrolls in terminals that support alternate scroll mode).
 */
export function setMouseCapture(on: boolean): void {
  if (!active || on === mouse) return;
  mouse = on;
  process.stdout.write(on ? ALT_SCROLL_OFF + MOUSE_ON : MOUSE_OFF + ALT_SCROLL_ON);
}

export function isMouseCaptured(): boolean {
  return mouse;
}

/** Copy text to the clipboard: pbcopy on macOS, plus OSC 52 (works in most terminals and over ssh). */
export function copyToClipboard(text: string): boolean {
  let ok = false;
  if (process.platform === 'darwin') {
    try {
      ok = spawnSync('pbcopy', { input: text }).status === 0;
    } catch {}
  }
  if (!ok && process.stdout.isTTY) {
    process.stdout.write(`\x1b]52;c;${Buffer.from(text).toString('base64')}\x07`);
    ok = true;
  }
  return ok;
}

/** Safe to call multiple times (normal exit, signals, crashes). */
export function exitFullscreen(): void {
  if (!active) return;
  active = false;
  process.stdout.write((mouse ? MOUSE_OFF : ALT_SCROLL_OFF) + PASTE_OFF + LEAVE_ALT + SHOW_CURSOR);
  clearTitle();
}

// SGR mouse report: ESC [ < button ; col ; row (M|m)
const MOUSE_RE = /\x1b\[<(\d+);(\d+);(\d+)([Mm])/g;
// Escape sequences, a lone ESC, or runs of ordinary text.
// Ctrl+letter keys (except Tab/Enter/newline, so multi-line pastes stay intact) become their own
// chunk: Ink only recognizes a control key when it arrives alone.
const TOKEN_RE = /\x1b\[[0-9;?<]*[A-Za-z~]|\x1bO[A-Za-z]|\x1b[^[O]|\x1b|[\x01-\x08\x0b\x0c\x0e-\x1a]|[^\x1b\x01-\x08\x0b\x0c\x0e-\x1a]+/g;

/**
 * A stdin stand-in for Ink. It strips mouse reports (turning wheel events into 'wheel' events)
 * and splits batched escape sequences into separate chunks. Spinning the wheel can deliver
 * "↑↑↑" in one read, which Ink would otherwise not recognize as arrow keys. Raw-mode calls are
 * forwarded to the real stdin.
 */
export function createInputProxy(): NodeJS.ReadStream {
  const real = process.stdin;
  const proxy = new PassThrough({ objectMode: true }) as unknown as NodeJS.ReadStream & PassThrough;
  Object.assign(proxy, {
    isTTY: real.isTTY,
    setEncoding() {
      return proxy; // we already write strings
    },
    setRawMode(mode: boolean) {
      real.setRawMode?.(mode);
      return proxy;
    },
    ref() {
      real.ref();
      return proxy;
    },
    unref() {
      real.unref();
      return proxy;
    },
  });
  // Plain text (typed characters, paste placeholders) is merged into one write: the text field
  // computes each insert from the value of its last render, so two quick writes would lose one.
  let pending = '';
  const flush = () => {
    if (pending) proxy.write(pending);
    pending = '';
  };
  // Pastes can arrive split across several chunks, so collect until the end marker.
  let pasting = false;
  let pasteBuf = '';
  const finishPaste = (raw: string) => {
    const file = imagePathFromPaste(raw);
    if (file) {
      // A dragged-in or pasted image path: attach it as an image.
      pending += placeholderForImage(file) + ' ';
    } else if (raw.trim()) {
      pending += placeholderForText(raw);
    } else {
      // Some terminals send an empty paste when the clipboard holds only an image.
      void pasteClipboardImage();
    }
  };
  const pasteClipboardImage = async () => {
    const file = await clipboardImage();
    if (file) proxy.write(placeholderForImage(file) + ' ');
    else screenEvents.emit('notice', 'No image on the clipboard. Copy an image (or take a screenshot with Ctrl+Shift+Cmd+4), then press Ctrl+V.');
  };
  real.on('data', (buf: Buffer) => {
    let chunk = buf.toString('utf8');
    // Route bracketed-paste content around the tokenizer.
    let typed = '';
    while (chunk) {
      if (pasting) {
        const end = chunk.indexOf(PASTE_END);
        if (end === -1) {
          pasteBuf += chunk;
          chunk = '';
        } else {
          pasteBuf += chunk.slice(0, end);
          chunk = chunk.slice(end + PASTE_END.length);
          pasting = false;
          if (typed) handleTyped(typed);
          typed = '';
          finishPaste(pasteBuf);
          pasteBuf = '';
        }
      } else {
        const start = chunk.indexOf(PASTE_START);
        if (start === -1) {
          typed += chunk;
          chunk = '';
        } else {
          typed += chunk.slice(0, start);
          chunk = chunk.slice(start + PASTE_START.length);
          pasting = true;
        }
      }
    }
    if (typed) handleTyped(typed);
    flush();
  });
  const handleTyped = (raw: string) => {
    const text = raw.replace(MOUSE_RE, (_m, code: string, x: string, y: string, kind: string) => {
      const c = Number(code);
      if (c & 64) screenEvents.emit('wheel', c & 1 ? 1 : -1); // 64 = wheel up, 65 = wheel down (+ modifier bits)
      else if ((c & 3) === 0) {
        // Left button: press (M), drag (32 = motion flag) or release (m). Coordinates are 1-based.
        const type = kind === 'm' ? 'up' : c & 32 ? 'drag' : 'down';
        screenEvents.emit('mouse', { type, x: Number(x), y: Number(y) });
      } else if (kind === 'm') screenEvents.emit('mouse', { type: 'up', x: Number(x), y: Number(y) });
      return '';
    });
    for (const token of text.match(TOKEN_RE) ?? []) {
      // Ctrl+S (select mode) is handled here: the text field would otherwise type it as an "s".
      if (token === '\x13') screenEvents.emit('toggleSelect');
      // Ctrl+V pastes an image from the clipboard (terminals can't paste images themselves).
      else if (token === '\x16') void pasteClipboardImage();
      else if (token[0] !== '\x1b' && token.charCodeAt(0) >= 0x20) pending += token;
      else {
        flush();
        proxy.write(token);
      }
    }
  };
  return proxy;
}

/** cli/index.ts emits 'repaint' after wiping the screen; the App re-renders in response. */
export const repaintBus = new EventEmitter();
