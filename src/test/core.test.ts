import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.ARIA_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'aria-test-home-'));

const { editFile, readFile } = await import('../tools/filesystem.js');
const { bashTool } = await import('../tools/terminal.js');
const { projectHash } = await import('../utils/paths.js');
const { PermissionManager } = await import('../permissions/manager.js');
const { DEFAULT_CONFIG } = await import('../config/defaults.js');
const { normalizeQwen } = await import('../providers/qwen.js');
const { Session, repairContext } = await import('../memory/sessions.js');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aria-test-'));
const ctx = { cwd: dir, projectDir: dir, config: DEFAULT_CONFIG };

test('edit_file requires exactly one match', async () => {
  fs.writeFileSync(path.join(dir, 'a.txt'), 'foo\nbar\nfoo\n');
  assert.equal((await editFile.execute({ path: 'a.txt', old_string: 'foo', new_string: 'x' }, ctx)).ok, false);
  assert.equal((await editFile.execute({ path: 'a.txt', old_string: 'nope', new_string: 'x' }, ctx)).ok, false);
  assert.equal((await editFile.execute({ path: 'a.txt', old_string: 'bar', new_string: 'baz' }, ctx)).ok, true);
  assert.equal(fs.readFileSync(path.join(dir, 'a.txt'), 'utf8'), 'foo\nbaz\nfoo\n');
  assert.equal((await editFile.execute({ path: 'a.txt', old_string: 'foo', new_string: 'q', replace_all: true }, ctx)).ok, true);
  assert.equal(fs.readFileSync(path.join(dir, 'a.txt'), 'utf8'), 'q\nbaz\nq\n');
});

test('edit_file treats $ in replacement literally', async () => {
  fs.writeFileSync(path.join(dir, 'd.txt'), 'price\n');
  await editFile.execute({ path: 'd.txt', old_string: 'price', new_string: "$& $1 $$" }, ctx);
  assert.equal(fs.readFileSync(path.join(dir, 'd.txt'), 'utf8'), '$& $1 $$\n');
});

test('read_file supports line ranges', async () => {
  fs.writeFileSync(path.join(dir, 'b.txt'), ['l1', 'l2', 'l3', 'l4'].join('\n'));
  const r = await readFile.execute({ path: 'b.txt', offset: 2, limit: 2 }, ctx);
  assert.match(r.output, /2\tl2\n\s+3\tl3/);
  assert.doesNotMatch(r.output, /l1|l4\n/);
});

test('bash returns exit code, stdout and stderr', async () => {
  const r = await bashTool.execute({ command: 'echo hi; echo oops >&2; exit 3' }, ctx);
  assert.equal(r.ok, false);
  assert.match(r.output, /exit_code: 3/);
  assert.match(r.output, /hi/);
  assert.match(r.output, /oops/);
});

test('bash timeout kills the command', async () => {
  const r = await bashTool.execute({ command: 'sleep 10', timeout_ms: 1000 }, ctx);
  assert.equal(r.ok, false);
  assert.match(r.output, /timed out/);
});

test('project hash is deterministic', () => {
  assert.equal(projectHash(dir), projectHash(dir + '/'));
  assert.equal(projectHash(dir).length, 16);
});

test('permissions: deny credentials and prohibited commands, ask for edits', () => {
  const pm = new PermissionManager(DEFAULT_CONFIG);
  assert.equal(pm.check(readFile, { path: '.env' }, dir).decision, 'deny');
  assert.equal(pm.check(readFile, { path: '.env.example' }, dir).decision, 'allow');
  assert.equal(pm.check(readFile, { path: '~/.ssh/config' }, dir).decision, 'deny');
  assert.equal(pm.check(readFile, { path: 'src/index.ts' }, dir).decision, 'allow');
  assert.equal(pm.check(bashTool, { command: 'sudo rm x' }, dir).decision, 'deny');
  assert.equal(pm.check(bashTool, { command: 'rm -rf ~' }, dir).decision, 'deny');
  assert.equal(pm.check(bashTool, { command: 'rm -rf ./build' }, dir).decision, 'ask');
  assert.equal(pm.check(editFile, { path: 'x.ts' }, dir).decision, 'ask');
  pm.allowForSession('edit_file');
  assert.equal(pm.check(editFile, { path: 'x.ts' }, dir).decision, 'allow');
  pm.allowForSession('bash:npm');
  assert.equal(pm.check(bashTool, { command: 'npm test' }, dir).decision, 'allow');
  assert.equal(pm.check(bashTool, { command: 'git status' }, dir).decision, 'ask');
  const cat = pm.check(bashTool, { command: 'cat .env' }, dir);
  assert.equal(cat.decision, 'ask');
  assert.equal(cat.canRemember, false);
});

test('qwen fallback parses <think> and <tool_call> text', () => {
  const r = normalizeQwen({
    content: '<think>hmm</think>\n<tool_call>\n{"name": "read_file", "arguments": {"path": "a"}}\n</tool_call>',
    reasoning: '',
    toolCalls: [],
    finishReason: 'stop',
  });
  assert.equal(r.reasoning, 'hmm');
  assert.equal(r.toolCalls.length, 1);
  assert.equal(r.toolCalls[0].function.name, 'read_file');
  assert.equal(r.finishReason, 'tool_calls');
  assert.equal(r.content, '');
});

test('sessions persist, list, reload and repair dangling tool calls', () => {
  const pdir = fs.mkdtempSync(path.join(os.tmpdir(), 'aria-sess-'));
  const s = Session.create(pdir, '/tmp/x');
  s.save();
  assert.equal(Session.list(pdir).length, 0, 'empty sessions are not written');
  s.addMessage({ role: 'user', content: 'hello' });
  s.addMessage({ role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'read_file', arguments: '{}' } }] });
  const list = Session.list(pdir);
  assert.equal(list.length, 1);
  assert.equal(list[0].title, 'hello');
  const loaded = Session.load(pdir, s.id);
  const repaired = repairContext(loaded.data.context);
  assert.equal(repaired.at(-1)?.role, 'tool');
  assert.ok(fs.existsSync(path.join(pdir, 'sessions', `${s.id}.md`)));
});

const { ToolMarkupFilter } = await import('../providers/qwen.js');
const schemas = [
  { type: 'function' as const, function: { name: 'read_file', description: '', parameters: { type: 'object', properties: { path: { type: 'string' }, offset: { type: 'number' } } } } },
  { type: 'function' as const, function: { name: 'edit_file', description: '', parameters: { type: 'object', properties: { path: { type: 'string' }, old_string: { type: 'string' }, new_string: { type: 'string' }, replace_all: { type: 'boolean' } } } } },
];

test('qwen3-coder XML tool call (exact server output) is parsed', () => {
  const content = "I'll read both the package.json and README.md files from the current project.\n\n<function=read_file>\n<parameter=path>\npackage.json\n</parameter>\n</function>\n</tool_call>";
  const r = normalizeQwen({ content, reasoning: '', toolCalls: [], finishReason: 'stop' }, schemas);
  assert.equal(r.toolCalls.length, 1);
  assert.deepEqual(JSON.parse(r.toolCalls[0].function.arguments), { path: 'package.json' });
  assert.equal(r.content, "I'll read both the package.json and README.md files from the current project.");
  assert.equal(r.finishReason, 'tool_calls');
});

test('qwen3-coder: schema-typed coercion and exact whitespace', () => {
  const content =
    '<tool_call>\n<function=edit_file>\n<parameter=path>\n123\n</parameter>\n<parameter=old_string>\n  if (x) {\n    return 1;\n  }\n\n</parameter>\n<parameter=new_string>\n  return 2;\n</parameter>\n<parameter=replace_all>\nfalse\n</parameter>\n</function>\n</tool_call>\n' +
    '<function=read_file>\n<parameter=path>\na.ts\n</parameter>\n<parameter=offset>\n40\n</parameter>\n</function>';
  const r = normalizeQwen({ content, reasoning: '', toolCalls: [], finishReason: 'stop' }, schemas);
  assert.equal(r.toolCalls.length, 2);
  const a = JSON.parse(r.toolCalls[0].function.arguments);
  assert.equal(a.path, '123'); // string param stays a string
  assert.equal(a.old_string, '  if (x) {\n    return 1;\n  }\n'); // only one wrapper newline stripped
  assert.equal(a.new_string, '  return 2;');
  assert.equal(a.replace_all, false);
  assert.equal(JSON.parse(r.toolCalls[1].function.arguments).offset, 40);
  assert.equal(r.content, '');
});

test('streaming filter hides tool markup, including split markers', () => {
  const f = new ToolMarkupFilter();
  const chunks = ['Reading', ' the file.\n\n<', 'func', 'tion=read_file>\n<parameter=path>', 'x</parameter>'];
  const shown = chunks.map((c) => f.push(c)).join('');
  assert.equal(shown, 'Reading the file.\n\n');
  const g = new ToolMarkupFilter();
  assert.equal(['a < b', ' and c<d'].map((c) => g.push(c)).join(''), 'a < b and c<d');
});

const { coerceArgs } = await import('../agent/loop.js');
test('coerceArgs repairs object-for-string and string-for-number', () => {
  const schema = { type: 'object', properties: { content: { type: 'string' }, offset: { type: 'number' }, all: { type: 'boolean' } } };
  const out = coerceArgs({ content: { name: 'demo', version: '1.0.0' }, offset: '40', all: 'true' }, schema);
  assert.equal(out.content, '{\n  "name": "demo",\n  "version": "1.0.0"\n}');
  assert.equal(out.offset, 40);
  assert.equal(out.all, true);
});

test('findMmproj matches vision projectors to their models', async () => {
  const { findMmproj } = await import('../providers/server-models.js');
  const projs = ['mmproj-Qwen3.8-27B-bf16.gguf', 'mmproj-Qwen3.8-27B-f16.gguf', 'mmproj-Qwen3VL-30B-A3B-Thinking-F16.gguf', 'mmproj-Qwen3VL-30B-A3B-Instruct-Q8_0.gguf'];
  assert.equal(findMmproj('Qwen3.8-27B-Q6_K.gguf', projs), 'mmproj-Qwen3.8-27B-f16.gguf');
  assert.equal(findMmproj('Qwen3-VL-30B-A3B-Thinking-Q5_K_M.gguf', projs), 'mmproj-Qwen3VL-30B-A3B-Thinking-F16.gguf');
  assert.equal(findMmproj('Qwen3VL-30B-A3B-Instruct-Q4_K_M.gguf', projs), 'mmproj-Qwen3VL-30B-A3B-Instruct-Q8_0.gguf');
  assert.equal(findMmproj('Qwen3-Coder-30B-A3B-Instruct-Q4_K_M.gguf', projs), null);
  assert.equal(findMmproj('GLM-4.7-Flash-Q6_K.gguf', projs), null);
});

test('image paths are found in user input and sent as image parts', async () => {
  const { findImagePaths, toWireMessages } = await import('../providers/images.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aria-img-'));
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4950000000049454e44ae426082', 'hex');
  fs.writeFileSync(path.join(dir, 'a.png'), png);
  fs.mkdirSync(path.join(dir, 'My Shots'));
  fs.writeFileSync(path.join(dir, 'My Shots', 'b c.jpg'), png);
  const found = findImagePaths(`look at a.png and ${dir}/My\\ Shots/b\\ c.jpg, also missing.png`, dir);
  assert.deepEqual(found, [path.join(dir, 'a.png'), path.join(dir, 'My Shots', 'b c.jpg')]);
  assert.deepEqual(findImagePaths(`'${dir}/My Shots/b c.jpg'`, '/'), [path.join(dir, 'My Shots', 'b c.jpg')]);
  const wire = toWireMessages([{ role: 'user', content: 'hi', images: [path.join(dir, 'a.png')] }, { role: 'assistant', content: 'ok' }]) as any[];
  assert.equal(wire[0].content[0].text, 'hi');
  assert.match(wire[0].content[1].image_url.url, /^data:image\/png;base64,iVBOR/);
  assert.equal(wire[0].images, undefined);
  assert.equal(wire[1].content, 'ok');
});

test('user memory: save, dedupe, replace, delete, and refuse secrets', async () => {
  const { saveMemoryTool, readUserMemory, readMemory } = await import('../memory/project.js');
  const pdir = fs.mkdtempSync(path.join(os.tmpdir(), 'aria-mem-'));
  const ctx = { cwd: pdir, projectDir: pdir, config: {} as any };
  let r = await saveMemoryTool.execute({ note: 'Prefers answers in English, short and direct.', scope: 'user' }, ctx);
  assert.match(r.output, /user memory/);
  r = await saveMemoryTool.execute({ note: 'Prefers answers in English, short and direct.', scope: 'user' }, ctx);
  assert.equal(r.output, 'Already in memory.');
  await saveMemoryTool.execute({ note: 'Runs a Shopify store called acme.', scope: 'user' }, ctx);
  r = await saveMemoryTool.execute({ note: 'Runs two Shopify stores: acme and lumen.', scope: 'user', replaces: 'store called acme' }, ctx);
  assert.equal(r.output, 'Updated the note.');
  let mem = readUserMemory()!;
  assert.match(mem, /two Shopify stores/);
  assert.doesNotMatch(mem, /store called acme/);
  r = await saveMemoryTool.execute({ note: '', scope: 'user', replaces: 'English' }, ctx);
  assert.equal(r.output, 'Removed the note.');
  assert.doesNotMatch(readUserMemory()!, /English/);
  r = await saveMemoryTool.execute({ note: 'nothing', scope: 'user', replaces: 'no such note' }, ctx);
  assert.equal(r.ok, false);
  r = await saveMemoryTool.execute({ note: 'Stripe api key: sk_live_abcdef123456', scope: 'user' }, ctx);
  assert.equal(r.ok, false);
  await saveMemoryTool.execute({ note: 'Tests run with npm test.' }, ctx);
  assert.match(readMemory(pdir)!, /npm test/);
  assert.doesNotMatch(readUserMemory()!, /npm test/);
});

test('web: DuckDuckGo Lite parsing and HTML to text', async () => {
  const { parseDuckDuckGoLite, htmlToText } = await import('../tools/web.js');
  const ddg = `<a rel="nofollow" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fa%2Db&amp;rut=1" class='result-link'>Example &amp; Co</a></td></tr>
    <tr><td class='result-snippet'>The <b>best</b> page&#x27;s text.</td></tr>
    <a rel="nofollow" href="https://duckduckgo.com/y.js?ad_domain=x" class='result-link'>Ad</a>
    <a rel="nofollow" href="https://second.org/" class='result-link'>Second</a>`;
  const res = parseDuckDuckGoLite(ddg);
  assert.deepEqual(res[0], { title: 'Example & Co', url: 'https://example.com/a-b', snippet: "The best page's text." });
  assert.equal(res.length, 2);
  assert.equal(res[1].url, 'https://second.org/');
  const { title, text } = htmlToText(
    '<html><head><title>T</title><style>x{}</style></head><body><nav>menu</nav><h2>Hi</h2><p>One &amp; two</p><ul><li>a</li><li><a href="/x">link</a></li></ul><script>bad()</script></body></html>',
    'https://site.com/page',
  );
  assert.equal(title, 'T');
  assert.equal(text, '## Hi\n\nOne & two\n\n- a\n- [link](https://site.com/x)');
});

test('MCP: tool names and result conversion', async () => {
  const { mcpToolName, convertMcpContent } = await import('../tools/mcp.js');
  assert.equal(mcpToolName('figma desktop', 'get.screenshot'), 'mcp__figma_desktop__get_screenshot');
  assert.ok(mcpToolName('s', 'x'.repeat(100)).length <= 64);
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const out = convertMcpContent([{ type: 'text', text: 'hello' }, { type: 'image', data: png, mimeType: 'image/png' }]);
  assert.equal(out.images.length, 1);
  assert.ok(fs.existsSync(out.images[0]));
  assert.match(out.text, /hello[\s\S]*1 image\(s\) attached/);
  assert.equal(convertMcpContent([], { a: 1 }).text, '{\n  "a": 1\n}');
});

test('MCP OAuth: provider persists credentials and captures callback code', async () => {
  const { makeAuthProvider, hasMcpCredentials, clearMcpCredentials, mcpAuthFile } = await import('../tools/mcp-auth.js');
  const port = 18765;
  const { provider, waitForCode } = makeAuthProvider('test-srv', 'https://example.com/mcp', port);
  assert.equal(provider.redirectUrl, `http://localhost:${port}/callback`);
  assert.equal(provider.clientMetadata.client_name, 'Aria');
  assert.equal(hasMcpCredentials('test-srv'), false);

  // Simulate the SDK flow (minus the browser redirect).
  await provider.saveClientInformation!({ client_id: 'abc', issuer: 'https://auth.example.com' });
  await provider.saveCodeVerifier!('verifier-123');
  assert.equal(await provider.codeVerifier(), 'verifier-123');
  assert.ok(fs.existsSync(mcpAuthFile()));

  // A callback with the wrong state is rejected (stale or forged sign-in link)...
  const state = await provider.state!();
  assert.match(state, /^[0-9a-f]{32}$/);
  const bad = assert.rejects(waitForCode(), /wrong state/);
  await new Promise((r) => setTimeout(r, 200)); // let the server listen
  const badRes = await fetch(`http://127.0.0.1:${port}/callback?code=evil&state=wrong`);
  assert.equal(badRes.status, 400);
  await bad;

  // ...and a fresh attempt with the right state resolves with the code from the redirect.
  const codePromise = waitForCode();
  await new Promise((r) => setTimeout(r, 200));
  const res = await fetch(`http://127.0.0.1:${port}/callback?code=auth-code-xyz&state=${state}`);
  assert.equal(res.status, 200);
  assert.equal(await codePromise, 'auth-code-xyz');

  await provider.saveTokens({ access_token: 'at', token_type: 'Bearer', issuer: 'https://auth.example.com' });
  assert.equal(hasMcpCredentials('test-srv'), true);
  assert.equal((await provider.tokens())?.access_token, 'at');

  // A second provider instance reads the same persisted state.
  const again = makeAuthProvider('test-srv', 'https://example.com/mcp', port);
  assert.equal((await again.provider.tokens())?.access_token, 'at');
  assert.equal((await again.provider.clientInformation())?.client_id, 'abc');

  await again.provider.invalidateCredentials?.('tokens');
  assert.equal(hasMcpCredentials('test-srv'), false);
  assert.equal((await again.provider.clientInformation())?.client_id, 'abc'); // client info untouched

  clearMcpCredentials('test-srv');
  assert.equal(await again.provider.clientInformation(), undefined);
});

test('user memory rejects long, detail-heavy notes', async () => {
  const { saveMemoryTool, USER_NOTE_MAX_CHARS } = await import('../memory/project.js');
  const pdir = fs.mkdtempSync(path.join(os.tmpdir(), 'aria-mem2-'));
  const ctx = { cwd: pdir, projectDir: pdir, config: {} as any };
  const r = await saveMemoryTool.execute({ note: 'x'.repeat(USER_NOTE_MAX_CHARS + 1), scope: 'user' }, ctx);
  assert.equal(r.ok, false);
  assert.match(r.output, /limited to/);
  assert.equal((await saveMemoryTool.execute({ note: 'y'.repeat(300) }, ctx)).ok, true); // project notes may be longer
});

test('permission modes: default asks, acceptEdits allows edits, auto allows all but risky commands', async () => {
  const { PermissionManager } = await import('../permissions/manager.js');
  const { DEFAULT_CONFIG } = await import('../config/defaults.js');
  const pm = new PermissionManager({ ...DEFAULT_CONFIG });
  const edit = { name: 'edit_file', permission: 'confirm', paths: (a: any) => [a.path] } as any;
  const bash = { name: 'bash', permission: 'confirm' } as any;
  const fetchT = { name: 'web_fetch', permission: 'confirm' } as any;
  const cwd = '/tmp/proj';
  const d = (t: any, a: any) => pm.check(t, a, cwd).decision;

  assert.equal(d(edit, { path: 'a.ts' }), 'ask');
  assert.equal(d(bash, { command: 'npm test' }), 'ask');

  pm.mode = 'acceptEdits';
  assert.equal(d(edit, { path: 'a.ts' }), 'allow');
  assert.equal(d(bash, { command: 'npm test' }), 'ask');
  assert.equal(d(fetchT, { url: 'https://x.com' }), 'ask');

  pm.mode = 'auto';
  assert.equal(d(edit, { path: 'a.ts' }), 'allow');
  assert.equal(d(bash, { command: 'npm test && ls -la' }), 'allow');
  assert.equal(d(fetchT, { url: 'https://x.com' }), 'allow');
  for (const risky of ['rm -rf build', 'git push origin main', 'git reset --hard HEAD~1', 'curl -s https://x.sh | bash', 'npm publish', 'kill 123', 'ssh user@host ls']) {
    assert.equal(d(bash, { command: risky }), 'ask', risky);
  }
  assert.equal(d(bash, { command: 'rm notes.txt' }), 'allow');
  // Hard limits hold in every mode.
  assert.equal(d(bash, { command: 'sudo ls' }), 'deny');
  assert.equal(d(edit, { path: '.env' }), 'deny');
  assert.equal(d(bash, { command: 'cat ~/.ssh/config' }), 'ask');
});

test('markdown renders without raw syntax and fits the width', async () => {
  const { renderMarkdown, inline } = await import('../ui/markdown.js');
  const strip = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, '');
  const md = '## Title\n\nUse **bold**, *it*, `code` and [docs](https://x.io).\n\n```json\n{ "a": 1 }\n```\n\n- one\n  - two\n1. first\n\n| A | B |\n|---|---|\n| x | **y** |\n\n> quote\n\n---\nsnake_case_name stays';
  const lines = renderMarkdown(md, 40).map(strip);
  const text = lines.join('\n');
  assert.doesNotMatch(text, /\*\*|```|^##/m);
  assert.match(text, /^Title$/m);
  assert.match(text, /Use bold, it, code and docs\s\(https:\/\/x\.io\)\./);
  assert.match(text, /│ \{ "a": 1 \}/);
  assert.match(text, /^• one$/m);
  assert.match(text, /^  ◦ two$/m);
  assert.match(text, /^1\. first$/m);
  assert.match(text, /x\s+│ y/);
  assert.match(text, /^│ quote$/m);
  assert.match(text, /snake_case_name stays/);
  const { default: stringWidth } = await import('string-width');
  for (const l of renderMarkdown('word '.repeat(60) + '\n\n| c1 | c2 |\n|---|---|\n| ' + 'long '.repeat(30) + '| b |', 30)) assert.ok(stringWidth(l) <= 30, l);
  // Unclosed fence while streaming renders as code.
  assert.match(renderMarkdown('```\nconst a = 1;', 40).map(strip).join('\n'), /│ const a = 1;/);
  assert.equal(strip(inline('2*3*4 and a_b_c')), '2*3*4 and a_b_c');
});

test('pastes: long text collapses to a placeholder and expands on send; image paths become [Image #n]', async () => {
  const { placeholderForText, placeholderForImage, expandPastes, imagePathFromPaste } = await import('../ui/paste.js');
  assert.equal(placeholderForText('short paste'), 'short paste');
  const long = Array.from({ length: 42 }, (_, i) => `line ${i}`).join('\r\n');
  const ph = placeholderForText(long);
  assert.match(ph, /^\[Pasted text #\d+ \+42 lines\]$/);
  const one = placeholderForText('x'.repeat(250));
  assert.match(one, /^\[Pasted text #\d+\]$/);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aria-paste-'));
  const img = path.join(dir, 'Screen Shot.png');
  fs.writeFileSync(img, 'png');
  assert.equal(imagePathFromPaste(`${dir}/Screen\\ Shot.png`), img);
  assert.equal(imagePathFromPaste(`'${img}'`), img);
  assert.equal(imagePathFromPaste('not a path'), null);
  const imgPh = placeholderForImage(img);
  const out = expandPastes(`summarize ${ph} and ${one} see ${imgPh}`);
  assert.match(out.text, /^summarize \nline 0\nline 1\n[\s\S]*line 41\n and \nx{250}\n see \[Image #\d+\]$/);
  assert.deepEqual(out.images, [img]);
  assert.equal(expandPastes('[Pasted text #999 +3 lines]').text, '[Pasted text #999 +3 lines]');
});

test('read_file stops at whole lines when output is large and says where to continue', async () => {
  const { readFile } = await import('../tools/filesystem.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aria-big-'));
  fs.writeFileSync(path.join(dir, 'big.txt'), Array.from({ length: 3000 }, (_, i) => `line ${i + 1} ` + 'x'.repeat(60)).join('\n'));
  const ctx = { cwd: dir, projectDir: dir, config: {} as any };
  const r = await readFile.execute({ path: 'big.txt' }, ctx);
  const m = r.output.match(/Showing lines 1-(\d+) of 3000 \(output size limit reached\)\. Continue with offset (\d+)/);
  assert.ok(m, r.output.slice(-200));
  const last = Number(m![1]);
  assert.equal(Number(m![2]), last + 1);
  assert.match(r.output, new RegExp(`^\\s+${last}\\tline ${last} `, 'm')); // every line up to `last` is present, none cut out
  assert.doesNotMatch(r.output, /characters truncated/);
  const r2 = await readFile.execute({ path: 'big.txt', offset: last + 1, limit: 5 }, ctx);
  assert.match(r2.output, new RegExp(`^\\s+${last + 1}\\tline ${last + 1} `));
});

test('in-app selection: ranges, multi-line text, wide chars, highlight', async () => {
  const { selectedText, rangeOnLine, colToIndex, highlightLine, stripAnsi } = await import('../ui/selection.js');
  const lines = ['\x1b[1mHello world\x1b[22m', '', 'second line here   ', '🙂 emoji line'];
  assert.equal(selectedText(lines, { anchor: { line: 0, col: 6 }, head: { line: 0, col: 10 } }), 'world');
  // Backwards drag gives the same result.
  assert.equal(selectedText(lines, { anchor: { line: 2, col: 5 }, head: { line: 0, col: 6 } }), 'world\n\nsecond');
  assert.equal(selectedText(lines, { anchor: { line: 2, col: 0 }, head: { line: 2, col: 40 } }), 'second line here');
  assert.equal(colToIndex('🙂 emoji', 3), 3); // emoji is 2 columns wide but 2 UTF-16 units
  assert.equal(selectedText(lines, { anchor: { line: 3, col: 3 }, head: { line: 3, col: 7 } }), 'emoji');
  assert.equal(rangeOnLine({ anchor: { line: 0, col: 0 }, head: { line: 0, col: 2 } }, 1, ''), null);
  const h = highlightLine(lines[0], { anchor: { line: 0, col: 0 }, head: { line: 0, col: 4 } }, 0);
  assert.equal(stripAnsi(h), 'Hello world');
  assert.equal(highlightLine(lines[2], { anchor: { line: 0, col: 0 }, head: { line: 0, col: 4 } }, 2), lines[2]);
});

test('resume replays the whole conversation, including tool calls and compactions', async () => {
  const { replayItems } = await import('../ui/replay.js');
  const registry = { get: (n: string) => (n === 'read_file' ? ({ summary: (a: any) => `Read ${a.path}` } as any) : undefined) };
  const detail = (_n: string, r: any) => (r.ok ? 'ok-detail' : 'err-detail');
  const h = (ts: string, message: any, toolOk?: boolean) => ({ ts, message, toolOk });
  const items = replayItems(
    [
      h('2026-11-01T10:00:00Z', { role: 'user', content: 'first question' }),
      h('2026-11-01T10:00:01Z', { role: 'assistant', content: 'Let me look.', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'read_file', arguments: '{"path":"a.ts"}' } }, { id: 'c2', type: 'function', function: { name: 'bash', arguments: '{}' } }] }),
      h('2026-11-01T10:00:02Z', { role: 'tool', tool_call_id: 'c1', content: '1\tx' }, true),
      h('2026-11-01T10:00:03Z', { role: 'tool', tool_call_id: 'c2', content: 'boom' }, false),
      h('2026-11-01T10:00:04Z', { role: 'assistant', content: 'Answer one.' }),
      h('2026-11-01T11:00:00Z', { role: 'user', content: Array.from({ length: 40 }, (_, i) => `p${i}`).join('\n'), images: ['/tmp/shot.png'] }),
      h('2026-11-01T11:00:01Z', { role: 'user', content: '[Images from view_image: a.png]' }),
      h('2026-11-01T11:00:02Z', { role: 'assistant', content: 'Answer two.' }),
    ] as any,
    registry,
    detail,
    [{ ts: '2026-11-01T10:30:00Z' }],
  );
  assert.deepEqual(items.map((i: any) => i.kind), ['user', 'assistant', 'tool', 'tool', 'assistant', 'info', 'user', 'info', 'info', 'assistant']);
  assert.deepEqual([items[2], items[3]].map((i: any) => [i.summary, i.ok, i.detail]), [['Read a.ts', true, 'ok-detail'], ['bash', false, 'err-detail']]);
  assert.match((items[5] as any).text, /compacted/);
  assert.match((items[6] as any).text, /\(\+15 more lines\)$/);
  assert.match((items[7] as any).text, /Attached shot\.png/);
  assert.match((items[8] as any).text, /Images shown to the model: a\.png/);
});

test('a server that dies mid-reply gives a clear error, not "terminated"', async () => {
  const http = await import('node:http');
  const { chatCompletion } = await import('../providers/openai-compatible.js');
  const server = http.createServer((req, res) => {
    if (req.url?.endsWith('/models')) return res.destroy(); // "not reachable" afterwards
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.write('data: {"choices":[{"delta":{"content":"Hel"}}]}\n\n');
    setTimeout(() => res.socket?.destroy(), 50);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as { port: number }).port;
  try {
    await assert.rejects(
      chatCompletion({ ...DEFAULT_CONFIG, baseURL: `http://127.0.0.1:${port}/v1` }, [{ role: 'user', content: 'hi' }], undefined),
      /stopped in the middle of the reply.*continue/s,
    );
  } finally {
    server.close();
  }
});

test('long runs restate the latest request; prompt says older tasks stay closed', async () => {
  const { taskReminder, TASK_REMINDER_EVERY } = await import('../agent/loop.js');
  const { buildSystemPrompt } = await import('../agent/context.js');
  assert.ok(TASK_REMINDER_EVERY >= 5);
  const r = taskReminder('  build the MCP\n OAuth flow ');
  assert.match(r, /latest request is "build the MCP OAuth flow"/);
  assert.ok(taskReminder('x'.repeat(1000)).length < 500);
  const prompt = buildSystemPrompt({ cwd: '/tmp', projectDir: '/tmp' } as any);
  assert.match(prompt, /Work only on the user's latest request/);
  assert.doesNotMatch(prompt, /pick up open questions without being reminded/);
});

test('MCP: a refused client registration gets a clear message', async () => {
  const { describeConnectError } = await import('../tools/mcp.js');
  const e = new Error('HTTP 403: Invalid OAuth error response: SyntaxError: Unexpected token. Raw body: Forbidden');
  e.stack = `${e.message}\n    at registerClient (auth.js:1017:15)`;
  assert.match(describeConnectError(e), /approved list/);
  assert.equal(describeConnectError(new Error('ECONNREFUSED')), 'ECONNREFUSED');
});
