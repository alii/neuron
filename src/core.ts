import type { Client } from "discord.js";
import { required, type Config } from "./config.ts";
import { connectDiscord } from "./discord/client.ts";
import { createEventBuffer, type EventBuffer } from "./events/buffer.ts";
import { bufferEvents } from "./events/listeners.ts";
import { createTaskStore, type TaskStore } from "./mcp/tasks.ts";
import { createVoiceAgents, type VoiceAgents } from "./voice/agents.ts";
import type { ConnectToAgent } from "./voice/elevenlabs.ts";
import { createVoiceSessions, type VoiceSessions } from "./voice/sessions.ts";

interface CoreOptions {
  readonly config: Config;
  /** Stops the core from starting, if it hasn't yet. */
  readonly signal: AbortSignal;
  readonly createClient: () => Client;
  readonly connectToAgent: ConnectToAgent;
}

/** The bot itself. It doesn't know how MCP clients reach it. */
export interface Core extends AsyncDisposable {
  readonly config: Config;
  readonly client: Client;
  readonly events: EventBuffer;
  readonly tasks: TaskStore;
  readonly voice: VoiceSessions;
  readonly agents: VoiceAgents;
}

const destroyClient = (client: Client) => client.destroy();

/** Start everything. Disposing the core stops it all again, newest first. */
export async function startCore({
  config,
  signal,
  createClient,
  connectToAgent,
}: CoreOptions): Promise<Core> {
  await using stack = new AsyncDisposableStack();

  const events = stack.use(createEventBuffer());
  const tasks = stack.use(createTaskStore(Date.now));

  const client = stack.adopt(
    await connectDiscord({
      token: required(config.discordToken, "DISCORD_BOT_TOKEN"),
      signal,
      createClient,
    }),
    destroyClient
  );
  stack.use(bufferEvents(client, events));

  const voice = stack.use(createVoiceSessions(config));
  const agents = stack.use(createVoiceAgents({ config, voice, events, connectToAgent }));

  // We got here, so it's up to the caller to dispose it now.
  const owned = stack.move();
  return {
    config,
    client,
    events,
    tasks,
    voice,
    agents,
    [Symbol.asyncDispose]: () => owned.disposeAsync(),
  };
}
