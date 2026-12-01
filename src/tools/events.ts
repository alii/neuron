import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  GuildScheduledEventEntityType,
  GuildScheduledEventPrivacyLevel,
  GuildScheduledEventStatus,
} from "discord.js";
import type { ToolContext } from "./context.ts";

export function registerEventTools(
  server: McpServer,
  { getDiscordClient, successResponse, formatError }: ToolContext
): void {
  server.registerTool(
    "discord_create_event",
    {
      title: "Create Scheduled Event",
      description:
        "Create a scheduled event in a guild. entityType: 1=stage, 2=voice, 3=external. For voice/stage provide channelId, for external provide location.",
      inputSchema: {
        guildId: z.string().describe("Guild ID"),
        name: z.string().max(100).describe("Event name"),
        startTime: z.string().describe("ISO8601 start time"),
        endTime: z.string().optional().describe("ISO8601 end time (required for external events)"),
        entityType: z
          .number()
          .int()
          .min(1)
          .max(3)
          .describe("Entity type: 1=stage, 2=voice, 3=external"),
        channelId: z
          .string()
          .optional()
          .describe("Voice/stage channel ID (required for type 1 or 2)"),
        location: z
          .string()
          .optional()
          .describe("Location string (required for type 3 = external)"),
        description: z.string().max(1000).optional().describe("Event description"),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async ({ guildId, name, startTime, endTime, entityType, channelId, location, description }) => {
      try {
        const client = await getDiscordClient();
        const guild = await client.guilds.fetch(guildId);

        const options: Record<string, unknown> = {
          name,
          scheduledStartTime: new Date(startTime),
          privacyLevel: GuildScheduledEventPrivacyLevel.GuildOnly,
          entityType: entityType as GuildScheduledEventEntityType,
        };

        if (endTime) options.scheduledEndTime = new Date(endTime);
        if (channelId) options.channel = channelId;
        if (location) options.entityMetadata = { location };
        if (description) options.description = description;

        const event = await guild.scheduledEvents.create(options as any);
        return successResponse({
          id: event.id,
          name: event.name,
          startTime: event.scheduledStartAt?.toISOString(),
          endTime: event.scheduledEndAt?.toISOString() ?? null,
          url: event.url,
        });
      } catch (error) {
        return formatError(error);
      }
    }
  );

  server.registerTool(
    "discord_get_events",
    {
      title: "Get Scheduled Events",
      description: "List all scheduled events in a guild.",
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
        const events = await guild.scheduledEvents.fetch();
        return successResponse(
          events.map((e) => ({
            id: e.id,
            name: e.name,
            description: e.description,
            startTime: e.scheduledStartAt?.toISOString(),
            endTime: e.scheduledEndAt?.toISOString() ?? null,
            status: e.status,
            entityType: e.entityType,
            channelId: e.channelId,
            location: e.entityMetadata?.location ?? null,
            userCount: e.userCount,
            url: e.url,
          }))
        );
      } catch (error) {
        return formatError(error);
      }
    }
  );

  server.registerTool(
    "discord_delete_event",
    {
      title: "Delete Scheduled Event",
      description: "Delete a scheduled event from a guild.",
      inputSchema: {
        guildId: z.string().describe("Guild ID"),
        eventId: z.string().describe("Scheduled event ID to delete"),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async ({ guildId, eventId }) => {
      try {
        const client = await getDiscordClient();
        const guild = await client.guilds.fetch(guildId);
        const event = await guild.scheduledEvents.fetch(eventId);
        await event.delete();
        return successResponse({ success: true, deletedEventId: eventId });
      } catch (error) {
        return formatError(error);
      }
    }
  );

  server.registerTool(
    "discord_edit_event",
    {
      title: "Edit Scheduled Event",
      description:
        "Edit a scheduled event, or start, end or cancel it. Only the fields you pass are changed.",
      inputSchema: {
        guildId: z.string().describe("Guild ID"),
        eventId: z.string().describe("Scheduled event ID"),
        name: z.string().max(100).optional().describe("New name"),
        description: z.string().max(1000).optional().describe("New description"),
        startTime: z.string().optional().describe("New ISO8601 start time"),
        endTime: z.string().optional().describe("New ISO8601 end time"),
        location: z.string().max(100).optional().describe("New location (external events only)"),
        status: z
          .enum(["active", "completed", "canceled"])
          .optional()
          .describe("active starts it, completed ends it, canceled cancels it"),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ guildId, eventId, name, description, startTime, endTime, location, status }) => {
      try {
        const client = await getDiscordClient();
        const guild = await client.guilds.fetch(guildId);
        const statuses = {
          active: GuildScheduledEventStatus.Active,
          completed: GuildScheduledEventStatus.Completed,
          canceled: GuildScheduledEventStatus.Canceled,
        } as const;
        const options: Record<string, unknown> = {};
        if (name !== undefined) options.name = name;
        if (description !== undefined) options.description = description;
        if (startTime) options.scheduledStartTime = new Date(startTime);
        if (endTime) options.scheduledEndTime = new Date(endTime);
        if (location !== undefined) options.entityMetadata = { location };
        if (status) options.status = statuses[status];
        if (Object.keys(options).length === 0)
          return formatError("Give at least one field to change");
        const event = await guild.scheduledEvents.edit(eventId, options as any);
        return successResponse({
          id: event.id,
          name: event.name,
          status: event.status,
          url: event.url,
        });
      } catch (error) {
        return formatError(error);
      }
    }
  );
}
