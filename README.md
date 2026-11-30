# Aria

**A Claude Code–style terminal coding agent that runs entirely on your own GPU.**

Aria is a full-screen terminal agent (TypeScript + Ink) that talks to a self-hosted model through any
OpenAI-compatible server (llama.cpp / text-generation-webui). It reads and edits code, runs commands,
uses git, searches the web, sees images, connects to MCP servers, and remembers your projects —
without per-token bills or code leaving your network. Built and tuned on a single RTX 5090.

```
cd ~/code/my-project
aria                       # interactive session
aria "explain this repo"   # start with a first message
```

## Highlights

- **Agent loop with native tool calling** (parallel calls, reasoning kept out of history): read/write/edit,
  glob/grep, terminal with background processes, git, `web_search`, `web_fetch`, `view_image`.
- **MCP client** for stdio and remote HTTP servers, with a full **OAuth / PKCE** browser sign-in and token refresh.
- **Memory**: user memory, per-project memory and instructions (`ARIA.md`, `/init`), sessions with `/resume`.
- **Automatic context compaction** at 75% that merges earlier summaries so details survive long sessions.
- **Permission system**: three modes (default / accept-edits / auto), risky-command detection, protected
  credential paths and denied commands that stay blocked in every mode.
- **Live model switching** (`/model`) through the server API, with vision projectors loaded automatically.
- **Full-screen TUI**: slash-command menu, resume picker, mouse scrolling, drag-to-copy, paste placeholders, Ctrl+V images.
- **Tests**: offline unit tests plus a live end-to-end smoke test.

## Benchmark: choosing the model

[`bench/`](bench/) contains a hidden-test benchmark built to pick the model Aria runs on: **8 hard tasks,
63 hidden checks** (multi-file feature work, a bug fix graded under two timezones, a long spec, read-only
code tracing, messy-CSV cleanup graded on unseen data, ~42k-token long-document reasoning, a Spanish email
with format constraints, and a deliberately vague request). Reference solutions must score 63/63.

First round (6 tasks × 2 rounds per model, RTX 5090):

| Model | Passed |
|---|---|
| **Qwen3.8-27B-Q6_K** | **12/12** |
| Qwen3-Coder-30B | 8/12 |
| GLM-4.7-Flash | 7/12 |
| Qwen3-VL-30B-Thinking | 5/12 (≈12× slower) |

Qwen3.8-27B then scored 63/63 on the harder 8-task round. Tuning the server to a 96k context with a q8_0
KV cache took it from 24–31 tok/s to ~80 tok/s (about 3× faster with 50% more context).

## Setup

Requires Node 22+ and an OpenAI-compatible model server.

```
npm install
npm run build
npm link        # installs the global `aria` command
```

Point Aria at your server with `ARIA_BASE_URL` (default `http://localhost:5005/v1`) or `baseURL` in
`~/.aria/config.json`; `ARIA_MODEL` overrides the model name.

## Model server

Start text-generation-webui with `--api --api-port 5005 --listen` (or any OpenAI-compatible server).
Verified with
Qwen3-VL-30B-A3B-Thinking: native `tool_calls` (including parallel calls), streaming, and reasoning
returned separately in `reasoning_content` (kept out of the conversation history).

Switch models from inside Aria with `/model` (picker) or `/model <name>` (e.g. `/model coder`). This uses
the server's `/v1/internal/model/load` API, so no restart is needed (~15–20 s). It loads with
`contextLimit` from `~/.aria/config.json` as the context size. Only GGUF files are listed, since the
server runs the llama.cpp loader.

**Vision.** If a model has a vision projector (`mmproj-*.gguf`), `/model` loads it so the model can
see images, and falls back to text-only if that fails. The server's API hides projector files, so
they are listed in `visionProjectors` in the config (set `vision: false` to always load text-only).
With vision on:
- **Ctrl+V** pastes an image from the clipboard (screenshots, images copied from a browser or Figma);
  it appears in the input as `[Image #1]` (takes ~2 s on macOS while the clipboard is read)
- image paths in a message are attached (type them, or drag a file into the terminal)
- the agent can open image files itself with the `view_image` tool

Images are stored in sessions as file paths and sent to the model as base64 only at request time.

**Context and KV cache.** Aria loads models with `contextLimit: 98304` (96k) and `cacheType: "q8_0"`.
Measured on the 5090 with Qwen3.8-27B + vision (2026-11-24):

| Setup | VRAM | Speed |
|---|---|---|
| 64k, fp16 cache (old) | ~31 GB | 24–31 tok/s (partly spilled to CPU) |
| 64k, q8_0 | 28.5 GB | ~85 tok/s |
| **96k, q8_0** | **29.7 GB** | **~80 tok/s** |
| 112k, q8_0 | 30.2 GB | ~30 tok/s |
| 128k, q8_0 | 30.0 GB | ~15 tok/s |

Above 96k, llama.cpp moves layers to the CPU and speed collapses. Recall was verified at 84k tokens.

Benchmarks on the RTX 5090 (2026-11-18): 6 tasks with hidden tests, 2 rounds per model. Qwen3.8-27B-Q6_K
passed 12/12 with 1 failed tool call. Qwen3-Coder passed 8/12, GLM-4.7-Flash 7/12, and
Qwen3-VL-Thinking 5/12 (and took ~12× longer). Qwen3.8-27B-Q6_K is the recommended model. It uses native `tool_calls` and fits 64k context in about 29.4 of 32.6 GB VRAM.

## Storage (`~/.aria`)

| Path | Purpose |
|---|---|
| `config.json` | Model/server settings |
| `USER.md` | What Aria knows about you, loaded in every session (agent writes via `save_memory` scope "user"; edit freely) |
| `mcp.json` | MCP servers to connect to (see below) |
| `settings.json` | `showThinking`, `allowedSensitivePaths`, other overrides |
| `ARIA.md` | Global instructions, loaded in every project |
| `projects/<hash>/project.json` | Project metadata (hash = sha256 of the canonical path) |
| `projects/<hash>/MEMORY.md` | Long-term project memory (agent writes via `save_memory`) |
| `projects/<hash>/sessions/<id>.json` | Full transcript + active context (saved after every message) |
| `projects/<hash>/sessions/<id>.md` | Human-readable session summary |
| `logs/` | Error logs |

`<project>/ARIA.md` holds project instructions; generate one with `/init`.

## Memory and long conversations

- **User memory** (`~/.aria/USER.md`): facts about you (who you are, your businesses, people,
  preferences, ongoing goals). The model saves these on its own as they come up, and can update or
  delete outdated notes. Secrets are refused.
- **Project memory** (`projects/<hash>/MEMORY.md`): conventions and gotchas for one project.
- **Compaction** (automatic at 75% of context, or `/compact`): the summary keeps goals, exact facts,
  decisions with their reasons, rejected options, work done, open threads and current state. Later
  compactions merge the previous summary instead of re-summarizing it, so details survive repeated
  compactions.

## Web and MCP tools

- `web_search`: uses DuckDuckGo with no key, which rate-limits automated searches at times. For reliable
  search, get a free Brave Search API key and set `"braveApiKey": "…"` in `~/.aria/settings.json`.
- `web_fetch`: reads a page as text with links (asks for approval; `a` allows it for the session).
  Image URLs are shown to the model.
- **MCP**: add servers to `~/.aria/mcp.json` (same format as Claude Code), restart Aria, check with `/mcp`.
  Tools appear as `mcp__<server>__<tool>`. Read-only tools run without asking; others ask, unless
  the server has `"trust": true`. Images returned by MCP tools (e.g. Figma screenshots) go to the model.

```json
{
  "mcpServers": {
    "figma": { "url": "https://mcp.figma.com/mcp" },
    "files": { "command": "npx", "args": ["-y", "@modelcontextprotocol/server-filesystem", "~/Documents"] }
  }
}
```

**Remote servers and OAuth.** A server configured with a `"url"` (e.g. Figma at
`https://mcp.figma.com/mcp`) connects over HTTP instead of spawning a process. If a remote server
requires OAuth, Aria signs you in through your browser on the **first** connect: it opens the
server's sign-in page, listens on `http://localhost:8765/callback` for the redirect (5-minute
timeout), and completes the flow automatically when you finish in the browser. The client
registration and tokens are stored in `~/.aria/mcp-auth.json`, keyed by server name, so the
browser only opens once; afterwards the tokens are reused and refreshed transparently.

To **sign out / reset** a server's credentials, delete its entry from `~/.aria/mcp-auth.json`
(or delete the whole file for all servers) and restart Aria — the next connect will open the
browser sign-in again.

## Commands

`/help` `/status` `/model` `/new` `/resume` `/resume latest` `/copy` `/memory` `/mcp` `/compact` `/init` `/exit`

Type `/` to open the command menu (↑/↓ to pick, Tab to complete, Enter to run). `/resume` opens a
full-screen picker: type to search, ↑/↓ to select, Enter to resume, Esc to close.

Esc interrupts the agent. Ctrl+C interrupts while working, clears the input if there is text, and
quits when pressed twice within 2 seconds.
Aria runs full-screen (alternate screen, like vim). Scroll with the mouse wheel, ↑/↓, or PgUp/PgDn
(fn+↑/↓ on a Mac keyboard). Input history is Ctrl+P / Ctrl+N.

**Pasting.** Long or multi-line pastes show in the input as `[Pasted text #1 +42 lines]` and are
sent in full when you press Enter (the transcript keeps the placeholder, like Claude Code).

Aria captures the mouse so the wheel scrolls in every terminal, and handles selection itself:
**drag over the conversation to select; the text is copied to the clipboard when you release** (a
`✓ Copied` notice confirms it; Esc clears the highlight; dragging past the top or bottom edge
scrolls). `/copy` copies the whole last reply as Markdown. **Ctrl+S** switches to the terminal's own
selection (useful for the input box) and back. `"mouse": false` in `~/.aria/settings.json` disables
mouse capture entirely.

## Permissions

**Modes** (Shift+Tab cycles; set the startup mode with `"permissionMode"` in `~/.aria/settings.json`):

| Mode | Asks before |
|---|---|
| default | file edits, shell commands, web fetches, non-read-only MCP tools |
| ⏵⏵ accept edits | shell commands, web fetches, MCP tools (file edits run without asking) |
| ⏵⏵ auto | only risky commands: `rm -r`/`-f`, `git push`/`reset --hard`/`rebase`, publishing, `curl … \| sh`, `kill`, `ssh`, recursive `chmod`, `DROP TABLE`, docker deletes, and anything touching credentials |

Protected paths and denied commands below stay blocked in every mode.

- **Safe** (auto): read, list, glob, grep, git status/diff/log, save_memory, background-process output
- **Confirm**: write/edit files, shell commands. `a` = always allow for this session (per tool; for
  bash, per command name such as `npm`)
- **Deny**: credential locations (`~/.ssh`, `~/.aws`, `.env`, keys…), and commands like `sudo`,
  `rm -rf ~`, `git push --force`. Configure via `deniedPaths`, `deniedCommands`,
  `allowedSensitivePaths`.

## Tests

```
npm test        # unit tests (offline)
npm run smoke   # live end-to-end agent run against your model server
```
