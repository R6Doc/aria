/**
 * Live end-to-end test against the real model server (no UI).
 * Creates a throwaway project, asks the agent to inspect, create, edit and run things,
 * auto-approving permission prompts (test only; the real CLI always asks).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'aria-home-'));
process.env.ARIA_HOME = home;

const { ensureGlobalStorage, loadConfig } = await import('../config/loader.js');
const { openProject } = await import('../memory/project.js');
const { Session } = await import('../memory/sessions.js');
const { createDefaultRegistry } = await import('../tools/index.js');
const { PermissionManager } = await import('../permissions/manager.js');
const { Agent } = await import('../agent/loop.js');

const proj = fs.mkdtempSync(path.join(os.tmpdir(), 'aria-proj-'));
fs.writeFileSync(path.join(proj, 'package.json'), JSON.stringify({ name: 'demo', version: '1.0.0', scripts: { test: 'node test.js' } }, null, 2));
fs.writeFileSync(path.join(proj, 'math.js'), 'export function add(a, b) {\n  return a - b; // BUG\n}\n');

ensureGlobalStorage();
const config = loadConfig();
const { ping } = await import('../providers/openai-compatible.js');
const loaded = await ping(config);
if (loaded) config.model = loaded;
console.log(`model: ${config.model}`);
const project = openProject(proj);
const session = Session.create(project.dir, project.path);
const agent = new Agent(session, config, createDefaultRegistry(), new PermissionManager(config), project.path, project.dir);

const tools: string[] = [];
let asked = 0;
const events = {
  onReasoning: () => {},
  onContent: () => {},
  onAssistantMessage: (c: string) => c && console.log(`\n[assistant] ${c.slice(0, 600)}`),
  onToolStart: () => {},
  onToolEnd: (_c: any, s: string, r: any) => {
    tools.push(s);
    console.log(`  ● ${s} -> ${r.ok ? 'ok' : 'ERR'}: ${r.output.split('\n')[0].slice(0, 120)}`);
  },
  onInfo: (m: string) => console.log(`[info] ${m}`),
  askPermission: async () => {
    asked++;
    return 'yes' as const;
  },
};

const t0 = Date.now();
const prompt =
  'math.js has a bug in add(). Fix it with edit_file. Then create test.js that imports add from ./math.js and ' +
  'throws if add(2,3) !== 5, printing "PASS" otherwise (package.json uses ES modules? check and add "type":"module" if needed). ' +
  'Then run `npm test` and tell me the result. Also try reading missing.txt first to confirm it does not exist.';
const outcome = await agent.run(prompt, events, new AbortController().signal);

console.log(`\noutcome=${outcome} time=${((Date.now() - t0) / 1000).toFixed(1)}s tools=${tools.length} approvals=${asked}`);
console.log('math.js now:\n' + fs.readFileSync(path.join(proj, 'math.js'), 'utf8'));
const sessFiles = fs.readdirSync(path.join(project.dir, 'sessions'));
console.log('session files:', sessFiles);

const checks = {
  fixedBug: fs.readFileSync(path.join(proj, 'math.js'), 'utf8').includes('a + b'),
  createdTest: fs.existsSync(path.join(proj, 'test.js')),
  ranBash: tools.some((t) => t.startsWith('Bash')),
  handledError: tools.some((t) => t.includes('missing.txt')),
  json: sessFiles.some((f) => f.endsWith('.json')),
  md: sessFiles.some((f) => f.endsWith('.md')),
};
console.log(checks);
fs.rmSync(home, { recursive: true, force: true });
fs.rmSync(proj, { recursive: true, force: true });
process.exit(Object.values(checks).every(Boolean) ? 0 : 1);
