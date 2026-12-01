import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { ToolContext } from "./context.ts";

export function registerMemberTools(
  server: McpServer,
  { getDiscordClient, successResponse, formatError }: ToolContext
): void {
  server.registerTool(
    "discord_get_user",
    {
      title: "Get User",
      description: "Get information about a Discord user by their ID.",
      inputSchema: {
        userId: z.string().describe("Discord user ID"),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ userId }) => {
      try {
        const client = await getDiscordClient();
        const user = await client.users.fetch(userId);
        return successResponse({
          id: user.id,
          username: user.username,
          displayName: user.displayName,
          avatar: user.avatarURL(),
          bot: user.bot,
          createdAt: user.createdAt.toISOString(),
        });
      } catch (error) {
        return formatError(error);
      }
    }
  );

  server.registerTool(
    "discord_get_member",
    {
      title: "Get Member",
      description:
        "Get guild-specific information about a member (nickname, roles, join date, etc.).",
      inputSchema: {
        guildId: z.string().describe("Guild ID"),
        userId: z.string().describe("User ID"),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ guildId, userId }) => {
      try {
        const client = await getDiscordClient();
        const guild = await client.guilds.fetch(guildId);
        const member = await guild.members.fetch(userId);
        return successResponse({
          id: member.id,
          username: member.user.username,
          displayName: member.displayName,
          nickname: member.nickname,
          avatar: member.displayAvatarURL(),
          joinedAt: member.joinedAt?.toISOString() ?? null,
          roles: member.roles.cache.map((r) => ({ id: r.id, name: r.name, color: r.hexColor })),
          permissions: member.permissions.toArray(),
          communicationDisabledUntil: member.communicationDisabledUntil?.toISOString() ?? null,
        });
      } catch (error) {
        return formatError(error);
      }
    }
  );

  server.registerTool(
    "discord_get_members",
    {
      title: "Get Members",
      description: "Search or list members of a guild. Use query to search by username/nickname.",
      inputSchema: {
        guildId: z.string().describe("Guild ID"),
        limit: z
          .number()
          .int()
          .min(1)
          .max(1000)
          .default(100)
          .describe("Max members to return (default 100)"),
        query: z.string().optional().describe("Search string to filter by username/nickname"),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ guildId, limit, query }) => {
      try {
        const client = await getDiscordClient();
        const guild = await client.guilds.fetch(guildId);

        const options: Record<string, unknown> = { limit };
        if (query) options.query = query;

        const members = await guild.members.fetch(options);
        return successResponse(
          members.map((m) => ({
            id: m.id,
            username: m.user.username,
            displayName: m.displayName,
            nickname: m.nickname,
            bot: m.user.bot,
            joinedAt: m.joinedAt?.toISOString() ?? null,
          }))
        );
      } catch (error) {
        return formatError(error);
      }
    }
  );

  server.registerTool(
    "discord_ban_member",
    {
      title: "Ban Member",
      description: "Ban a member from a guild. Optionally delete their recent messages.",
      inputSchema: {
        guildId: z.string().describe("Guild ID"),
        userId: z.string().describe("User ID to ban"),
        reason: z.string().optional().describe("Reason for the ban"),
        deleteMessageSeconds: z
          .number()
          .int()
          .min(0)
          .max(604800)
          .optional()
          .describe("Delete messages from the past N seconds (max 604800 = 7 days)"),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async ({ guildId, userId, reason, deleteMessageSeconds }) => {
      try {
        const client = await getDiscordClient();
        const guild = await client.guilds.fetch(guildId);
        const options: Record<string, unknown> = {};
        if (reason) options.reason = reason;
        if (deleteMessageSeconds) options.deleteMessageSeconds = deleteMessageSeconds;
        await guild.members.ban(userId, options);
        return successResponse({ success: true, bannedUserId: userId });
      } catch (error) {
        return formatError(error);
      }
    }
  );

  server.registerTool(
    "discord_kick_member",
    {
      title: "Kick Member",
      description: "Kick a member from a guild.",
      inputSchema: {
        guildId: z.string().describe("Guild ID"),
        userId: z.string().describe("User ID to kick"),
        reason: z.string().optional().describe("Reason for the kick"),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async ({ guildId, userId, reason }) => {
      try {
        const client = await getDiscordClient();
        const guild = await client.guilds.fetch(guildId);
        const member = await guild.members.fetch(userId);
        await member.kick(reason);
        return successResponse({ success: true, kickedUserId: userId });
      } catch (error) {
        return formatError(error);
      }
    }
  );

  server.registerTool(
    "discord_timeout_member",
    {
      title: "Timeout Member",
      description:
        "Timeout (mute) a member for a duration. Set durationMs to null to remove an active timeout.",
      inputSchema: {
        guildId: z.string().describe("Guild ID"),
        userId: z.string().describe("User ID to timeout"),
        durationMs: z
          .number()
          .int()
          .nullable()
          .describe("Timeout duration in milliseconds (null to remove timeout)"),
        reason: z.string().optional().describe("Reason for the timeout"),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ guildId, userId, durationMs, reason }) => {
      try {
        const client = await getDiscordClient();
        const guild = await client.guilds.fetch(guildId);
        const member = await guild.members.fetch(userId);
        await member.timeout(durationMs, reason ?? undefined);
        return successResponse({
          success: true,
          userId,
          timeoutUntil: durationMs ? new Date(Date.now() + durationMs).toISOString() : null,
        });
      } catch (error) {
        return formatError(error);
      }
    }
  );

  server.registerTool(
    "discord_add_role",
    {
      title: "Add Role",
      description: "Add a role to a guild member.",
      inputSchema: {
        guildId: z.string().describe("Guild ID"),
        userId: z.string().describe("User ID"),
        roleId: z.string().describe("Role ID to add"),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ guildId, userId, roleId }) => {
      try {
        const client = await getDiscordClient();
        const guild = await client.guilds.fetch(guildId);
        const member = await guild.members.fetch(userId);
        await member.roles.add(roleId);
        return successResponse({ success: true, userId, addedRoleId: roleId });
      } catch (error) {
        return formatError(error);
      }
    }
  );

  server.registerTool(
    "discord_remove_role",
    {
      title: "Remove Role",
      description: "Remove a role from a guild member.",
      inputSchema: {
        guildId: z.string().describe("Guild ID"),
        userId: z.string().describe("User ID"),
        roleId: z.string().describe("Role ID to remove"),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ guildId, userId, roleId }) => {
      try {
        const client = await getDiscordClient();
        const guild = await client.guilds.fetch(guildId);
        const member = await guild.members.fetch(userId);
        await member.roles.remove(roleId);
        return successResponse({ success: true, userId, removedRoleId: roleId });
      } catch (error) {
        return formatError(error);
      }
    }
  );
}
