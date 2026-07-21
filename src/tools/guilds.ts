import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { getDiscordClient } from "../discord-client.ts";
import { formatError, successResponse } from "../helpers.ts";

export function registerGuildTools(server: McpServer): void {
  server.registerTool(
    "discord_get_guilds",
    {
      title: "Get Guilds",
      description:
        "List all Discord servers (guilds) the bot is a member of. Returns id, name, member count, and icon for each guild.",
      inputSchema: {},
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async () => {
      try {
        const client = await getDiscordClient();
        const guilds = client.guilds.cache.map((g) => ({
          id: g.id,
          name: g.name,
          memberCount: g.memberCount,
          icon: g.iconURL(),
          ownerId: g.ownerId,
        }));
        return successResponse(guilds);
      } catch (error) {
        return formatError(error);
      }
    }
  );

  server.registerTool(
    "discord_get_guild",
    {
      title: "Get Guild",
      description:
        "Get detailed information about a specific Discord server (guild) by its ID.",
      inputSchema: {
        guildId: z.string().describe("The Discord guild/server ID"),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ guildId }) => {
      try {
        const client = await getDiscordClient();
        const guild = await client.guilds.fetch(guildId);
        return successResponse({
          id: guild.id,
          name: guild.name,
          description: guild.description,
          memberCount: guild.memberCount,
          icon: guild.iconURL(),
          banner: guild.bannerURL(),
          ownerId: guild.ownerId,
          createdAt: guild.createdAt.toISOString(),
          premiumTier: guild.premiumTier,
          premiumSubscriptionCount: guild.premiumSubscriptionCount,
          vanityURLCode: guild.vanityURLCode,
          features: guild.features,
        });
      } catch (error) {
        return formatError(error);
      }
    }
  );
}
