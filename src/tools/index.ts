import { viewImageTool } from './image.js';
import { ToolRegistry } from './registry.js';
import { readFile, writeFile, editFile, listDirectory, globTool, grepTool } from './filesystem.js';
import { bashTool, bashOutputTool, killProcessTool } from './terminal.js';
import { gitStatus, gitDiff, gitLog } from './git.js';
import { saveMemoryTool } from '../memory/project.js';
import { webSearchTool, webFetchTool } from './web.js';

export function createDefaultRegistry(): ToolRegistry {
  return new ToolRegistry().register(
    readFile,
    viewImageTool,
    writeFile,
    editFile,
    listDirectory,
    globTool,
    grepTool,
    bashTool,
    bashOutputTool,
    killProcessTool,
    gitStatus,
    gitDiff,
    gitLog,
    saveMemoryTool,
    webSearchTool,
    webFetchTool,
  );
}
