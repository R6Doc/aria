import type { AriaConfig } from '../config/defaults.js';

/**
 * Model management through text-generation-webui's internal API
 * (/v1/internal/model/list, /v1/internal/model/load). Loading swaps the model inside the running
 * server, so no SSH restart is needed.
 */

function headers(config: AriaConfig): Record<string, string> {
  return { Authorization: `Bearer ${config.apiKey}`, 'Content-Type': 'application/json' };
}

export interface ServerModels {
  models: string[];
  /** Vision projector ("mmproj") files, which give a matching model the ability to see images. */
  mmprojs: string[];
  /** Model the server has loaded right now, if any. */
  loaded: string | null;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** The vision projector that belongs to a model, if one is installed (prefers f16). */
export function findMmproj(model: string, mmprojs: string[]): string | null {
  const m = norm(model.replace(/\.gguf$/i, ''));
  const matches = mmprojs.filter((p) => {
    const core = norm(p.split('/').pop()!.replace(/\.gguf$/i, '').replace(/^mmproj-/i, '').replace(/-(b?f16|f32|q\d.*)$/i, ''));
    return core.length > 4 && m.startsWith(core);
  });
  return matches.find((p) => /-f16/i.test(p)) ?? matches[0] ?? null;
}

/** Model files on the server, split into loadable models and vision projectors. */
export async function listServerModels(config: AriaConfig): Promise<ServerModels> {
  const res = await fetch(`${config.baseURL}/internal/model/list`, { headers: headers(config), signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`Server returned ${res.status} for the model list.`);
  const body = (await res.json()) as { model_names?: string[] };
  // Only GGUF files: the server runs the llama.cpp loader, which can't load ExLlama/HF folders.
  const gguf = (body.model_names ?? []).filter((m) => /\.gguf$/i.test(m));
  const isProj = (m: string) => /^mmproj/i.test(m.split('/').pop() ?? m);
  // The server hides mmproj files from this list, so the known ones come from config.
  return { models: gguf.filter((m) => !isProj(m)), mmprojs: [...new Set([...gguf.filter(isProj), ...config.visionProjectors])], loaded: await loadedModel(config) };
}

/** The model the server currently has loaded (null if none or unknown). */
export async function loadedModel(config: AriaConfig): Promise<string | null> {
  try {
    const res = await fetch(`${config.baseURL}/internal/model/info`, { headers: headers(config), signal: AbortSignal.timeout(5_000) });
    if (!res.ok) return null;
    const name = ((await res.json()) as { model_name?: string }).model_name;
    return name && name !== 'None' ? name : null;
  } catch {
    return null;
  }
}

/**
 * Load a model. Blocks until the server has finished loading (can take a minute or more for
 * large models). Pass a vision projector to enable image input; null loads text-only.
 */
export async function loadServerModel(config: AriaConfig, name: string, signal?: AbortSignal, mmproj: string | null = null): Promise<void> {
  const res = await fetch(`${config.baseURL}/internal/model/load`, {
    method: 'POST',
    headers: headers(config),
    body: JSON.stringify({ model_name: name, args: { ctx_size: config.contextLimit, cache_type: config.cacheType, mmproj: mmproj ?? 'None' } }),
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(10 * 60_000)]) : AbortSignal.timeout(10 * 60_000),
  });
  if (!res.ok) {
    let detail = '';
    try {
      detail = ((await res.json()) as { detail?: string }).detail ?? '';
    } catch {
      /* ignore */
    }
    throw new Error(
      `${detail || `Server returned ${res.status}.`} The model may not fit in GPU memory at ${config.contextLimit.toLocaleString()} tokens of context. Check the server console, or lower contextLimit in ~/.aria/config.json and try again.`,
    );
  }
}

/** Short, honest notes shown next to known models in the picker. */
export function modelNote(name: string): string {
  const n = name.toLowerCase();
  if (n.includes('qwen3.8-27b')) return 'Strongest for coding · dense 27B · slower';
  if (n.includes('coder')) return 'Fast coding model · 3B active (MoE)';
  if (n.includes('thinking')) return 'Reasoning model · slow';
  if (n.includes('vl') && n.includes('instruct')) return 'General instruct model (vision)';
  if (n.includes('glm')) return 'GLM general model';
  if (n.includes('qwen2.5')) return 'Older generation';
  return '';
}
