import fs from 'node:fs';
import path from 'node:path';
import { ARIA_HOME, readIfExists, writeFileAtomic } from '../utils/paths.js';
import { DEFAULT_CONFIG, type AriaConfig } from './defaults.js';

const GLOBAL_ARIA_MD = `# Global instructions for Aria

<!-- Instructions here apply to every project. Example:
- Prefer TypeScript over JavaScript.
- Never commit without asking.
-->
`;

/** Create ~/.aria and its default files on first run. */
export function ensureGlobalStorage(): void {
  for (const d of ['', 'projects', 'logs']) fs.mkdirSync(path.join(ARIA_HOME, d), { recursive: true });
  const configFile = path.join(ARIA_HOME, 'config.json');
  if (!fs.existsSync(configFile)) {
    const { provider, model, baseURL, apiKey, maxIterations, temperature, maxTokens, contextLimit } = DEFAULT_CONFIG;
    writeFileAtomic(
      configFile,
      JSON.stringify({ provider, model, baseURL, apiKey, maxIterations, temperature, maxTokens, contextLimit }, null, 2) + '\n',
    );
  }
  const settingsFile = path.join(ARIA_HOME, 'settings.json');
  if (!fs.existsSync(settingsFile)) {
    writeFileAtomic(settingsFile, JSON.stringify({ showThinking: false, allowedSensitivePaths: [] }, null, 2) + '\n');
  }
  const md = path.join(ARIA_HOME, 'ARIA.md');
  if (!fs.existsSync(md)) writeFileAtomic(md, GLOBAL_ARIA_MD);
}

function readJson(file: string): Record<string, unknown> {
  const raw = readIfExists(file);
  if (raw === null) return {};
  try {
    return JSON.parse(raw);
  } catch (e) {
    throw new Error(`Invalid JSON in ${file}: ${(e as Error).message}`);
  }
}

/** defaults ← ~/.aria/config.json ← ~/.aria/settings.json ← env overrides */
export function loadConfig(): AriaConfig {
  const cfg: AriaConfig = {
    ...DEFAULT_CONFIG,
    ...readJson(path.join(ARIA_HOME, 'config.json')),
    ...readJson(path.join(ARIA_HOME, 'settings.json')),
  } as AriaConfig;
  if (process.env.ARIA_BASE_URL) cfg.baseURL = process.env.ARIA_BASE_URL;
  if (process.env.ARIA_MODEL) cfg.model = process.env.ARIA_MODEL;
  return cfg;
}

/** Short human-readable model name for the UI. */
export function displayModel(model: string): string {
  return model.replace(/\.gguf$/i, '').replace(/-Q\d.*$/i, '');
}
