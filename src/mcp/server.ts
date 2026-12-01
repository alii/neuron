import { McpServer, type McpRequestContext } from '@modelcontextprotocol/server';
import type { Core } from '../core.ts';
import { registerAllTools } from '../tools/index.ts';
import { createResponder } from './respond.ts';
import { serveTasks, TASKS_EXTENSION } from './tasks-extension.ts';

export type ReadLocalFile = (path: string) => Promise<Buffer>;

interface ServerOptions {
  readonly core: Core;
  /** How tools read files. It's up to the edge, because it knows whose files they are. */
  readonly readLocalFile: ReadLocalFile;
}

/** Make MCP servers for an edge. They all share one core, and keep nothing themselves. */
export function createServerFactory({ core, readLocalFile }: ServerOptions) {
  const context = { ...core, ...createResponder(core.events), readLocalFile };

  return ({ era }: McpRequestContext): McpServer => {
    const modern = era === 'modern';
    const server = new McpServer(
      { name: 'discord-mcp-server', version: '1.0.0' },
      { capabilities: modern ? { extensions: { [TASKS_EXTENSION]: {} } } : {} }
    );
    registerAllTools(server, context);
    if (modern) serveTasks(server, core.tasks);
    return server;
  };
}
