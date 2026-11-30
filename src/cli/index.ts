#!/usr/bin/env node
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import React from 'react';
import { render } from 'ink';
import { Command } from 'commander';
import { ensureGlobalStorage, loadConfig } from '../config/loader.js';
import { openProject } from '../memory/project.js';
import { Session } from '../memory/sessions.js';
import { createDefaultRegistry } from '../tools/index.js';
import { killAllBackground } from '../tools/terminal.js';
import { PermissionManager } from '../permissions/manager.js';
import { Agent } from '../agent/loop.js';
import { ping } from '../providers/openai-compatible.js';
import { App } from '../ui/terminal.js';
import { createInputProxy, enterFullscreen, exitFullscreen, repaintBus } from '../ui/screen.js';
import { log } from '../utils/logger.js';
import { closeMcpServers, connectMcpServers } from '../tools/mcp.js';

const pkg = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../../package.json'), 'utf8'));

const program = new Command()
  .name('aria')
  .description('Personal terminal coding agent powered by your Qwen server')
  .version(pkg.version, '-v, --version')
  .argument('[prompt...]', 'optional first message to send')
  .action(async (promptParts: string[]) => {
    try {
      ensureGlobalStorage();
      const config = loadConfig();
      // Use whichever model is currently loaded on the server (text-generation-webui serves one at a time).
      const loaded = await ping(config);
      const serverOk = loaded !== null;
      if (loaded && config.autoDetectModel) config.model = loaded;
      const project = openProject(process.cwd());
      const session = Session.create(project.dir, project.path);
      const agent = new Agent(session, config, createDefaultRegistry(), new PermissionManager(config), project.path, project.dir);
      // MCP servers connect in the background; their tools appear as soon as each one is ready.
      void connectMcpServers(agent.registry);

      // Persist on unexpected termination (sessions are also saved after every message).
      const emergencySave = () => {
        exitFullscreen();
        try {
          agent.session.close();
          killAllBackground();
        } catch {}
      };
      for (const sig of ['SIGTERM', 'SIGHUP'] as const) {
        process.on(sig, () => {
          emergencySave();
          process.exit(0);
        });
      }
      process.on('exit', exitFullscreen);
      process.on('uncaughtException', (e) => {
        log('error', 'uncaughtException', e);
        emergencySave();
        console.error(`\nAria crashed: ${e.message}\nSession ${agent.session.id} was saved. Restart and use /resume latest.`);
        process.exit(1);
      });

      const prompt = promptParts.join(' ').trim() || undefined;
      enterFullscreen(config.mouse);
      const element = React.createElement(App, { deps: { config, project, agent, serverOk, version: pkg.version }, initialPrompt: prompt });
      const app = render(element, { exitOnCtrlC: false, stdin: createInputProxy() });
      // Terminals reflow the old frame on resize (rewrapping long lines), so Ink's in-place redraw
      // lands on the wrong rows: duplicated text, a status bar mid-screen. Once resizing settles,
      // the App wipes the screen and Ink repaints the whole frame (see onRepaint in ui/terminal.tsx).
      let resizeTimer: NodeJS.Timeout | undefined;
      process.stdout.on('resize', () => {
        if (resizeTimer) clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => repaintBus.emit('repaint'), 120);
      });
      await app.waitUntilExit();
      exitFullscreen();
      killAllBackground();
      await Promise.race([closeMcpServers(), new Promise((r) => setTimeout(r, 2000))]);
      if (!agent.session.isEmpty) {
        console.log(`\nSession ${agent.session.id} saved. Run aria and use /resume to continue it.`);
      }
      process.exit(0);
    } catch (e) {
      log('error', 'Startup failed', e);
      console.error(`aria: ${(e as Error).message}`);
      process.exit(1);
    }
  });

program.parseAsync();
