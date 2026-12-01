import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { acceptsTasks, taskStarted } from '../mcp/tasks-extension.ts';
import type { ToolContext } from './context.ts';
import type { DiscordEvent, WaitResult } from '../events/buffer.ts';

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
    (event.type === 'message_create' || event.type === 'message_update') &&
    (event.author as any)?.bot
  ) {
    return false;
  }

  return true;
}

export function registerWaitTools(
  server: McpServer,
  { plainResponse, formatError, events, tasks }: ToolContext
): void {
  server.registerTool(
    'discord_wait_for_events',
    {
      title: 'Wait for Events',
      description:
        'Wait for Discord events, returning everything that happened since the last call. ' +
        'On first call after the Discord bot connects, returns any events already buffered. ' +
        'If no buffered events match, waits until new events arrive or timeout. ' +
        'Clients that support tasks get one that finishes with the next events, so call this again after each. ' +
        "Events are NEVER lost between calls -- they queue up while you're processing. " +
        'Supports: message_create, message_update, message_delete, reaction_add, reaction_remove, member_join, member_leave, thread_create. ' +
        "Bot messages are excluded by default, but reactions (including on bot's own messages) are always included.",
      inputSchema: z.object({
        channelId: z
          .string()
          .optional()
          .describe('Only return events in this channel (omit for all channels)'),
        guildId: z
          .string()
          .optional()
          .describe('Only return events in this guild (omit for all guilds)'),
        eventTypes: z
          .array(
            z.enum([
              'message_create',
              'message_update',
              'message_delete',
              'reaction_add',
              'reaction_remove',
              'member_join',
              'member_leave',
              'thread_create',
            ])
          )
          .optional()
          .describe('Event types to listen for (omit for all)'),
        timeoutSeconds: z
          .number()
          .int()
          .min(1)
          .max(86400)
          .optional()
          .describe(
            'How long to wait for new events if buffer is empty (1-86400, i.e. up to 24h; omit to wait indefinitely)'
          ),
        includeBotMessages: z
          .boolean()
          .default(true)
          .describe(
            'Include messages from bots (default true). Set to false to filter out bot messages.'
          ),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async ({ channelId, guildId, eventTypes, timeoutSeconds, includeBotMessages }, context) => {
      const run = (signal: AbortSignal) =>
        events.wait({
          matches: (event) =>
            matchesFilter(event, channelId, guildId, eventTypes, includeBotMessages),
          limit:
            timeoutSeconds === undefined
              ? { kind: 'forever' }
              : { kind: 'timeout', ms: timeoutSeconds * 1000 },
          signal,
        });
      const toResult = (result: WaitResult) =>
        plainResponse({ ...result, eventCount: result.events.length });

      try {
        if (acceptsTasks(context)) {
          return taskStarted(
            tasks.start({ run, toResult, onUnread: (result) => events.restore(result.events) })
          );
        }
        return toResult(await run(context.mcpReq.signal));
      } catch (error) {
        return formatError(error);
      }
    }
  );
}
