import path from 'node:path';
import type { AriaConfig } from '../config/defaults.js';
import type { Tool } from '../tools/registry.js';
import { canonicalPath, expandHome, resolveIn } from '../utils/paths.js';

export type Decision = 'allow' | 'ask' | 'deny';

export interface PermissionCheck {
  decision: Decision;
  reason?: string;
  /** Key used for "always allow this session". */
  key: string;
  /** Whether "always allow" may be offered for this call. */
  canRemember: boolean;
}

const SENSITIVE_FILE_PATTERNS = [
  /^\.env(\..+)?$/,
  /\.(pem|key|p12|pfx|keystore|jks)$/i,
  /^id_(rsa|ed25519|ecdsa|dsa)(\.pub)?$/,
  /^credentials(\.json)?$/i,
  /^\.?secrets?(\..+)?$/i,
];
const SAFE_ENV_TEMPLATES = /^\.env\.(example|sample|template|dist)$/;

/** Text in a shell command that suggests it touches credentials. */
const SENSITIVE_IN_COMMAND = /(\.ssh\/|\.aws\/|\.gnupg|\.env\b(?!\.(example|sample|template))|id_rsa|id_ed25519|\.netrc|\.npmrc|Keychains)/;

/**
 * default: ask before edits and commands. acceptEdits: file edits run without asking.
 * auto: everything runs without asking, except risky or credential-touching commands.
 * Hard denials (protected paths, denied commands) apply in every mode.
 */
export type PermissionMode = 'default' | 'acceptEdits' | 'auto';
export const PERMISSION_MODES: PermissionMode[] = ['default', 'acceptEdits', 'auto'];

const EDIT_TOOLS = new Set(['write_file', 'edit_file']);

/** Commands that still ask in auto mode: destructive, irreversible or outward-facing. */
const RISKY_IN_AUTO: [RegExp, string][] = [
  [/\brm\s+(-\S*[rRf]|--recursive|--force)/, 'deletes files recursively or forcibly'],
  [/\bgit\s+(push|reset\s+--hard|clean\s+-\S*f|checkout\s+--\s|restore\s|branch\s+-D|rebase|filter-branch)/, 'changes git history or the remote'],
  [/\b(npm|pnpm|yarn)\s+publish\b|\bgh\s+(pr|release|repo)\s+(create|merge|delete)/, 'publishes or changes something outside this machine'],
  [/(curl|wget)[^|]*\|\s*(ba|z)?sh\b/, 'pipes a downloaded script into a shell'],
  [/\b(chmod|chown)\s+-R\b/, 'changes permissions recursively'],
  [/\b(kill|killall|pkill)\b/, 'stops processes'],
  [/\bdrop\s+(table|database)\b|\btruncate\s+table\b/i, 'deletes database data'],
  [/\b(ssh|scp|rsync)\s/, 'connects to another machine'],
  [/\bdocker\s+(rm|rmi|system\s+prune|volume\s+rm)\b/, 'deletes containers, images or volumes'],
];

export function riskyInAuto(cmd: string): string | null {
  for (const [re, why] of RISKY_IN_AUTO) if (re.test(cmd)) return why;
  return null;
}

export class PermissionManager {
  private sessionAllowed = new Set<string>();
  mode: PermissionMode = 'default';

  constructor(private config: AriaConfig) {}

  private isAuthorized(abs: string): boolean {
    return this.config.allowedSensitivePaths.some((p) => {
      const a = canonicalPath(p);
      return abs === a || abs.startsWith(a + path.sep);
    });
  }

  /** Returns a reason string if the path is sensitive and not explicitly authorized. */
  sensitivePathReason(cwd: string, p: string): string | null {
    const abs = canonicalPath(resolveIn(cwd, p));
    if (this.isAuthorized(abs)) return null;
    for (const denied of this.config.deniedPaths) {
      const d = canonicalPath(expandHome(denied));
      if (abs === d || abs.startsWith(d + path.sep)) return `${p} is inside a protected location (${denied})`;
    }
    const base = path.basename(abs);
    if (!SAFE_ENV_TEMPLATES.test(base) && SENSITIVE_FILE_PATTERNS.some((r) => r.test(base))) {
      return `${base} looks like a credentials file. Add it to allowedSensitivePaths in ~/.aria/settings.json to authorize.`;
    }
    return null;
  }

  check(tool: Tool, args: any, cwd: string): PermissionCheck {
    // 1. Sensitive paths are denied for every tool.
    for (const p of tool.paths?.(args) ?? []) {
      if (typeof p !== 'string') continue;
      const reason = this.sensitivePathReason(cwd, p);
      if (reason) return { decision: 'deny', reason, key: tool.name, canRemember: false };
    }

    // 2. Shell commands: hard deny list, then sensitive-looking commands always ask.
    if (tool.name === 'bash') {
      const cmd = String(args?.command ?? '');
      for (const pattern of this.config.deniedCommands) {
        if (new RegExp(pattern).test(cmd)) {
          return { decision: 'deny', reason: `command matches a prohibited pattern (${pattern})`, key: 'bash', canRemember: false };
        }
      }
      const first = cmd.trim().split(/\s+/)[0] ?? '';
      const key = `bash:${first}`;
      if (SENSITIVE_IN_COMMAND.test(cmd)) {
        return { decision: 'ask', reason: 'this command may access credentials', key, canRemember: false };
      }
      if (this.mode === 'auto') {
        const why = riskyInAuto(cmd);
        if (!why) return { decision: 'allow', key, canRemember: true };
        return { decision: 'ask', reason: `auto mode still asks: this command ${why}`, key, canRemember: false };
      }
      return this.sessionAllowed.has(key) ? { decision: 'allow', key, canRemember: true } : { decision: 'ask', key, canRemember: true };
    }

    if (tool.permission === 'safe') return { decision: 'allow', key: tool.name, canRemember: false };
    if (this.mode === 'auto' || (this.mode === 'acceptEdits' && EDIT_TOOLS.has(tool.name))) {
      return { decision: 'allow', key: tool.name, canRemember: true };
    }
    return this.sessionAllowed.has(tool.name)
      ? { decision: 'allow', key: tool.name, canRemember: true }
      : { decision: 'ask', key: tool.name, canRemember: true };
  }

  allowForSession(key: string): void {
    this.sessionAllowed.add(key);
  }

  reset(): void {
    this.sessionAllowed.clear();
  }
}

/** Human-readable label for an "always allow" key. */
export function describeKey(key: string): string {
  if (key.startsWith('bash:')) return `"${key.slice(5)}" commands`;
  return key === 'edit_file' || key === 'write_file' ? 'file edits' : key;
}
