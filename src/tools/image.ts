import fs from 'node:fs';
import path from 'node:path';
import type { Tool } from './registry.js';
import { imageProblem } from '../providers/images.js';

export const viewImageTool: Tool<{ path: string }> = {
  name: 'view_image',
  description:
    'Look at an image file (png, jpg, gif, webp): screenshots, mockups, diagrams, design exports. The image is attached to the conversation so you can see it. Only works when the loaded model has vision.',
  parameters: {
    type: 'object',
    properties: { path: { type: 'string', description: 'Path to the image file (absolute or relative to the project).' } },
    required: ['path'],
  },
  permission: 'safe',
  summary: (a) => `View image ${a.path}`,
  paths: (a) => [a.path],
  async execute(a, ctx) {
    const abs = path.resolve(ctx.cwd, a.path);
    const problem = imageProblem(abs);
    if (problem) return { ok: false, output: `Cannot view ${a.path}: ${problem}` };
    const kb = Math.round(fs.statSync(abs).size / 1024);
    return { ok: true, output: `Image ${a.path} (${kb} KB) is attached in the next message.`, images: [abs] };
  },
};
