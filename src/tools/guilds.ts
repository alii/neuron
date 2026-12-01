import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { Guild } from "discord.js";
import type { ToolContext } from "./context.ts";

const describeGuild = (guild: Guild) => ({
  id: guild.id,
  name: guild.name,
  memberCount: guild.memberCount,
  icon: guild.iconURL(),
  ownerId: guild.ownerId,
});

export function registerGuildTools(
  server: McpServer,
  { client, successResponse, formatError }: ToolContext
): void {
  server.registerTool(
    "discord_get_guilds",
    {
      title: "Get Guilds",
      description:
        "List all Discord servers (guilds) the bot is a member of. Returns id, name, member count, and icon for each guild.",
      inputSchema: z.object({}),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async () => {
      try {
        const guilds = client.guilds.cache.map(describeGuild);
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
      description: "Get detailed information about a specific Discord server (guild) by its ID.",
      inputSchema: z.object({
        guildId: z.string().describe("The Discord guild/server ID"),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ guildId }) => {
      try {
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
