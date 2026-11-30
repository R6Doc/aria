export interface CommandInfo {
  name: string;
  description: string;
}

/** Shown in the slash-command menu, in this order. */
export const COMMANDS: CommandInfo[] = [
  { name: '/help', description: 'Show commands and keyboard shortcuts' },
  { name: '/status', description: 'Project, session, model, context usage and git status' },
  { name: '/model', description: 'Choose which model the server runs' },
  { name: '/new', description: 'Start a fresh session' },
  { name: '/resume', description: 'Resume a previous session' },
  { name: '/copy', description: 'Copy the last reply to the clipboard (/copy 2 for the one before)' },
  { name: '/memory', description: 'Show what Aria remembers about you and this project' },
  { name: '/mcp', description: 'Show connected MCP servers and their tools' },
  { name: '/compact', description: 'Summarize older messages to free up context' },
  { name: '/init', description: 'Analyze the project and generate ARIA.md' },
  { name: '/exit', description: 'Save and quit' },
];

/** Commands matching what the user typed after "/": prefix matches first, then substring matches. */
export function matchCommands(input: string): CommandInfo[] {
  const q = input.toLowerCase();
  if (!q.startsWith('/') || /\s/.test(q)) return [];
  const prefix = COMMANDS.filter((c) => c.name.startsWith(q));
  const inner = q.length > 1 ? COMMANDS.filter((c) => !c.name.startsWith(q) && c.name.includes(q.slice(1))) : [];
  return [...prefix, ...inner];
}

export const HELP_TEXT = `Commands
  /help            Show this help
  /status          Project, session, model, context usage and git status
  /model           Pick a model to load on the server (/model <name> loads directly)
  /new             Start a fresh session
  /resume          Pick a previous session of this project to continue
  /resume latest   Continue the most recent session
  /copy [n]        Copy the last (or nth-from-last) reply to the clipboard
  /memory          Show what Aria remembers about you and this project
  /mcp             Show MCP servers (configure in ~/.aria/mcp.json)
  /compact         Summarize older messages to free up context
  /init            Analyze the project and generate ARIA.md
  /exit            Save and quit

Keys
  Enter            Send
  ↑/↓, wheel       Scroll        PgUp/PgDn   Scroll a page
  Ctrl+V           Paste an image from the clipboard (shows as [Image #1])
  Drag             Select text in the conversation; it is copied when you release (Esc clears)
  Ctrl+S           Terminal's own selection (e.g. to select in the input box); again to go back
  Ctrl+P / Ctrl+N  Previous / next input
  /                Show commands (↑/↓ to pick, Tab to complete, Enter to run)
  Shift+Tab        Cycle permission mode: default → accept edits → auto
  Esc              Interrupt the agent
  Ctrl+C           Interrupt (while working) · clear input · press twice to quit

Approvals
  y = yes   a = always for this session   n / Esc = no`;

export const INIT_PROMPT = (exists: boolean) => `Analyze this project and ${exists ? 'propose an updated' : 'create an'} ARIA.md file in the project root that gives a coding agent the context it needs to work here.

Steps:
1. Inspect the directory structure (list_directory, glob). Skip node_modules, build output and vendored code.
2. Identify the programming languages, package manager(s) and project configuration files.
3. Identify frameworks and key dependencies (read package.json / pyproject.toml / Gemfile / etc. if present).
4. Read the important entry points and a few representative files.
5. Find how to install, build, run, lint and test the project.

Then write ARIA.md with write_file. Keep it concise (under ~80 lines) and specific to this project:
- One-paragraph overview
- Tech stack
- Directory layout (only the parts that matter)
- Commands (install / dev / build / test / lint)
- Conventions and patterns you observed
- Gotchas or things to be careful with
${exists ? '\nARIA.md already exists. Read it first and preserve anything the user wrote by hand. The user will be asked to approve the overwrite.' : ''}
Do not invent commands or facts you did not verify in the files.`;
