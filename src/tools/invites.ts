import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { getDiscordClient } from "../discord-client.ts";
import { formatError, successResponse } from "../helpers.ts";
import type { TextChannel } from "discord.js";

export function registerInviteTools(server: McpServer): void {
  server.registerTool(
    "discord_create_invite",
    {
      title: "Create Invite",
      description:
        "Create an invite link for a channel. Returns the invite URL.",
      inputSchema: {
        channelId: z.string().describe("Channel ID to create the invite for"),
        maxAge: z
          .number()
          .int()
          .min(0)
          .default(86400)
          .describe("Max age in seconds (0 = never expires, default 86400 = 24h)"),
        maxUses: z
          .number()
          .int()
          .min(0)
          .default(0)
          .describe("Max number of uses (0 = unlimited)"),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async ({ channelId, maxAge, maxUses }) => {
      try {
        const client = await getDiscordClient();
        const channel = (await client.channels.fetch(channelId)) as TextChannel;
        if (!channel) return formatError("Channel not found");
        const invite = await channel.createInvite({ maxAge, maxUses });
        return successResponse({
          code: invite.code,
          url: invite.url,
          maxAge: invite.maxAge,
          maxUses: invite.maxUses,
          expiresAt: invite.expiresAt?.toISOString() ?? null,
        });
      } catch (error) {
        return formatError(error);
      }
    }
  );

  server.registerTool(
    "discord_get_invites",
    {
      title: "Get Invites",
      description: "List all active invites for a guild.",
      inputSchema: {
        guildId: z.string().describe("Guild ID to list invites for"),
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
        const invites = await guild.invites.fetch();
        return successResponse(
          invites.map((i) => ({
            code: i.code,
            url: i.url,
            channelId: i.channelId,
            inviterId: i.inviterId,
            uses: i.uses,
            maxUses: i.maxUses,
            maxAge: i.maxAge,
            expiresAt: i.expiresAt?.toISOString() ?? null,
          }))
        );
      } catch (error) {
        return formatError(error);
      }
    }
  );

  server.registerTool(
    "discord_delete_invite",
    {
      title: "Delete Invite",
      description: "Delete/revoke an invite by its code.",
      inputSchema: {
        code: z.string().describe("The invite code to delete"),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async ({ code }) => {
      try {
        const client = await getDiscordClient();
        const invite = await client.fetchInvite(code);
        await invite.delete();
        return successResponse({ success: true, deletedCode: code });
      } catch (error) {
        return formatError(error);
      }
    }
  );
}
