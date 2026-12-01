import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import type { Client } from "discord.js";
import { required, type Config } from "./config.ts";
import { connectDiscord } from "./discord/client.ts";
import { createEventBuffer } from "./events/buffer.ts";
import { bufferEvents } from "./events/listeners.ts";
import { sendNotifications } from "./events/notifications.ts";
import { createResponder } from "./mcp/respond.ts";
import { registerAllTools } from "./tools/index.ts";
import { createVoiceAgents } from "./voice/agents.ts";
import type { ConnectToAgent } from "./voice/elevenlabs.ts";
import { createVoiceSessions } from "./voice/sessions.ts";

interface AppOptions {
  readonly config: Config;
  readonly transport: Transport;
  /** Stops the app from starting, if it hasn't yet. */
  readonly signal: AbortSignal;
  readonly createClient: () => Client;
  readonly connectToAgent: ConnectToAgent;
}

/** Start everything. Disposing the app stops it all again, newest first. */
export async function startApp({
  config,
  transport,
  signal,
  createClient,
  connectToAgent,
}: AppOptions): Promise<AsyncDisposable> {
  await using stack = new AsyncDisposableStack();

  const server = new McpServer(
    { name: "discord-mcp-server", version: "1.0.0" },
    { capabilities: { logging: {} } }
  );
  stack.defer(() => server.close());

  const events = stack.use(createEventBuffer());

  const client = stack.adopt(
    await connectDiscord({
      token: required(config.discordToken, "DISCORD_BOT_TOKEN"),
      signal,
      createClient,
    }),
    (current) => current.destroy()
  );
  stack.use(bufferEvents(client, events));
  stack.use(sendNotifications(client, server));

  const voice = stack.use(createVoiceSessions(config));
  const agents = stack.use(createVoiceAgents({ config, voice, events, connectToAgent }));

  registerAllTools(server, {
    ...createResponder(events),
    config,
    client,
    events,
    voice,
    agents,
  });

  await server.connect(transport);
  // We got here, so it's up to the caller to dispose it now.
  return stack.move();
}
