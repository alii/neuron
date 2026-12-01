import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { ChannelType, type Message } from "discord.js";
import type { ToolContext } from "./context.ts";
import { embedSchema } from "../mcp/schemas.ts";

function serializeMessage(m: Message) {
  return {
    id: m.id,
    author: { id: m.author.id, username: m.author.username, bot: m.author.bot },
    content: m.content,
    embeds: m.embeds.length > 0 ? m.embeds.map((e) => e.toJSON()) : undefined,
    attachments:
      m.attachments.size > 0
        ? m.attachments.map((a) => ({ name: a.name, url: a.url, size: a.size }))
        : undefined,
    timestamp: m.createdAt.toISOString(),
    editedAt: m.editedAt?.toISOString() ?? null,
    replyTo: m.reference?.messageId ?? null,
    pinned: m.pinned,
    url: m.url,
  };
}

export function registerMessageTools(
  server: McpServer,
  { getDiscordClient, successResponse, formatError }: ToolContext
): void {
  server.registerTool(
    "discord_send_message",
    {
      title: "Send Message",
      description: "Send a message to a Discord channel. Supports markdown, embeds, and replies.",
      inputSchema: {
        channelId: z.string().describe("Discord channel ID to send to"),
        content: z.string().max(2000).describe("Message content (markdown supported)"),
        embeds: z.array(embedSchema).optional().describe("Optional array of embed objects"),
        replyToMessageId: z.string().optional().describe("Message ID to reply to"),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async ({ channelId, content, embeds, replyToMessageId }) => {
      try {
        const client = await getDiscordClient();
        const channel = (await client.channels.fetch(channelId)) as any;
        if (!channel?.isTextBased())
          return formatError("Channel not found or is not a text channel");

        const options: Record<string, unknown> = { content };
        if (embeds) options.embeds = embeds;
        if (replyToMessageId) options.reply = { messageReference: replyToMessageId };

        const msg = await channel.send(options);
        return successResponse({ messageId: msg.id, url: msg.url });
      } catch (error) {
        return formatError(error);
      }
    }
  );

  server.registerTool(
    "discord_edit_message",
    {
      title: "Edit Message",
      description: "Edit a message sent by the bot. Can update content and/or embeds.",
      inputSchema: {
        channelId: z.string().describe("Channel ID containing the message"),
        messageId: z.string().describe("Message ID to edit"),
        content: z.string().max(2000).optional().describe("New message content"),
        embeds: z.array(embedSchema).optional().describe("New embeds (replaces existing)"),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ channelId, messageId, content, embeds }) => {
      try {
        const client = await getDiscordClient();
        const channel = (await client.channels.fetch(channelId)) as any;
        if (!channel?.isTextBased())
          return formatError("Channel not found or is not a text channel");

        const message = await channel.messages.fetch(messageId);
        const options: Record<string, unknown> = {};
        if (content !== undefined) options.content = content;
        if (embeds !== undefined) options.embeds = embeds;

        const edited = await message.edit(options);
        return successResponse({ messageId: edited.id, url: edited.url });
      } catch (error) {
        return formatError(error);
      }
    }
  );

  server.registerTool(
    "discord_delete_message",
    {
      title: "Delete Message",
      description:
        "Delete a message from a channel. Requires MANAGE_MESSAGES permission to delete others' messages.",
      inputSchema: {
        channelId: z.string().describe("Channel ID containing the message"),
        messageId: z.string().describe("Message ID to delete"),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async ({ channelId, messageId }) => {
      try {
        const client = await getDiscordClient();
        const channel = (await client.channels.fetch(channelId)) as any;
        if (!channel?.isTextBased())
          return formatError("Channel not found or is not a text channel");
        const message = await channel.messages.fetch(messageId);
        await message.delete();
        return successResponse({ success: true, deletedMessageId: messageId });
      } catch (error) {
        return formatError(error);
      }
    }
  );

  server.registerTool(
    "discord_get_messages",
    {
      title: "Get Messages",
      description:
        "Fetch messages from a channel. Returns messages in reverse chronological order.",
      inputSchema: {
        channelId: z.string().describe("Channel ID to fetch messages from"),
        limit: z
          .number()
          .int()
          .min(1)
          .max(100)
          .default(50)
          .describe("Number of messages (1-100, default 50)"),
        before: z.string().optional().describe("Fetch messages before this message ID"),
        after: z.string().optional().describe("Fetch messages after this message ID"),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ channelId, limit, before, after }) => {
      try {
        const client = await getDiscordClient();
        const channel = (await client.channels.fetch(channelId)) as any;
        if (!channel?.isTextBased())
          return formatError("Channel not found or is not a text channel");

        const options: Record<string, unknown> = { limit };
        if (before) options.before = before;
        if (after) options.after = after;

        const messages = await channel.messages.fetch(options);
        return successResponse(messages.map(serializeMessage));
      } catch (error) {
        return formatError(error);
      }
    }
  );

  server.registerTool(
    "discord_get_message",
    {
      title: "Get Message",
      description: "Fetch a single message by ID with full details.",
      inputSchema: {
        channelId: z.string().describe("Channel ID containing the message"),
        messageId: z.string().describe("Message ID to fetch"),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ channelId, messageId }) => {
      try {
        const client = await getDiscordClient();
        const channel = (await client.channels.fetch(channelId)) as any;
        if (!channel?.isTextBased())
          return formatError("Channel not found or is not a text channel");
        const message = await channel.messages.fetch(messageId);
        return successResponse(serializeMessage(message));
      } catch (error) {
        return formatError(error);
      }
    }
  );

  server.registerTool(
    "discord_pin_message",
    {
      title: "Pin Message",
      description: "Pin a message in a channel.",
      inputSchema: {
        channelId: z.string().describe("Channel ID containing the message"),
        messageId: z.string().describe("Message ID to pin"),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ channelId, messageId }) => {
      try {
        const client = await getDiscordClient();
        const channel = (await client.channels.fetch(channelId)) as any;
        if (!channel?.isTextBased())
          return formatError("Channel not found or is not a text channel");
        const message = await channel.messages.fetch(messageId);
        await message.pin();
        return successResponse({ success: true, pinnedMessageId: messageId });
      } catch (error) {
        return formatError(error);
      }
    }
  );

  server.registerTool(
    "discord_unpin_message",
    {
      title: "Unpin Message",
      description: "Unpin a message from a channel.",
      inputSchema: {
        channelId: z.string().describe("Channel ID containing the message"),
        messageId: z.string().describe("Message ID to unpin"),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ channelId, messageId }) => {
      try {
        const client = await getDiscordClient();
        const channel = (await client.channels.fetch(channelId)) as any;
        if (!channel?.isTextBased())
          return formatError("Channel not found or is not a text channel");
        const message = await channel.messages.fetch(messageId);
        await message.unpin();
        return successResponse({ success: true, unpinnedMessageId: messageId });
      } catch (error) {
        return formatError(error);
      }
    }
  );

  server.registerTool(
    "discord_get_pinned_messages",
    {
      title: "Get Pinned Messages",
      description: "Get all pinned messages in a channel.",
      inputSchema: {
        channelId: z.string().describe("Channel ID to get pinned messages from"),
      },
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
        const channel = (await client.channels.fetch(channelId)) as any;
        if (!channel?.isTextBased())
          return formatError("Channel not found or is not a text channel");
        const pinned: Message[] = [];
        let before: Date | undefined;
        while (true) {
          const page = await channel.messages.fetchPins({ before });
          for (const pin of page.items) pinned.push(pin.message);
          before = page.items.at(-1)?.pinnedAt;
          if (!page.hasMore || !before) break;
        }
        return successResponse(pinned.map(serializeMessage));
      } catch (error) {
        return formatError(error);
      }
    }
  );

  server.registerTool(
    "discord_bulk_delete_messages",
    {
      title: "Bulk Delete Messages",
      description:
        "Delete multiple recent messages from a channel at once (2-100 messages). Messages must be less than 14 days old.",
      inputSchema: {
        channelId: z.string().describe("Channel ID to bulk delete from"),
        count: z
          .number()
          .int()
          .min(2)
          .max(100)
          .describe("Number of recent messages to delete (2-100)"),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async ({ channelId, count }) => {
      try {
        const client = await getDiscordClient();
        const channel = (await client.channels.fetch(channelId)) as any;
        if (!channel?.isTextBased())
          return formatError("Channel not found or is not a text channel");
        if (!("bulkDelete" in channel))
          return formatError("This channel type does not support bulk delete");

        const deleted = await (channel as any).bulkDelete(count, true);
        return successResponse({ deletedCount: deleted.size });
      } catch (error) {
        return formatError(error);
      }
    }
  );

  server.registerTool(
    "discord_send_dm",
    {
      title: "Send DM",
      description:
        "Send a direct message to a user. It fails if the user doesn't accept DMs from the bot.",
      inputSchema: {
        userId: z.string().describe("User ID"),
        content: z.string().min(1).max(2000).describe("Message content (markdown supported)"),
        embeds: z.array(embedSchema).optional().describe("Optional array of embed objects"),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async ({ userId, content, embeds }) => {
      try {
        const client = await getDiscordClient();
        const user = await client.users.fetch(userId);
        const msg = await user.send({ content, embeds });
        return successResponse({ messageId: msg.id, channelId: msg.channelId, url: msg.url });
      } catch (error) {
        return formatError(error);
      }
    }
  );

  server.registerTool(
    "discord_send_typing",
    {
      title: "Send Typing",
      description:
        "Show the bot as typing in a channel for about 10 seconds, or until it sends a message.",
      inputSchema: { channelId: z.string().describe("Channel ID") },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ channelId }) => {
      try {
        const client = await getDiscordClient();
        const channel = await client.channels.fetch(channelId);
        if (!channel?.isSendable())
          return formatError("Channel not found or the bot can't send messages there");
        await channel.sendTyping();
        return successResponse({ success: true });
      } catch (error) {
        return formatError(error);
      }
    }
  );

  server.registerTool(
    "discord_crosspost_message",
    {
      title: "Crosspost Message",
      description:
        "Publish a message from an announcement channel to every server that follows it.",
      inputSchema: {
        channelId: z.string().describe("Channel ID"),
        messageId: z.string().describe("Message ID"),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async ({ channelId, messageId }) => {
      try {
        const client = await getDiscordClient();
        const channel = await client.channels.fetch(channelId);
        if (channel?.type !== ChannelType.GuildAnnouncement)
          return formatError("Channel not found or is not an announcement channel");
        await channel.messages.crosspost(messageId);
        return successResponse({ success: true, crosspostedMessageId: messageId });
      } catch (error) {
        return formatError(error);
      }
    }
  );
}
