import { fileURLToPath } from 'node:url';
import { loadConfig, readEnv } from '../config.ts';
import { startCore, type Core } from '../core.ts';
import { createClient } from '../discord/client.ts';
import { connectToAgent } from '../voice/elevenlabs.ts';

/** How MCP clients reach the core. To serve them another way, write another one. */
export interface Edge {
  /** Start serving. Disposing what it gives back stops it. */
  readonly open: (core: Core) => AsyncDisposable;
}

interface EdgeSetup {
  readonly stop: (why: string) => void;
}

const exitWithError = () => process.exit(1);

/** Run the bot behind an edge until something stops it, then close it all. */
export async function runEdge(setUp: (setup: EdgeSetup) => Edge): Promise<never> {
  const stopping = new AbortController();
  const stopped = Promise.withResolvers<void>();

  function stop(why: string): void {
    if (stopping.signal.aborted) return;
    console.error(`discord-mcp-server stopping: ${why}`);
    // Don't hang if something won't close.
    setTimeout(exitWithError, 5_000).unref();
    stopping.abort(new Error(why));
    stopped.resolve();
  }
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
    process.once(signal, () => stop(signal));
  }

  async function serve(): Promise<void> {
    const env = readEnv(process.env, fileURLToPath(new URL('../../.env', import.meta.url)));
    // Set the edge up first, so it can complain before we log in.
    const edge = setUp({ stop });
    await using stack = new AsyncDisposableStack();
    const core = await startCore({
      config: loadConfig(env),
      signal: stopping.signal,
      createClient,
      connectToAgent,
    });
    stack.use(core);
    stack.use(edge.open(core));
    console.error('discord-mcp-server started');
    await stopped.promise;
  }

  try {
    await serve();
  } catch (error) {
    // Being told to stop while we log in isn't a failure.
    if (!stopping.signal.aborted) {
      console.error(
        'discord-mcp-server could not start:',
        error instanceof Error ? error.message : error
      );
      process.exit(1);
    }
  }
  process.exit(0);
}
