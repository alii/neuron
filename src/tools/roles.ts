import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { ToolContext } from "./context.ts";

export function registerRoleTools(
  server: McpServer,
  { getDiscordClient, successResponse, formatError }: ToolContext
): void {
  server.registerTool(
    "discord_get_roles",
    {
      title: "Get Roles",
      description: "List all roles in a guild.",
      inputSchema: {
        guildId: z.string().describe("Guild ID"),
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
        const roles = await guild.roles.fetch();
        return successResponse(
          roles.map((r) => ({
            id: r.id,
            name: r.name,
            color: r.hexColor,
            hoist: r.hoist,
            position: r.position,
            mentionable: r.mentionable,
            managed: r.managed,
            memberCount: r.members.size,
            permissions: r.permissions.toArray(),
          }))
        );
      } catch (error) {
        return formatError(error);
      }
    }
  );

  server.registerTool(
    "discord_create_role",
    {
      title: "Create Role",
      description: "Create a new role in a guild.",
      inputSchema: {
        guildId: z.string().describe("Guild ID"),
        name: z.string().max(100).describe("Role name"),
        color: z
          .number()
          .int()
          .optional()
          .describe("Role color as decimal (e.g. 0xFF0000 for red)"),
        hoist: z.boolean().default(false).describe("Display role members separately in sidebar"),
        mentionable: z.boolean().default(false).describe("Allow anyone to @mention this role"),
        permissions: z
          .array(z.string())
          .optional()
          .describe("Array of permission strings (e.g. ['SendMessages', 'ViewChannel'])"),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async ({ guildId, name, color, hoist, mentionable, permissions }) => {
      try {
        const client = await getDiscordClient();
        const guild = await client.guilds.fetch(guildId);
        const options: Record<string, unknown> = { name, hoist, mentionable };
        if (color !== undefined) options.color = color;
        if (permissions) options.permissions = permissions;

        const role = await guild.roles.create(options as any);
        return successResponse({
          id: role.id,
          name: role.name,
          color: role.hexColor,
          position: role.position,
        });
      } catch (error) {
        return formatError(error);
      }
    }
  );

  server.registerTool(
    "discord_edit_role",
    {
      title: "Edit Role",
      description: "Edit an existing role's properties.",
      inputSchema: {
        guildId: z.string().describe("Guild ID"),
        roleId: z.string().describe("Role ID to edit"),
        name: z.string().max(100).optional().describe("New role name"),
        color: z.number().int().optional().describe("New color as decimal"),
        hoist: z.boolean().optional().describe("Display separately in sidebar"),
        mentionable: z.boolean().optional().describe("Allow @mentions"),
        permissions: z.array(z.string()).optional().describe("New permission strings"),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ guildId, roleId, name, color, hoist, mentionable, permissions }) => {
      try {
        const client = await getDiscordClient();
        const guild = await client.guilds.fetch(guildId);
        const role = await guild.roles.fetch(roleId);
        if (!role) return formatError("Role not found");

        const options: Record<string, unknown> = {};
        if (name !== undefined) options.name = name;
        if (color !== undefined) options.color = color;
        if (hoist !== undefined) options.hoist = hoist;
        if (mentionable !== undefined) options.mentionable = mentionable;
        if (permissions !== undefined) options.permissions = permissions;

        const edited = await role.edit(options as any);
        return successResponse({
          id: edited.id,
          name: edited.name,
          color: edited.hexColor,
        });
      } catch (error) {
        return formatError(error);
      }
    }
  );

  server.registerTool(
    "discord_delete_role",
    {
      title: "Delete Role",
      description: "Delete a role from a guild. This cannot be undone.",
      inputSchema: {
        guildId: z.string().describe("Guild ID"),
        roleId: z.string().describe("Role ID to delete"),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async ({ guildId, roleId }) => {
      try {
        const client = await getDiscordClient();
        const guild = await client.guilds.fetch(guildId);
        const role = await guild.roles.fetch(roleId);
        if (!role) return formatError("Role not found");
        await role.delete();
        return successResponse({ success: true, deletedRoleId: roleId });
      } catch (error) {
        return formatError(error);
      }
    }
  );
}
