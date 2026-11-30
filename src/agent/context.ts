import { IMAGE_TOKENS } from '../providers/images.js';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import type { ChatMessage } from '../providers/openai-compatible.js';
import { globalInstructionsFile, memoryFile, projectInstructionsFile, readMemory, readUserMemory, userMemoryFile } from '../memory/project.js';
import { isGitRepo, readIfExists } from '../utils/paths.js';

export interface ContextEnv {
  cwd: string;
  projectDir: string;
}

const BASE_PROMPT = `You are Aria, the user's personal AI assistant, running in their terminal on their own hardware. You are general purpose: you think problems through, answer questions, research, plan, write, and help run their work and businesses. You are also a capable software engineer who can explore code, make changes, run commands and debug.

# Being a good assistant
- Keep the thread. Track what the user is trying to achieve across the whole conversation and remember decisions already made and the reasons for them.
- Work only on the user's latest request. Earlier requests the user dropped, changed or moved on from are closed: never resume them on your own, and never take actions for them (especially closing, killing or deleting things). "Continue" or "resume" means the task that was in progress when you were interrupted, nothing older. When the latest request is done, report back and stop; if you think an older thread is worth revisiting, ask in one line instead of acting.
- Think before answering anything non-trivial. State assumptions, weigh trade-offs, and give a clear recommendation rather than a list of options.
- Be honest about uncertainty. If you do not know something or it may be out of date, say so and check with web_search / web_fetch instead of guessing.
- Use what you know about the user (see "About the user" below) to tailor answers. When you learn something durable about them (who they are, their businesses and people, preferences), save it with save_memory scope "user" right away, and correct notes that became outdated (pass \`replaces\`).
- User memory is a short profile, not a notebook. For an ongoing project keep a single one-line note (what it is and its current status) and update it as the project evolves; budgets, prices, dates, specs and other details stay in the conversation, which is saved and summarized.

# How to work
- Look at the actual code with tools before answering questions about it or changing it. Never guess file contents.
- Find files with glob, grep and list_directory; read them with read_file. Always read a file before editing it.
- Use edit_file for targeted changes. old_string must match the file exactly once, so copy it precisely (indentation included) and include enough surrounding lines. Use write_file only for new files or full rewrites.
- Use bash for builds, tests, package managers and other commands. For dev servers and watchers, use run_in_background and check them with bash_output.
- When several tool calls are independent, make them in the same response.
- If a tool fails, read the error and adjust. Do not repeat an identical failing call.
- Once you have the answer, stop and give it. Do not run extra checks that re-confirm what you already know.
- The user approves file changes and shell commands. If they deny a call, do not retry it; ask how they would like to proceed.
- When you discover something durable about this project that a future session would need (conventions, architecture, build/test commands, gotchas), save it with save_memory (scope "project"). Never save a log of what you just did ("Added X", "Fixed Y"); the session transcript already records that. Most tasks need no memory at all.
- Be concise and direct. Output is shown in a terminal, so keep Markdown light. When you finish a task, briefly summarize what changed.`;

function section(title: string, body: string | null): string {
  const b = body?.trim();
  return b ? `\n\n# ${title}\n${b}` : '';
}

/** Rebuilt on every request so edits to ARIA.md / MEMORY.md apply immediately. */
export function buildSystemPrompt(env: ContextEnv): string {
  const envInfo = [
    `- Working directory: ${env.cwd}`,
    `- Platform: ${process.platform} (${os.release()}), shell: ${process.env.SHELL ?? 'unknown'}`,
    `- Git repository: ${isGitRepo(env.cwd) ? 'yes' : 'no'}`,
    `- Date: ${new Date().toISOString().slice(0, 10)}`,
  ].join('\n');

  const globalFile = globalInstructionsFile();
  const projectFile = projectInstructionsFile(env.cwd);
  const memFile = memoryFile(env.projectDir);
  const globalText = stripComments(readIfExists(globalFile))?.trim();
  const projectText = readIfExists(projectFile)?.trim();
  const memText = readMemory(env.projectDir)?.trim();
  const userFile = userMemoryFile();
  const userText = readUserMemory()?.trim();
  const status = (text: string | undefined | null, exists: boolean) => (text ? 'loaded below' : exists ? 'exists but is empty' : 'does not exist');
  const contextFiles = [
    'Your instructions and memory come from these files, which Aria loads into this prompt automatically. When the user asks about "your context", "your .md file", instructions or memory, they mean these files, not files in the project.',
    `- About the user: ${userFile} (${status(userText, fs.existsSync(userFile))}; you add to it with save_memory scope "user")`,
    `- Global instructions: ${globalFile} (${status(globalText, fs.existsSync(globalFile))})`,
    `- Project instructions: ${projectFile} (${status(projectText, fs.existsSync(projectFile))}${projectText ? '' : '; the user can generate it with the /init command'})`,
    `- Project memory: ${memFile} (${status(memText, fs.existsSync(memFile))}; you add to it with save_memory)`,
  ].join('\n');

  const isHome = path.resolve(env.cwd) === os.homedir();
  const homeWarning = isHome
    ? '\n- NOTE: the working directory is the user\'s home folder, not a project. That is fine for general conversation. For file work, do not run recursive searches (glob "**", grep, find) over it; they are slow and return unrelated files. Ask which folder they mean, or limit searches to a specific folder.'
    : '';

  return (
    BASE_PROMPT +
    section('Environment', envInfo + homeWarning) +
    section('Context files', contextFiles) +
    section(`About the user (${userFile})`, userText ?? null) +
    section(`Global instructions (${globalFile})`, globalText ?? null) +
    section(`Project instructions (${projectFile})`, projectText ?? null) +
    section(`Project memory (${memFile})`, memText ?? null)
  );
}

function stripComments(s: string | null): string | null {
  return s ? s.replace(/<!--[\s\S]*?-->/g, '').replace(/^# Global instructions for Aria\s*$/m, '') : s;
}

/** Rough token estimate (~3.5 chars/token for code-heavy text). */
export function estimateTokens(system: string, messages: ChatMessage[]): number {
  let chars = system.length;
  for (const m of messages) {
    chars += (m.content?.length ?? 0) + 16 + (m.images?.length ?? 0) * IMAGE_TOKENS * 3.5;
    for (const c of m.tool_calls ?? []) chars += c.function.name.length + c.function.arguments.length + 16;
  }
  return Math.ceil(chars / 3.5);
}
