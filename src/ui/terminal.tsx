import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import fs from 'node:fs';
import os from 'node:os';
import { Box, Text, measureElement, useApp, useInput, useStdout, type DOMElement } from 'ink';
import type { AriaConfig } from '../config/defaults.js';
import { displayModel } from '../config/loader.js';
import type { Agent, AgentEvents, PermissionAnswer, PermissionRequest } from '../agent/loop.js';
import { PERMISSION_MODES, type PermissionMode } from '../permissions/manager.js';
import type { ProjectInfo } from '../memory/project.js';
import { globalInstructionsFile, memoryFile, projectInstructionsFile, readMemory, readUserMemory, userMemoryFile } from '../memory/project.js';
import { Session, repairContext, type SessionMeta } from '../memory/sessions.js';
import type { ToolResult } from '../tools/registry.js';
import { runGit } from '../tools/git.js';
import { HELP_TEXT, INIT_PROMPT, matchCommands } from '../cli/commands.js';
import type { Item, NewItem } from './components/messages.js';
import { itemLines, wrap } from './lines.js';
import { screenEvents, setTitle, repaintBus, setMouseCapture, isMouseCaptured, copyToClipboard } from './screen.js';
import { PermissionPrompt, WorkingIndicator } from './components/tool-status.js';
import { Prompt } from './components/prompt.js';
import { CommandMenu } from './components/command-menu.js';
import { ResumePicker, filterSessions } from './components/resume-picker.js';
import { ModelPicker } from './components/model-picker.js';
import { findMmproj, listServerModels, loadServerModel } from '../providers/server-models.js';
import { findImagePaths } from '../providers/images.js';
import { renderMarkdown } from './markdown.js';
import { replayItems } from './replay.js';
import { highlightLine, isEmpty, selectedText, type Selection } from './selection.js';
import { expandPastes } from './paste.js';
import { mcpConfigFile, mcpStatus } from '../tools/mcp.js';

export interface AppDeps {
  config: AriaConfig;
  project: ProjectInfo;
  agent: Agent;
  serverOk: boolean;
  version: string;
}

type Mode = 'idle' | 'busy' | 'permission' | 'resume' | 'model';

function toolDetail(name: string, r: ToolResult): string {
  const lines = r.output.split('\n');
  if (!r.ok) return lines.slice(0, 4).join('\n').slice(0, 400);
  if (name === 'read_file') return `${lines.filter((l) => /^\s*\d+\t/.test(l)).length} lines`;
  if (name === 'bash') {
    const body = lines.filter((l) => !/^(exit_code:|--- std(out|err) ---)/.test(l));
    const shown = body.slice(0, 4).map((l) => l.slice(0, 160));
    return shown.join('\n') + (body.length > 4 ? `\n… +${body.length - 4} lines` : '');
  }
  if (['glob', 'grep', 'list_directory', 'git_status', 'git_log', 'git_diff'].includes(name)) {
    return lines.length > 1 ? `${lines.length} lines` : lines[0].slice(0, 160);
  }
  return lines[0].slice(0, 160);
}

function serverHost(baseURL: string): string {
  try {
    return new URL(baseURL).host;
  } catch {
    return baseURL;
  }
}

function timeAgo(iso: string): string {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

export function App({ deps, initialPrompt }: { deps: AppDeps; initialPrompt?: string }) {
  const { config, project, agent } = deps;
  const { exit } = useApp();
  const [modelName, setModelName] = useState(config.model);
  const model = displayModel(modelName);
  const [modelList, setModelList] = useState<string[]>([]);
  const [mmprojs, setMmprojs] = useState<string[]>([]);
  // Whether the loaded model was loaded with vision (null = unknown, e.g. started outside Aria).
  const [visionOn, setVisionOn] = useState<boolean | null>(null);
  const [modelSel, setModelSel] = useState(0);

  const nextId = useRef(1);
  const [items, setItems] = useState<Item[]>(() => [
    { id: 0, kind: 'header', model, project: project.name, projectPath: project.path, session: agent.session.id, serverOk: deps.serverOk, version: deps.version, server: serverHost(config.baseURL) },
    ...(project.path === os.homedir()
      ? [{ id: -1, kind: 'info' as const, text: 'General mode (home folder). For work on a specific codebase, run aria from inside that project folder.' }]
      : []),
  ]);
  const push = useCallback((...news: NewItem[]) => {
    setItems((prev) => [...prev, ...news.map((n) => ({ ...n, id: nextId.current++ }) as Item)]);
  }, []);

  const [mode, setModeState] = useState<Mode>('idle');
  const modeRef = useRef<Mode>('idle');
  const setMode = (m: Mode) => {
    modeRef.current = m;
    setModeState(m);
  };

  const [input, setInputState] = useState('');
  const [menuSel, setMenuSel] = useState(0);
  // Bumped when the input is replaced programmatically, so the text field remounts with the cursor at the end.
  const [inputKey, setInputKey] = useState(0);
  const setInput = useCallback((v: string) => {
    setInputState(v);
    setMenuSel(0);
  }, []);
  const replaceInput = useCallback((v: string) => {
    setInput(v);
    setInputKey((k) => k + 1);
  }, [setInput]);
  const [resumeQuery, setResumeQuery] = useState('');
  const [resumeSel, setResumeSel] = useState(0);
  const [exitArmed, setExitArmed] = useState(false);
  // In-app mouse selection (drag to highlight, release to copy).
  const [sel, setSel] = useState<Selection | null>(null);
  const dragging = useRef(false);
  const [notice, setNotice] = useState('');
  const noticeTimer = useRef<NodeJS.Timeout | null>(null);
  const flash = useCallback((text: string) => {
    setNotice(text);
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(''), 2500);
  }, []);
  // Latest layout, for mapping mouse coordinates to transcript lines.
  const layoutRef = useRef({ top: 0, viewHeight: 0, lines: [] as string[] });
  // Select mode: mouse released so the terminal's own text selection works (Ctrl+S toggles).
  const [selectMode, setSelectMode] = useState(() => !isMouseCaptured());
  const [permMode, setPermModeState] = useState<PermissionMode>(() => {
    const start = config.permissionMode;
    if (start && PERMISSION_MODES.includes(start)) agent.permissions.mode = start;
    return agent.permissions.mode;
  });
  const cyclePermMode = () => {
    const next = PERMISSION_MODES[(PERMISSION_MODES.indexOf(agent.permissions.mode) + 1) % PERMISSION_MODES.length];
    agent.permissions.mode = next;
    setPermModeState(next);
  };
  const exitTimer = useRef<NodeJS.Timeout | null>(null);
  const [label, setLabel] = useState('Thinking');
  const [live, setLive] = useState({ content: '', reasoning: '' });
  const bufs = useRef({ content: '', reasoning: '' });
  const abortRef = useRef<AbortController | null>(null);
  const [perm, setPerm] = useState<{ req: PermissionRequest; resolve: (a: PermissionAnswer) => void } | null>(null);
  const permRef = useRef(perm);
  permRef.current = perm;
  const [resumeList, setResumeList] = useState<SessionMeta[]>([]);
  const history = useRef<string[]>([]);
  const histIdx = useRef(-1);
  const [ctxPct, setCtxPct] = useState(() => Math.round(agent.contextUsage().ratio * 100));

  // ── Full-screen layout ────────────────────────────────────────────────
  const { stdout, write: writeStdout } = useStdout();
  const [size, setSize] = useState({ rows: stdout.rows || 30, cols: stdout.columns || 100 });
  useEffect(() => {
    // (Full-screen clear on resize happens in cli/index.ts, which has the Ink instance; it then
    // emits 'repaint' so this component renders a fresh frame.)
    const onResize = () => setSize({ rows: stdout.rows || 30, cols: stdout.columns || 100 });
    // Ink's write() erases its frame, writes our text, then redraws the full frame below it, so
    // clearing the screen this way always ends with a complete, correctly placed frame.
    const onRepaint = () => {
      setSize({ rows: stdout.rows || 30, cols: stdout.columns || 100 });
      writeStdout('\x1b[2J\x1b[3J\x1b[H\x1b[?25l');
    };
    stdout.on('resize', onResize);
    repaintBus.on('repaint', onRepaint);
    return () => {
      stdout.off('resize', onResize);
      repaintBus.off('repaint', onRepaint);
    };
  }, [stdout]);
  const bottomRef = useRef<DOMElement>(null);
  const [bottomH, setBottomH] = useState(5);
  useEffect(() => {
    if (!bottomRef.current) return;
    const h = measureElement(bottomRef.current).height;
    if (h !== bottomH) setBottomH(h);
  });
  // null = follow the latest output; a number = index of the first visible line.
  const [scrollTop, setScrollTop] = useState<number | null>(null);
  const viewRef = useRef({ total: 0, height: 0 });
  const scrollBy = useCallback((delta: number) => {
    setScrollTop((cur) => {
      const { total, height } = viewRef.current;
      const maxTop = Math.max(0, total - height);
      const next = (cur ?? maxTop) + delta;
      if (next >= maxTop) return null;
      return Math.max(0, next);
    });
  }, []);
  useEffect(() => {
    const onWheel = (dir: number) => scrollBy(dir * 3);
    // Ctrl+S toggles select mode: release the mouse to select/copy text, capture it to scroll.
    const onToggleSelect = () => {
      const capture = !isMouseCaptured();
      setMouseCapture(capture);
      setSelectMode(!capture);
    };
    const onNotice = (text: string) => push({ kind: 'info', text });
    // Screen row 1 is the top bar; the transcript starts on row 2 at column 2 (1 column of padding).
    const toPoint = (x: number, y: number) => {
      const { top, viewHeight, lines } = layoutRef.current;
      let row = y - 2;
      if (row < 0) {
        scrollBy(-1);
        row = 0;
      } else if (row >= viewHeight) {
        scrollBy(1);
        row = viewHeight - 1;
      }
      return { line: Math.min(Math.max(0, lines.length - 1), top + row), col: Math.max(0, x - 2) };
    };
    const onMouse = ({ type, x, y }: { type: 'down' | 'drag' | 'up'; x: number; y: number }) => {
      if (type === 'down') {
        const { top, viewHeight, lines } = layoutRef.current;
        const row = y - 2;
        if (row < 0 || row >= viewHeight || top + row >= lines.length) {
          dragging.current = false;
          setSel(null);
          return;
        }
        const p = { line: top + row, col: Math.max(0, x - 2) };
        dragging.current = true;
        setSel({ anchor: p, head: p });
      } else if (type === 'drag' && dragging.current) {
        const p = toPoint(x, y);
        setSel((cur) => (cur ? { anchor: cur.anchor, head: p } : cur));
      } else if (type === 'up' && dragging.current) {
        dragging.current = false;
        setSel((cur) => {
          if (!cur || isEmpty(cur)) return null;
          const text = selectedText(layoutRef.current.lines, cur);
          if (text.trim()) {
            const ok = copyToClipboard(text);
            flash(ok ? `Copied ${text.length} characters · Esc clears the highlight` : 'Could not access the clipboard');
          }
          return cur;
        });
      }
    };
    screenEvents.on('wheel', onWheel);
    screenEvents.on('mouse', onMouse);
    screenEvents.on('toggleSelect', onToggleSelect);
    screenEvents.on('notice', onNotice);
    return () => {
      screenEvents.off('wheel', onWheel);
      screenEvents.off('mouse', onMouse);
      screenEvents.off('toggleSelect', onToggleSelect);
      screenEvents.off('notice', onNotice);
    };
  }, [scrollBy, push, flash]);

  // Tab title: "Λ <session title>" (Λ echoes the Aria logo). While working, a spinner runs in
  // front of it so a background tab shows that Aria is busy.
  const sessionTitle = agent.session.data.title;
  useEffect(() => {
    const base = `Λ ${sessionTitle ? sessionTitle.slice(0, 60) : `Aria · ${project.name}`}`;
    if (mode === 'idle' || mode === 'resume') {
      setTitle(base);
      return;
    }
    if (mode === 'permission') {
      setTitle(`◆ ${base.slice(2)} (needs approval)`);
      return;
    }
    const frames = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
    let i = 0;
    setTitle(`${frames[0]} ${base.slice(2)}`);
    const t = setInterval(() => setTitle(`${frames[++i % frames.length]} ${base.slice(2)}`), 400);
    return () => clearInterval(t);
  }, [mode, sessionTitle, project.name]);

  // Throttle streaming re-renders.
  useEffect(() => {
    if (mode !== 'busy') return;
    const t = setInterval(() => setLive({ ...bufs.current }), 80);
    return () => clearInterval(t);
  }, [mode]);

  const quit = useCallback(() => {
    abortRef.current?.abort();
    agent.session.close();
    exit();
  }, [agent, exit]);

  const resetLive = () => {
    bufs.current = { content: '', reasoning: '' };
    setLive({ content: '', reasoning: '' });
  };

  const runAgent = useCallback(
    async (text: string, images: string[] = []) => {
      const ac = new AbortController();
      abortRef.current = ac;
      resetLive();
      setLabel('Thinking');
      setMode('busy');

      const events: AgentEvents = {
        onReasoning: (d) => {
          bufs.current.reasoning += d;
        },
        onContent: (d) => {
          bufs.current.content += d;
          setLabel('Responding');
        },
        onAssistantMessage: (content, reasoning, hasTools) => {
          const out: NewItem[] = [];
          if (config.showThinking && reasoning.trim()) out.push({ kind: 'thinking', text: reasoning.trim() });
          if (content.trim()) out.push({ kind: 'assistant', text: content.trim() });
          if (out.length) push(...out);
          resetLive();
          setLabel(hasTools ? 'Working' : 'Thinking');
        },
        onToolStart: (_call, summary) => setLabel(summary),
        onToolEnd: (call, summary, result) => {
          push({ kind: 'tool', summary, ok: result.ok, detail: toolDetail(call.function.name, result) });
          setLabel('Thinking');
        },
        onInfo: (message) => push({ kind: 'info', text: message }),
        askPermission: (req) =>
          new Promise<PermissionAnswer>((resolve) => {
            setPerm({
              req,
              resolve: (a) => {
                setPerm(null);
                setMode('busy');
                resolve(a);
              },
            });
            setMode('permission');
          }),
      };

      try {
        const outcome = await agent.run(text, events, ac.signal, images);
        if (outcome === 'interrupted') {
          if (bufs.current.content.trim()) push({ kind: 'assistant', text: bufs.current.content.trim() });
          push({ kind: 'info', text: 'Interrupted. What should Aria do instead?' });
        }
      } catch (e) {
        push({ kind: 'error', text: (e as Error).message });
      } finally {
        abortRef.current = null;
        resetLive();
        setPerm(null);
        setMode('idle');
        setCtxPct(Math.round(agent.contextUsage().ratio * 100));
      }
    },
    [agent, config.showThinking, push],
  );

  const switchSession = useCallback(
    (s: Session) => {
      if (agent.session !== s) agent.session.close();
      s.data.context = repairContext(s.data.context);
      agent.session = s;
      agent.permissions.reset();
      setCtxPct(Math.round(agent.contextUsage().ratio * 100));
    },
    [agent],
  );

  const resumeSession = useCallback(
    (id: string) => {
      try {
        const s = Session.load(project.dir, id);
        const wasInterrupted = s.data.status === 'active' || s.data.status === 'interrupted';
        switchSession(s);
        // Show the whole conversation, like it looked live (the header stays; the previous session's messages go).
        const out: NewItem[] = [
          { kind: 'info', text: `── Resumed session ${s.id}: ${s.data.title} (${s.data.history.length} messages, last active ${timeAgo(s.data.updatedAt)}) ──` },
          ...replayItems(s.data.history, agent.registry, toolDetail, s.data.compactions),
        ];
        setItems((prev) => prev.filter((it) => it.kind === 'header' || it.id < 0));
        setScrollTop(null);
        if (wasInterrupted && s.data.currentTask) {
          out.push({ kind: 'info', text: `This session was interrupted while working on: "${s.data.currentTask.slice(0, 200)}". Say "continue" to pick it up.` });
        }
        s.setStatus('idle');
        push(...out);
      } catch (e) {
        push({ kind: 'error', text: `Could not load session ${id}: ${(e as Error).message}` });
      }
    },
    [agent, project.dir, push, switchSession],
  );

  const loadModel = useCallback(
    async (name: string, projectors: string[]) => {
      const mmproj = config.vision === false ? null : findMmproj(name, projectors);
      if (name === config.model && (visionOn !== false || !mmproj)) {
        push({ kind: 'info', text: `${displayModel(name)} is already loaded.` });
        return;
      }
      const ac = new AbortController();
      abortRef.current = ac;
      resetLive();
      setLabel(`Loading ${displayModel(name)}${mmproj ? ' with vision' : ''} on the server (this can take a minute)`);
      setMode('busy');
      const t0 = Date.now();
      try {
        let vision = Boolean(mmproj);
        try {
          await loadServerModel(config, name, ac.signal, mmproj);
        } catch (e) {
          if (!mmproj || ac.signal.aborted) throw e;
          // Vision needs extra GPU memory; fall back to text-only rather than failing.
          push({ kind: 'info', text: `Loading with vision failed (${(e as Error).message.split('.')[0]}). Retrying text-only…` });
          await loadServerModel(config, name, ac.signal, null);
          vision = false;
        }
        config.model = name;
        setModelName(name);
        setVisionOn(vision);
        push({
          kind: 'info',
          text: `Loaded ${displayModel(name)}${vision ? ' with vision' : ''} in ${Math.round((Date.now() - t0) / 1000)}s. New messages use it; this conversation continues as-is.${vision ? ' You can include image paths in messages (or drag images into the terminal).' : ''}`,
        });
      } catch (e) {
        push(
          ac.signal.aborted
            ? { kind: 'info', text: 'Stopped waiting. The server may still finish loading the model in the background.' }
            : { kind: 'error', text: `Could not load ${displayModel(name)}: ${(e as Error).message}` },
        );
      } finally {
        abortRef.current = null;
        setMode('idle');
      }
    },
    [config, push, visionOn],
  );

  const handleCommand = useCallback(
    async (raw: string) => {
      const [cmd, ...rest] = raw.trim().split(/\s+/);
      const arg = rest.join(' ');
      switch (cmd) {
        case '/copy': {
          const n = Math.max(1, Number(arg) || 1);
          const replies = items.filter((it) => it.kind === 'assistant');
          const pick = replies[replies.length - n];
          if (!pick || pick.kind !== 'assistant') {
            push({ kind: 'info', text: 'Nothing to copy yet.' });
            break;
          }
          const ok = copyToClipboard(pick.text);
          push({ kind: 'info', text: ok ? `Copied ${n === 1 ? 'the last reply' : `reply #${n} from the end`} (${pick.text.length} characters, as Markdown).` : 'Could not access the clipboard.' });
          break;
        }
        case '/help':
          push({ kind: 'info', text: HELP_TEXT });
          break;
        case '/exit':
        case '/quit':
          quit();
          break;
        case '/new': {
          const s = Session.create(project.dir, project.path);
          switchSession(s);
          push({ kind: 'info', text: `── New session ${s.id} ──` });
          break;
        }
        case '/resume': {
          const list = Session.list(project.dir).filter((m) => m.id !== agent.session.id || !agent.session.isEmpty);
          const others = list.filter((m) => m.id !== agent.session.id);
          if (others.length === 0) {
            push({ kind: 'info', text: 'No previous sessions for this project.' });
          } else if (arg === 'latest') {
            resumeSession(others[0].id);
          } else if (arg) {
            const match = others.find((m) => m.id.startsWith(arg));
            match ? resumeSession(match.id) : push({ kind: 'error', text: `No session matching "${arg}".` });
          } else {
            setResumeList(others);
            setResumeQuery('');
            setResumeSel(0);
            setMode('resume');
          }
          break;
        }
        case '/model': {
          let models: string[];
          let projectors: string[];
          try {
            let loaded: string | null;
            ({ models, mmprojs: projectors, loaded } = await listServerModels(config));
            // Trust the server over the config: the model may have been switched elsewhere.
            if (loaded) {
              config.model = loaded;
              setModelName(loaded);
            }
          } catch (e) {
            push({
              kind: 'error',
              text: `Could not reach the model server at ${config.baseURL} (${(e as Error).message}). Start text-generation-webui with --api --listen (or any OpenAI-compatible server) and set ARIA_BASE_URL or baseURL in ~/.aria/config.json.`,
            });
            break;
          }
          if (!models.length) {
            push({ kind: 'info', text: 'The server reports no model files in user_data/models.' });
            break;
          }
          if (arg) {
            const q = arg.toLowerCase();
            const match = models.find((m) => m.toLowerCase() === q) ?? models.find((m) => m.toLowerCase().includes(q));
            if (match) await loadModel(match, projectors);
            else push({ kind: 'error', text: `No model matching "${arg}". Available:\n${models.map((m) => '  ' + m).join('\n')}` });
            break;
          }
          setModelList(models);
          setMmprojs(projectors);
          setModelSel(Math.max(0, models.indexOf(config.model)));
          setMode('model');
          break;
        }
        case '/memory': {
          const mem = readMemory(project.dir);
          const user = readUserMemory();
          const files = [
            [userMemoryFile(), 'about you, every session'],
            [globalInstructionsFile(), 'global instructions'],
            [projectInstructionsFile(project.path), 'project instructions'],
            [memoryFile(project.dir), 'project memory'],
          ].map(([f, d]) => `  ${fs.existsSync(f) ? '✓' : '·'} ${f}  (${d})`);
          push({
            kind: 'info',
            text: [
              files.join('\n'),
              user?.trim() || 'User memory is empty. Aria saves facts about you here as they come up (edit the file freely).',
              mem?.trim() || 'Project memory is empty. Aria saves durable discoveries here with save_memory.',
            ].join('\n\n'),
          });
          break;
        }
        case '/mcp': {
          const list = mcpStatus();
          if (!list.length) {
            push({
              kind: 'info',
              text: `No MCP servers configured. Add them to ${mcpConfigFile()}, then restart Aria. Example:\n\n{\n  "mcpServers": {\n    "figma": { "url": "http://127.0.0.1:3845/mcp" },\n    "files": { "command": "npx", "args": ["-y", "@modelcontextprotocol/server-filesystem", "~/Documents"] }\n  }\n}\n\nRead-only tools run without asking; others ask for approval. Add "trust": true to a server to skip approvals for it.\n\nRemote (https) servers that need OAuth (e.g. Figma at https://mcp.figma.com/mcp) open your browser for sign-in on first connect; the token is then remembered in ~/.aria/mcp-auth.json.`,
            });
            break;
          }
          const icon = { connected: '●', connecting: '◌', failed: '✗', disabled: '○' } as const;
          push({
            kind: 'info',
            text: list
              .map((s) => {
                const head = `${icon[s.state]} ${s.name}  ${s.state}${s.state === 'connected' ? ` · ${s.tools.length} tools` : ''}  (${s.target})`;
                if (s.error) return `${head}\n    ${s.error}`;
                return s.tools.length ? `${head}\n    ${s.tools.join(', ')}` : head;
              })
              .join('\n\n') + `\n\nConfig: ${mcpConfigFile()}`,
          });
          break;
        }
        case '/status': {
          const git = await runGit(['status', '--short', '--branch'], { cwd: project.path });
          const usage = agent.contextUsage();
          push({
            kind: 'info',
            text: [
              `Project:  ${project.name}  (${project.path})`,
              `Storage:  ${project.dir}`,
              `Session:  ${agent.session.id}  (${agent.session.data.history.length} messages, ${agent.session.data.compactions.length} compactions)`,
              `Model:    ${config.model} @ ${config.baseURL}`,
              `Context:  ~${usage.tokens.toLocaleString()} / ${config.contextLimit.toLocaleString()} tokens (${Math.round(usage.ratio * 100)}%)`,
              `Git:      ${git.ok ? git.output.split('\n').slice(0, 12).join('\n          ') : git.output}`,
            ].join('\n'),
          });
          break;
        }
        case '/compact': {
          const ac = new AbortController();
          abortRef.current = ac;
          resetLive();
          setLabel('Compacting conversation');
          setMode('busy');
          try {
            const before = agent.contextUsage().tokens;
            const r = await agent.compact(ac.signal);
            const after = agent.contextUsage().tokens;
            push({
              kind: 'info',
              text: r ? `Compacted ${r.replaced} messages into a summary (~${before.toLocaleString()} → ~${after.toLocaleString()} tokens). Full transcript is preserved on disk.` : 'Nothing worth compacting yet (the conversation is already small).',
            });
          } catch (e) {
            push({ kind: ac.signal.aborted ? 'info' : 'error', text: ac.signal.aborted ? 'Compaction cancelled.' : (e as Error).message });
          } finally {
            abortRef.current = null;
            setMode('idle');
            setCtxPct(Math.round(agent.contextUsage().ratio * 100));
          }
          break;
        }
        case '/init': {
          const exists = fs.existsSync(projectInstructionsFile(project.path));
          push({ kind: 'user', text: '/init' });
          if (exists) push({ kind: 'info', text: 'ARIA.md already exists. Aria will propose an update, and you approve before anything is overwritten.' });
          await runAgent(INIT_PROMPT(exists));
          break;
        }
        default:
          push({ kind: 'error', text: `Unknown command ${cmd}. Type /help.` });
      }
    },
    [agent, config, loadModel, project, push, quit, resumeSession, runAgent, switchSession],
  );

  const menuMatches = mode === 'idle' ? matchCommands(input) : [];
  const menuRef = useRef({ matches: menuMatches, sel: menuSel });
  menuRef.current = { matches: menuMatches, sel: menuSel };

  const submit = useCallback(
    (value: string) => {
      // With the command menu open, Enter runs the highlighted command.
      const { matches, sel } = menuRef.current;
      const picked = matches.length && !/\s/.test(value.trim()) ? matches[Math.min(sel, matches.length - 1)].name : null;
      const text = picked ?? value.trim();
      if (!text || modeRef.current !== 'idle') return;
      setInput('');
      setScrollTop(null);
      history.current.unshift(text);
      histIdx.current = -1;
      if (text.startsWith('/')) {
        void handleCommand(text);
        return;
      }
      // The transcript shows placeholders ("[Pasted text #1 +42 lines]", "[Image #1]"), like Claude Code;
      // the model gets the full pasted text and the images.
      const expanded = expandPastes(text);
      const images = [...expanded.images, ...findImagePaths(expanded.text, project.path).filter((f) => !expanded.images.includes(f))];
      push({ kind: 'user', text });
      if (images.length) {
        push({
          kind: 'info',
          text: `📎 Attached ${images.map((p) => p.split('/').pop()).join(', ')}${visionOn === false ? ' (the loaded model was started without vision, so it will not see it; use /model to reload with vision)' : ''}`,
        });
      }
      void runAgent(expanded.text, images);
    },
    [handleCommand, project.path, push, runAgent, setInput, visionOn],
  );

  // Auto-submit `aria "prompt"`.
  const started = useRef(false);
  useEffect(() => {
    if (initialPrompt && !started.current) {
      started.current = true;
      submit(initialPrompt);
    }
  }, [initialPrompt, submit]);

  useInput((ch, key) => {
    const m = modeRef.current;
    if (key.escape && sel && !dragging.current) {
      setSel(null);
      return;
    }
    // Shift+Tab cycles the permission mode (default → accept edits → auto), like Claude Code.
    if (key.tab && key.shift) {
      if (m !== 'resume' && m !== 'model') cyclePermMode();
      return;
    }
    if (key.pageUp || key.pageDown) {
      const page = Math.max(1, viewRef.current.height - 2);
      scrollBy(key.pageUp ? -page : page);
      return;
    }
    if (key.ctrl && ch === 'c') {
      if (m === 'permission') {
        permRef.current?.resolve('no');
        abortRef.current?.abort();
      } else if (m === 'busy') {
        abortRef.current?.abort();
      } else if (m === 'resume' || m === 'model') {
        setMode('idle');
      } else if (input) {
        replaceInput('');
      } else if (exitArmed) {
        quit();
      } else {
        // Quitting takes two presses so a stray Ctrl+C doesn't end the session.
        setExitArmed(true);
        if (exitTimer.current) clearTimeout(exitTimer.current);
        exitTimer.current = setTimeout(() => setExitArmed(false), 2000);
      }
      return;
    }
    if (m === 'model') {
      const n = modelList.length;
      if (key.escape) setMode('idle');
      else if (key.upArrow) setModelSel((i) => (i - 1 + n) % n);
      else if (key.downArrow) setModelSel((i) => (i + 1) % n);
      else if (key.return) {
        const pick = modelList[modelSel];
        setMode('idle');
        if (pick) void loadModel(pick, mmprojs);
      }
      return;
    }
    if (m === 'resume') {
      const filtered = filterSessions(resumeList, resumeQuery);
      if (key.escape) setMode('idle');
      else if (key.upArrow) setResumeSel((i) => (filtered.length ? (i - 1 + filtered.length) % filtered.length : 0));
      else if (key.downArrow) setResumeSel((i) => (filtered.length ? (i + 1) % filtered.length : 0));
      else if (key.return) {
        const pick = filtered[Math.min(resumeSel, filtered.length - 1)];
        if (pick) {
          setMode('idle');
          resumeSession(pick.id);
        }
      } else if (key.backspace || key.delete) {
        setResumeQuery((q) => q.slice(0, -1));
        setResumeSel(0);
      } else if (ch && !key.ctrl && !key.meta && !key.tab && !/[\x00-\x1f]/.test(ch)) {
        setResumeQuery((q) => q + ch);
        setResumeSel(0);
      }
      return;
    }
    // Slash-command menu: ↑/↓ pick, Tab completes, Esc closes.
    const menu = menuRef.current.matches;
    if (m === 'idle' && menu.length) {
      if (key.upArrow || key.downArrow) {
        setMenuSel((i) => (i + (key.upArrow ? -1 : 1) + menu.length) % menu.length);
        return;
      }
      if (key.tab) {
        replaceInput(menu[Math.min(menuSel, menu.length - 1)].name + ' ');
        return;
      }
      if (key.escape) {
        replaceInput('');
        return;
      }
    }
    if (m === 'permission' && permRef.current) {
      const c = ch.toLowerCase();
      if (c === 'y' || key.return) permRef.current.resolve('yes');
      else if (c === 'a' && permRef.current.req.canRemember) permRef.current.resolve('always');
      else if (c === 'n' || key.escape) permRef.current.resolve('no');
      return;
    }
    if (m === 'busy' && key.escape) {
      abortRef.current?.abort();
      return;
    }
    // ↑/↓ scroll the transcript: terminals turn mouse-wheel movement into arrow keys in
    // full-screen mode, which gives wheel scrolling without capturing the mouse (so copy works).
    if (key.upArrow || key.downArrow) {
      scrollBy(key.upArrow ? -2 : 2);
      return;
    }
    // Input history: Ctrl+P / Ctrl+N.
    if (m === 'idle' && key.ctrl && (ch === 'p' || ch === 'n')) {
      const h = history.current;
      if (!h.length) return;
      histIdx.current = ch === 'p' ? Math.min(histIdx.current + 1, h.length - 1) : Math.max(histIdx.current - 1, -1);
      replaceInput(histIdx.current === -1 ? '' : h[histIdx.current]);
    }
  });

  // ── Render ─────────────────────────────────────────────────────────────
  const { rows, cols } = size;
  const width = Math.max(20, cols - 2);
  // Lines re-wrap when the width changes, so a selection's positions would point at different text.
  useEffect(() => setSel(null), [width]);
  const lineCache = useRef(new Map<number, { width: number; lines: string[] }>());
  const itemLinesCached = (it: Item) => {
    const hit = lineCache.current.get(it.id);
    if (hit && hit.width === width) return hit.lines;
    const lines = itemLines(it, width);
    lineCache.current.set(it.id, { width, lines });
    return lines;
  };
  const historyLines = useMemo(() => items.flatMap(itemLinesCached), [items, width]);
  const liveLines = mode !== 'idle' && live.content ? ['', ...renderMarkdown(live.content, width)] : [];
  const allLines = liveLines.length ? historyLines.concat(liveLines) : historyLines;

  // rows - 1: Ink clears the whole screen every frame if output fills the terminal (flicker).
  const viewHeight = Math.max(3, rows - 1 - 1 - bottomH);
  viewRef.current = { total: allLines.length, height: viewHeight };
  const maxTop = Math.max(0, allLines.length - viewHeight);
  const top = scrollTop === null ? maxTop : Math.min(scrollTop, maxTop);
  const visible = allLines.slice(top, top + viewHeight);
  layoutRef.current = { top, viewHeight, lines: allLines };
  const below = allLines.length - (top + visible.length);

  const statusBar = ` ${model} · ${project.name} · session ${agent.session.id} · context ${ctxPct}% `;

  const topBar = (
    <Box paddingX={1}>
      <Text wrap="truncate-end">
        <Text backgroundColor="cyan" color="black" bold>
          {' ARIA '}
        </Text>
        <Text dimColor>{statusBar}</Text>
      </Text>
    </Box>
  );

  if (mode === 'resume') {
    const filtered = filterSessions(resumeList, resumeQuery);
    return (
      <Box flexDirection="column" height={rows - 1} width={cols}>
        {topBar}
        <ResumePicker
          sessions={filtered}
          total={resumeList.length}
          query={resumeQuery}
          selected={Math.min(resumeSel, Math.max(0, filtered.length - 1))}
          projectName={project.name}
          height={rows - 2}
        />
      </Box>
    );
  }

  return (
    <Box flexDirection="column" height={rows - 1} width={cols}>
      {topBar}
      <Box flexDirection="column" height={viewHeight} paddingX={1} overflow="hidden">
        {visible.map((line, i) => (
          <Text key={i} wrap="truncate-end">
            {(sel ? highlightLine(line, sel, top + i) : line) || ' '}
          </Text>
        ))}
      </Box>
      <Box ref={bottomRef} flexDirection="column" paddingX={1} flexShrink={0}>
        {below > 0 && <Text color="yellow">  ↓ {below} more line{below === 1 ? "" : "s"} · scroll down or PgDn</Text>}
        {mode === 'busy' && <WorkingIndicator label={label} reasoning={live.reasoning} streaming={Boolean(live.content)} />}
        {mode === 'permission' && perm && <PermissionPrompt req={perm.req} maxPreviewLines={Math.max(4, rows - 16)} />}
        {mode === 'model' && <ModelPicker models={modelList} selected={modelSel} current={modelName} vision={modelList.filter((m) => findMmproj(m, mmprojs))} maxRows={Math.max(3, rows - 14)} />}
        {menuMatches.length > 0 && <CommandMenu matches={menuMatches} selected={Math.min(menuSel, menuMatches.length - 1)} typed={input.trim()} />}
        {mode !== 'permission' && <Prompt key={inputKey} value={input} onChange={setInput} onSubmit={submit} active={mode === 'idle'} />}
        {exitArmed ? (
          <Text dimColor>  Press Ctrl+C again to exit</Text>
        ) : notice ? (
          <Text color="green">  ✓ {notice}</Text>
        ) : selectMode ? (
          <Text>
            {'  '}
            <Text color="cyan">✂ select mode</Text>
            <Text dimColor>: the terminal's own selection (works in the input box too) · Ctrl+S to go back</Text>
          </Text>
        ) : (
          <ModeLine mode={permMode} />
        )}
      </Box>
    </Box>
  );
}

/** Shown under the prompt when a non-default permission mode is on. */
function ModeLine({ mode }: { mode: PermissionMode }) {
  if (mode === 'default') return <Text dimColor>  ⏵⏵ shift+tab to auto-approve edits or everything</Text>;
  const [color, label] = mode === 'auto' ? (['yellow', 'auto mode on'] as const) : (['magenta', 'accept edits on'] as const);
  return (
    <Text>
      {'  '}
      <Text color={color}>⏵⏵ {label}</Text>
      <Text dimColor> (shift+tab to cycle)</Text>
    </Text>
  );
}
