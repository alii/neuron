import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { AuditLogEvent } from "discord.js";
import type { ToolContext } from "./context.ts";

const auditLogEvents = Object.keys(AuditLogEvent).filter((key) => Number.isNaN(Number(key)));

export function registerModerationTools(
  server: McpServer,
  { getDiscordClient, successResponse, formatError }: ToolContext
): void {
  server.registerTool(
    "discord_get_bans",
    {
      title: "Get Bans",
      description: "List banned users in a guild.",
      inputSchema: {
        guildId: z.string().describe("Guild ID"),
        limit: z.number().int().min(1).max(1000).default(100).describe("Max bans to return"),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ guildId, limit }) => {
      try {
        const client = await getDiscordClient();
        const guild = await client.guilds.fetch(guildId);
        const bans = await guild.bans.fetch({ limit });
        return successResponse(
          bans.map((b) => ({
            userId: b.user.id,
            username: b.user.username,
            reason: b.reason ?? null,
          }))
        );
      } catch (error) {
        return formatError(error);
      }
    }
  );

  server.registerTool(
    "discord_unban_member",
    {
      title: "Unban Member",
      description: "Lift a user's ban.",
      inputSchema: {
        guildId: z.string().describe("Guild ID"),
        userId: z.string().describe("User ID"),
        reason: z.string().max(512).optional().describe("Reason shown in the audit log"),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ guildId, userId, reason }) => {
      try {
        const client = await getDiscordClient();
        const guild = await client.guilds.fetch(guildId);
        await guild.bans.remove(userId, reason);
        return successResponse({ success: true, unbannedUserId: userId });
      } catch (error) {
        return formatError(error);
      }
    }
  );

  server.registerTool(
    "discord_edit_member",
    {
      title: "Edit Member",
      description:
        "Change a member's nickname, or move them between voice channels. Only the fields you pass are changed.",
      inputSchema: {
        guildId: z.string().describe("Guild ID"),
        userId: z.string().describe("User ID"),
        nickname: z.string().max(32).nullable().optional().describe("New nickname (null to reset)"),
        voiceChannelId: z
          .string()
          .nullable()
          .optional()
          .describe("Voice channel to move them to (null to disconnect them)"),
        reason: z.string().max(512).optional().describe("Reason shown in the audit log"),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ guildId, userId, nickname, voiceChannelId, reason }) => {
      try {
        const client = await getDiscordClient();
        if (nickname === undefined && voiceChannelId === undefined)
          return formatError("Give a nickname or a voiceChannelId to change");
        const guild = await client.guilds.fetch(guildId);
        const options = {
          ...(nickname !== undefined && { nick: nickname }),
          ...(voiceChannelId !== undefined && { channel: voiceChannelId }),
          reason,
        };
        await guild.members.edit(userId, options);
        return successResponse({ success: true, userId });
      } catch (error) {
        return formatError(error);
      }
    }
  );

  server.registerTool(
    "discord_get_audit_log",
    {
      title: "Get Audit Log",
      description:
        "See who did what in a guild, newest first. Needs the View Audit Log permission.",
      inputSchema: {
        guildId: z.string().describe("Guild ID"),
        userId: z.string().optional().describe("Only actions by this user"),
        action: z
          .string()
          .refine((name) => auditLogEvents.includes(name), {
            message: `Must be one of: ${auditLogEvents.join(", ")}`,
          })
          .optional()
          .describe("Only this kind of action, like MemberBanAdd, ChannelDelete or MessageDelete"),
        limit: z.number().int().min(1).max(100).default(50).describe("Max entries to return"),
        before: z.string().optional().describe("Only entries older than this entry ID"),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ guildId, userId, action, limit, before }) => {
      try {
        const client = await getDiscordClient();
        const guild = await client.guilds.fetch(guildId);
        const type = action ? AuditLogEvent[action as keyof typeof AuditLogEvent] : undefined;
        const logs = await guild.fetchAuditLogs({ limit, user: userId, type, before });
        return successResponse(
          logs.entries.map((e) => ({
            id: e.id,
            action: AuditLogEvent[e.action],
            executorId: e.executorId,
            targetId: e.targetId,
            reason: e.reason,
            changes: e.changes,
            createdAt: e.createdAt.toISOString(),
          }))
        );
      } catch (error) {
        return formatError(error);
      }
    }
  );
}
