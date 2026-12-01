import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { OverwriteType, PermissionsBitField } from "discord.js";
import type { ToolContext } from "./context.ts";

const permission = z.enum(
  Object.keys(PermissionsBitField.Flags) as [
    keyof typeof PermissionsBitField.Flags,
    ...(keyof typeof PermissionsBitField.Flags)[],
  ]
);
const permissions = z.array(permission).default([]);

export function registerPermissionTools(
  server: McpServer,
  { getDiscordClient, successResponse, formatError }: ToolContext
): void {
  server.registerTool(
    "discord_get_channel_permissions",
    {
      title: "Get Channel Permissions",
      description: "List a channel's permission overrides for roles and members.",
      inputSchema: { channelId: z.string().describe("Channel ID") },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ channelId }) => {
      try {
        const client = await getDiscordClient();
        const channel = await client.channels.fetch(channelId);
        if (!channel || !("permissionOverwrites" in channel))
          return formatError("Channel not found or has no permission overrides");
        return successResponse(
          channel.permissionOverwrites.cache.map((o) => ({
            id: o.id,
            type: o.type === OverwriteType.Role ? "role" : "member",
            allow: o.allow.toArray(),
            deny: o.deny.toArray(),
          }))
        );
      } catch (error) {
        return formatError(error);
      }
    }
  );

  server.registerTool(
    "discord_set_channel_permissions",
    {
      title: "Set Channel Permissions",
      description:
        "Change what a role or member can do in a channel. Permissions you don't list stay as they are. The @everyone role's ID is the guild ID.",
      inputSchema: {
        channelId: z.string().describe("Channel ID"),
        targetId: z.string().describe("Role or user ID"),
        targetType: z.enum(["role", "member"]).describe("Whether targetId is a role or a member"),
        allow: permissions.describe("Permissions to allow"),
        deny: permissions.describe("Permissions to deny"),
        clear: permissions.describe("Permissions to set back to neutral"),
        reason: z.string().max(512).optional().describe("Reason shown in the audit log"),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ channelId, targetId, targetType, allow, deny, clear, reason }) => {
      try {
        const client = await getDiscordClient();
        const listed = [...allow, ...deny, ...clear];
        if (listed.length === 0)
          return formatError("List at least one permission in allow, deny or clear");
        if (new Set(listed).size !== listed.length)
          return formatError("Each permission can only be listed once");
        const channel = await client.channels.fetch(channelId);
        if (!channel || !("permissionOverwrites" in channel))
          return formatError("Channel not found or has no permission overrides");
        const changes = Object.fromEntries([
          ...allow.map((p) => [p, true]),
          ...deny.map((p) => [p, false]),
          ...clear.map((p) => [p, null]),
        ]);
        await channel.permissionOverwrites.edit(targetId, changes, {
          type: targetType === "role" ? OverwriteType.Role : OverwriteType.Member,
          reason,
        });
        return successResponse({ success: true, channelId, targetId });
      } catch (error) {
        return formatError(error);
      }
    }
  );
}
