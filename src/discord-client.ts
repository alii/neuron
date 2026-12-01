import { Client, GatewayIntentBits, Events, Partials } from "discord.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { setupNotifications } from "./notifications.ts";
import { startBuffering } from "./event-buffer.ts";

let clientReady: Promise<Client> | null = null;
let mcpServerRef: McpServer | null = null;

export function setMcpServer(server: McpServer): void {
  mcpServerRef = server;
}

export function getDiscordClient(): Promise<Client> {
  if (clientReady) return clientReady;
  clientReady = initializeClient();
  return clientReady;
}

async function initializeClient(): Promise<Client> {
  const token = process.env.DISCORD_BOT_TOKEN;
  if (!token) {
    throw new Error(
      "DISCORD_BOT_TOKEN environment variable is not set. " +
        "Set it in your Claude Code MCP configuration env field."
    );
  }

  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.GuildMembers,
      GatewayIntentBits.MessageContent,
      GatewayIntentBits.GuildMessageReactions,
      GatewayIntentBits.GuildScheduledEvents,
      GatewayIntentBits.GuildInvites,
      GatewayIntentBits.GuildWebhooks,
      GatewayIntentBits.GuildVoiceStates,
      GatewayIntentBits.DirectMessages,
    ],
    // Without these, discord.js drops DMs, and drops reactions, edits and
    // deletes on messages sent before the bot started.
    partials: [Partials.Channel, Partials.Message, Partials.Reaction],
    // discord.js's default REST timeout is 15s per attempt. Uploading multi-MB
    // image attachments (e.g. from discord_generate_image) on a slow uplink
    // takes far longer, so every attempt was aborted (DOMException code 20,
    // "The operation was aborted.") and the send failed after 4 tries. Give
    // requests up to 5 minutes instead.
    rest: { timeout: 300_000 },
  });

  const readyPromise = new Promise<void>((resolve) => {
    client.once(Events.ClientReady, () => {
      console.error(`Discord bot logged in as ${client.user?.tag}`);
      startBuffering(client);
      if (mcpServerRef) {
        setupNotifications(client, mcpServerRef);
      }
      resolve();
    });
  });

  await client.login(token);
  await readyPromise;

  return client;
}
