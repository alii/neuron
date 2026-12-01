import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import type { Client } from "discord.js";
import type { Config } from "./config.ts";
import { createDiscord } from "./discord/client.ts";
import { createEventBuffer } from "./events/buffer.ts";
import { bufferEvents } from "./events/listeners.ts";
import { sendNotifications } from "./events/notifications.ts";
import { createResponder } from "./mcp/respond.ts";
import { registerAllTools } from "./tools/index.ts";
import { createVoiceAgents } from "./voice/agents.ts";
import { createVoiceSessions } from "./voice/sessions.ts";

interface AppOptions {
  readonly config: Config;
  readonly transport: Transport;
  readonly createClient?: () => Client;
}

/** Start everything. Disposing the app stops it all again, newest first. */
export async function startApp({
  config,
  transport,
  createClient,
}: AppOptions): Promise<AsyncDisposable> {
  await using stack = new AsyncDisposableStack();

  const server = new McpServer(
    { name: "discord-mcp-server", version: "1.0.0" },
    { capabilities: { logging: {} } }
  );
  stack.defer(() => server.close());

  const events = stack.use(createEventBuffer());

  const discord = stack.use(
    createDiscord({
      token: config.discordToken,
      create: createClient,
      onReady(client) {
        const listeners = new DisposableStack();
        listeners.use(bufferEvents(client, events));
        listeners.use(sendNotifications(client, server));
        return listeners;
      },
    })
  );

  const voice = stack.use(createVoiceSessions(config));
  const agents = stack.use(createVoiceAgents({ config, voice, events }));

  registerAllTools(server, {
    ...createResponder(events),
    config,
    getDiscordClient: discord.getClient,
    events,
    voice,
    agents,
  });

  await server.connect(transport);
  // We got here, so it's up to the caller to dispose it now.
  return stack.move();
}
