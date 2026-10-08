import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { getDiscordClient } from "../discord-client.ts";
import { formatError, successResponse } from "../helpers.ts";
import { drain, addWaiter, type DiscordEvent } from "../event-buffer.ts";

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

export function registerWaitTools(server: McpServer): void {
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
    async ({ channelId, guildId, eventTypes, timeoutSeconds, includeBotMessages }) => {
      try {
        // ensure Discord client is connected (lazy init)
        await getDiscordClient();

        // 1. drain everything buffered so far
        const buffered = drain();
        const matching = buffered.filter((e) =>
          matchesFilter(e, channelId, guildId, eventTypes, includeBotMessages)
        );

        // if we already have events, return them immediately
        if (matching.length > 0) {
          return successResponse({
            events: matching,
            eventCount: matching.length,
            fromBuffer: true,
            timedOut: false,
          });
        }

        // 2. nothing buffered -- wait for the next matching event
        return await new Promise<{ content: { type: "text"; text: string }[] }>((resolve) => {
          const collected: DiscordEvent[] = [];

          const timer =
            timeoutSeconds === undefined
              ? undefined
              : setTimeout(() => {
                  removeWaiter();
                  resolve(
                    successResponse({
                      events: collected,
                      eventCount: collected.length,
                      fromBuffer: false,
                      timedOut: true,
                    })
                  );
                }, timeoutSeconds * 1000);

          const removeWaiter = addWaiter((event) => {
            if (!matchesFilter(event, channelId, guildId, eventTypes, includeBotMessages)) return;
            collected.push(event);

            // batch: wait a short moment for more events to arrive together
            // (e.g. someone sends 3 messages quickly)
            setTimeout(() => {
              if (collected.length > 0) {
                clearTimeout(timer);
                removeWaiter();
                // also drain anything else that came in during the batch window
                const extra = drain().filter((e) =>
                  matchesFilter(e, channelId, guildId, eventTypes, includeBotMessages)
                );
                // dedupe by a simple check (events in collected are also in buffer)
                const seen = new Set(
                  collected.map(
                    (e) =>
                      `${e.type}:${e.timestamp}:${(e as any).messageId ?? (e as any).threadId ?? ""}`
                  )
                );
                const deduped = [
                  ...collected,
                  ...extra.filter((e) => {
                    const key = `${e.type}:${e.timestamp}:${(e as any).messageId ?? (e as any).threadId ?? ""}`;
                    if (seen.has(key)) return false;
                    seen.add(key);
                    return true;
                  }),
                ];
                resolve(
                  successResponse({
                    events: deduped,
                    eventCount: deduped.length,
                    fromBuffer: false,
                    timedOut: false,
                  })
                );
              }
            }, 500);
          });
        });
      } catch (error) {
        return formatError(error);
      }
    }
  );
}
