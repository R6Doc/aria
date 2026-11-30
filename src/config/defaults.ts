export interface AriaConfig {
  provider: 'openai-compatible';
  model: string;
  /** Replace `model` with whatever the server reports as loaded at startup. */
  autoDetectModel: boolean;
  baseURL: string;
  apiKey: string;
  maxIterations: number;
  temperature: number;
  maxTokens: number;
  /** Context window of the served model (matches --ctx-size on the server). */
  contextLimit: number;
  /**
   * KV-cache type used when /model loads a model (fp16, q8_0, q4_0). q8_0 halves the cache's GPU
   * memory with no noticeable quality loss, which leaves room for more context.
   */
  cacheType: string;
  /** Abort a model request if no data arrives for this long. */
  requestTimeoutMs: number;
  bashTimeoutMs: number;
  /** Print the model's reasoning (dimmed) instead of just a "Thinking…" indicator. */
  showThinking: boolean;
  /** Capture the mouse so the wheel scrolls in every terminal. Ctrl+S toggles it off to select/copy text. */
  mouse: boolean;
  /** Load a model's vision projector (mmproj) when one is installed, so it can see images. */
  vision: boolean;
  /**
   * Vision projector (mmproj) files in the server's models folder. The server's API hides these
   * files, so they are listed here; /model pairs each model with its projector by name.
   */
  visionProjectors: string[];
  /** Permission mode at startup: "default", "acceptEdits" or "auto" (Shift+Tab cycles it during a session). */
  permissionMode?: 'default' | 'acceptEdits' | 'auto';
  /** Optional Brave Search API key for web_search; without it, DuckDuckGo is used (no key needed). */
  braveApiKey?: string;
  /** Paths the agent may never touch (unless listed in allowedSensitivePaths). */
  deniedPaths: string[];
  allowedSensitivePaths: string[];
  /** Regexes; matching shell commands are refused outright. */
  deniedCommands: string[];
}

export const DEFAULT_CONFIG: AriaConfig = {
  provider: 'openai-compatible',
  model: 'Qwen3.8-27B-Q6_K.gguf',
  autoDetectModel: true,
  baseURL: 'http://localhost:5005/v1',
  apiKey: 'local',
  maxIterations: 50,
  temperature: 0.6,
  // Thinking model: reasoning tokens count against this, so keep it generous.
  maxTokens: 16384,
  // 96k with a q8_0 cache is the largest that stays fully on the 5090 with vision (29.7 GB, ~80 tok/s).
  // 112k+ spills layers to the CPU and drops to 15–30 tok/s.
  contextLimit: 98304,
  cacheType: 'q8_0',
  requestTimeoutMs: 180_000,
  bashTimeoutMs: 120_000,
  showThinking: false,
  mouse: true,
  vision: true,
  visionProjectors: ['mmproj-Qwen3.8-27B-f16.gguf', 'mmproj-Qwen3VL-30B-A3B-Thinking-F16.gguf', 'mmproj-Qwen3VL-30B-A3B-Instruct-Q8_0.gguf'],
  deniedPaths: [
    '~/.ssh',
    '~/.aws',
    '~/.gnupg',
    '~/.config/gcloud',
    '~/.docker/config.json',
    '~/.netrc',
    '~/.npmrc',
    '~/Library/Keychains',
  ],
  allowedSensitivePaths: [],
  deniedCommands: [
    '\\bsudo\\b',
    '\\brm\\s+(-\\S+\\s+)*(/|~|\\$HOME)/?\\*?(\\s|$)',
    '\\bmkfs',
    '\\bdd\\s+.*of=/dev/',
    '\\b(shutdown|reboot|halt)\\b',
    ':\\(\\)\\s*\\{.*\\};\\s*:',
    '\\bgit\\s+push\\s+.*(--force|-f)\\b',
  ],
};
