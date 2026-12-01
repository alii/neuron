import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { ToolContext } from "./context.ts";
import type { DiscordEvent } from "../events/buffer.ts";

function matchesFilter(
  event: DiscordEvent,
  channelId: string | undefined,
  guildId: string | undefined,
  eventTypes: string[] | undefined,
  includeBotMessages: boolean
): boolean {
  // filter by event type
  if (eventTypes && eventTypes.length > 0 && !eventTypes.includes(event.type)) return false;

  // filter by channel
  if (channelId && event.channelId !== channelId) return false;

  // filter by guild
  if (guildId && event.guildId !== guildId) return false;

  // filter bot messages (but always include reactions and non-message events)
  if (
    !includeBotMessages &&
    (event.type === "message_create" || event.type === "message_update") &&
    (event.author as any)?.bot
  ) {
    return false;
  }

  return true;
}

export function registerWaitTools(
  server: McpServer,
  { getDiscordClient, successResponse, formatError, events }: ToolContext
): void {
  server.registerTool(
    "discord_wait_for_events",
    {
      title: "Wait for Events",
      description:
        "Wait for Discord events, returning everything that happened since the last call. " +
        "On first call after the Discord bot connects, returns any events already buffered. " +
        "If no buffered events match, blocks until new events arrive or timeout. " +
        "Events are NEVER lost between calls -- they queue up while you're processing. " +
        "Supports: message_create, message_update, message_delete, reaction_add, reaction_remove, member_join, member_leave, thread_create. " +
        "Bot messages are excluded by default, but reactions (including on bot's own messages) are always included.",
      inputSchema: {
        channelId: z
          .string()
          .optional()
          .describe("Only return events in this channel (omit for all channels)"),
        guildId: z
          .string()
          .optional()
          .describe("Only return events in this guild (omit for all guilds)"),
        eventTypes: z
          .array(
            z.enum([
              "message_create",
              "message_update",
              "message_delete",
              "reaction_add",
              "reaction_remove",
              "member_join",
              "member_leave",
              "thread_create",
            ])
          )
          .optional()
          .describe("Event types to listen for (omit for all)"),
        timeoutSeconds: z
          .number()
          .int()
          .min(1)
          .max(86400)
          .optional()
          .describe(
            "How long to wait for new events if buffer is empty (1-86400, i.e. up to 24h; omit to wait indefinitely)"
          ),
        includeBotMessages: z
          .boolean()
          .default(true)
          .describe(
            "Include messages from bots (default true). Set to false to filter out bot messages."
          ),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async ({ channelId, guildId, eventTypes, timeoutSeconds, includeBotMessages }, { signal }) => {
      try {
        // Make sure the bot is connected, or no events would come.
        await getDiscordClient();
        const result = await events.wait({
          matches: (event) =>
            matchesFilter(event, channelId, guildId, eventTypes, includeBotMessages),
          timeoutMs: timeoutSeconds === undefined ? undefined : timeoutSeconds * 1000,
          signal,
        });
        // Nobody is listening for the answer, so leave events for the next call.
        if (signal.aborted) return { content: [] };
        return successResponse({ ...result, eventCount: result.events.length });
      } catch (error) {
        return formatError(error);
      }
    }
  );
}
