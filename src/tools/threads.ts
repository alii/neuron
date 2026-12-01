import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { ChannelType, type TextChannel, type ThreadChannel } from "discord.js";
import type { ToolContext } from "./context.ts";

export function registerThreadTools(
  server: McpServer,
  { getDiscordClient, successResponse, formatError }: ToolContext
): void {
  server.registerTool(
    "discord_create_thread",
    {
      title: "Create Thread",
      description:
        "Create a new thread in a channel. If messageId is provided, creates a thread from that message. Otherwise creates a standalone thread.",
      inputSchema: {
        channelId: z.string().describe("Channel ID to create the thread in"),
        name: z.string().max(100).describe("Thread name"),
        messageId: z
          .string()
          .optional()
          .describe("Message ID to start the thread from (omit for standalone thread)"),
        type: z.number().int().optional().describe("Thread type: 11=public (default), 12=private"),
        autoArchiveDuration: z
          .number()
          .int()
          .optional()
          .describe("Auto-archive after minutes of inactivity: 60, 1440, 4320, or 10080"),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async ({ channelId, name, messageId, type, autoArchiveDuration }) => {
      try {
        const client = await getDiscordClient();
        const channel = await client.channels.fetch(channelId);
        if (!channel) return formatError("Channel not found");

        const start = async (): Promise<ThreadChannel | undefined> => {
          if (messageId && channel.isTextBased() && "messages" in channel) {
            const message = await (channel as TextChannel).messages.fetch(messageId);
            return message.startThread({ name, autoArchiveDuration: autoArchiveDuration as any });
          }
          if (!("threads" in channel)) return undefined;
          return (channel as TextChannel).threads.create({
            name,
            type: (type as any) ?? ChannelType.PublicThread,
            autoArchiveDuration: autoArchiveDuration as any,
          });
        };
        const thread = await start();
        if (!thread) return formatError("This channel does not support threads");

        return successResponse({
          threadId: thread.id,
          name: thread.name,
          url: `https://discord.com/channels/${thread.guildId}/${thread.id}`,
        });
      } catch (error) {
        return formatError(error);
      }
    }
  );

  server.registerTool(
    "discord_delete_thread",
    {
      title: "Delete Thread",
      description: "Delete a thread. This cannot be undone.",
      inputSchema: {
        threadId: z.string().describe("Thread ID to delete"),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async ({ threadId }) => {
      try {
        const client = await getDiscordClient();
        const thread = await client.channels.fetch(threadId);
        if (!thread?.isThread()) return formatError("Thread not found");
        await thread.delete();
        return successResponse({ success: true, deletedThreadId: threadId });
      } catch (error) {
        return formatError(error);
      }
    }
  );

  server.registerTool(
    "discord_archive_thread",
    {
      title: "Archive Thread",
      description: "Archive a thread, optionally locking it.",
      inputSchema: {
        threadId: z.string().describe("Thread ID to archive"),
        locked: z.boolean().default(false).describe("Whether to also lock the thread"),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ threadId, locked }) => {
      try {
        const client = await getDiscordClient();
        const thread = await client.channels.fetch(threadId);
        if (!thread?.isThread()) return formatError("Thread not found");
        await thread.setArchived(true);
        if (locked) await thread.setLocked(true);
        return successResponse({ success: true, threadId, archived: true, locked });
      } catch (error) {
        return formatError(error);
      }
    }
  );

  server.registerTool(
    "discord_unarchive_thread",
    {
      title: "Unarchive Thread",
      description: "Unarchive a thread to reopen it.",
      inputSchema: {
        threadId: z.string().describe("Thread ID to unarchive"),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ threadId }) => {
      try {
        const client = await getDiscordClient();
        const thread = await client.channels.fetch(threadId);
        if (!thread?.isThread()) return formatError("Thread not found");
        await thread.setArchived(false);
        return successResponse({ success: true, threadId, archived: false });
      } catch (error) {
        return formatError(error);
      }
    }
  );

  server.registerTool(
    "discord_add_thread_member",
    {
      title: "Add Thread Member",
      description: "Add a user to a thread.",
      inputSchema: {
        threadId: z.string().describe("Thread ID"),
        userId: z.string().describe("User ID to add to the thread"),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ threadId, userId }) => {
      try {
        const client = await getDiscordClient();
        const thread = await client.channels.fetch(threadId);
        if (!thread?.isThread()) return formatError("Thread not found");
        await thread.members.add(userId);
        return successResponse({ success: true, threadId, addedUserId: userId });
      } catch (error) {
        return formatError(error);
      }
    }
  );

  server.registerTool(
    "discord_remove_thread_member",
    {
      title: "Remove Thread Member",
      description: "Remove a user from a thread.",
      inputSchema: {
        threadId: z.string().describe("Thread ID"),
        userId: z.string().describe("User ID to remove from the thread"),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ threadId, userId }) => {
      try {
        const client = await getDiscordClient();
        const thread = await client.channels.fetch(threadId);
        if (!thread?.isThread()) return formatError("Thread not found");
        await thread.members.remove(userId);
        return successResponse({ success: true, threadId, removedUserId: userId });
      } catch (error) {
        return formatError(error);
      }
    }
  );

  server.registerTool(
    "discord_get_threads",
    {
      title: "Get Threads",
      description:
        "List a channel's active threads, or its archived public ones. Works for forum channels too.",
      inputSchema: {
        channelId: z.string().describe("Channel ID"),
        archived: z
          .boolean()
          .default(false)
          .describe("List archived threads instead of active ones"),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ channelId, archived }) => {
      try {
        const client = await getDiscordClient();
        const channel = await client.channels.fetch(channelId);
        if (!channel || !("threads" in channel))
          return formatError("Channel not found or does not support threads");
        const { threads } = archived
          ? await channel.threads.fetchArchived()
          : await channel.threads.fetchActive();
        return successResponse(
          threads.map((t) => ({
            id: t.id,
            name: t.name,
            ownerId: t.ownerId,
            archived: t.archived,
            locked: t.locked,
            messageCount: t.messageCount,
            appliedTags: t.appliedTags,
            createdAt: t.createdAt?.toISOString() ?? null,
          }))
        );
      } catch (error) {
        return formatError(error);
      }
    }
  );
}
