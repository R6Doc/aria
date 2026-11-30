// node aria-run.mjs <workdir> <prompt> — one fresh Aria session in auto mode (anything auto mode still asks about is denied).
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const [dir, prompt] = process.argv.slice(2);
const A = path.join(os.homedir(), 'Developer/aria/dist');
process.env.ARIA_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'aria-bench-'));
fs.copyFileSync(path.join(os.homedir(), '.aria/config.json'), path.join(process.env.ARIA_HOME, 'config.json'));
const { ensureGlobalStorage, loadConfig } = await import(`${A}/config/loader.js`);
const { openProject } = await import(`${A}/memory/project.js`);
const { Session } = await import(`${A}/memory/sessions.js`);
const { createDefaultRegistry } = await import(`${A}/tools/index.js`);
const { PermissionManager } = await import(`${A}/permissions/manager.js`);
const { Agent } = await import(`${A}/agent/loop.js`);
ensureGlobalStorage();
const config = loadConfig();
const project = openProject(dir);
const pm = new PermissionManager(config); pm.mode = 'auto';
const agent = new Agent(Session.create(project.dir, project.path), config, createDefaultRegistry(), pm, project.path, project.dir);
let last = ''; const tools = []; let failed = 0, denied = 0, compactions = 0;
const events = {
  onReasoning: () => {}, onContent: () => {}, onToolStart: () => {},
  onAssistantMessage: (c) => { if (c) last = c; },
  onToolEnd: (call, s, r) => { tools.push(call.function.name === 'bash' ? `bash: ${JSON.parse(call.function.arguments || '{}').command?.slice(0, 80)}` : s.slice(0, 90)); if (!r.ok) failed++; },
  onInfo: (m) => { if (/compact/i.test(m)) compactions++; },
  askPermission: async () => { denied++; return 'no'; },
};
const t = Date.now();
let outcome;
try { outcome = await agent.run(prompt, events, new AbortController().signal); } catch (e) { outcome = 'error: ' + e.message; }
console.log(JSON.stringify({ secs: Math.round((Date.now() - t) / 1000), outcome, toolCount: tools.length, failed, denied, compactions, tools, final: last.slice(0, 1200) }));
process.exit(0);
