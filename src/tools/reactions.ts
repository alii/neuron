import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { ToolContext } from "./context.ts";
import type { TextBasedChannel } from "discord.js";

export function registerReactionTools(
  server: McpServer,
  { getDiscordClient, successResponse, formatError }: ToolContext
): void {
  server.registerTool(
    "discord_add_reaction",
    {
      title: "Add Reaction",
      description:
        "Add a reaction emoji to a message. Use Unicode emoji (e.g. '👍' or 'thumbsup') or a custom emoji ID.",
      inputSchema: {
        channelId: z.string().describe("Channel ID containing the message"),
        messageId: z.string().describe("Message ID to react to"),
        emoji: z.string().describe("Emoji to react with (Unicode emoji or custom emoji ID)"),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ channelId, messageId, emoji }) => {
      try {
        const client = await getDiscordClient();
        const channel = (await client.channels.fetch(channelId)) as TextBasedChannel;
        if (!channel?.isTextBased())
          return formatError("Channel not found or is not a text channel");
        const message = await channel.messages.fetch(messageId);
        await message.react(emoji);
        return successResponse({ success: true });
      } catch (error) {
        return formatError(error);
      }
    }
  );

  server.registerTool(
    "discord_remove_reaction",
    {
      title: "Remove Reaction",
      description:
        "Remove a reaction from a message. If userId is provided, removes that user's reaction (requires MANAGE_MESSAGES). Otherwise removes the bot's own reaction.",
      inputSchema: {
        channelId: z.string().describe("Channel ID containing the message"),
        messageId: z.string().describe("Message ID"),
        emoji: z.string().describe("Emoji to remove"),
        userId: z
          .string()
          .optional()
          .describe("User ID whose reaction to remove (omit for bot's own)"),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ channelId, messageId, emoji, userId }) => {
      try {
        const client = await getDiscordClient();
        const channel = (await client.channels.fetch(channelId)) as TextBasedChannel;
        if (!channel?.isTextBased())
          return formatError("Channel not found or is not a text channel");
        const message = await channel.messages.fetch(messageId);
        const reaction = message.reactions.cache.find(
          (r) => r.emoji.name === emoji || r.emoji.id === emoji
        );
        if (!reaction) return formatError("Reaction not found on this message");
        if (userId) {
          await reaction.users.remove(userId);
        } else {
          await reaction.users.remove(client.user!.id);
        }
        return successResponse({ success: true });
      } catch (error) {
        return formatError(error);
      }
    }
  );

  server.registerTool(
    "discord_get_reactions",
    {
      title: "Get Reactions",
      description: "Get the list of users who reacted with a specific emoji on a message.",
      inputSchema: {
        channelId: z.string().describe("Channel ID containing the message"),
        messageId: z.string().describe("Message ID"),
        emoji: z.string().describe("Emoji to look up"),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ channelId, messageId, emoji }) => {
      try {
        const client = await getDiscordClient();
        const channel = (await client.channels.fetch(channelId)) as TextBasedChannel;
        if (!channel?.isTextBased())
          return formatError("Channel not found or is not a text channel");
        const message = await channel.messages.fetch(messageId);
        const reaction = message.reactions.cache.find(
          (r) => r.emoji.name === emoji || r.emoji.id === emoji
        );
        if (!reaction) return formatError("Reaction not found on this message");
        const users = await reaction.users.fetch();
        return successResponse(
          users.map((u) => ({
            id: u.id,
            username: u.username,
            bot: u.bot,
          }))
        );
      } catch (error) {
        return formatError(error);
      }
    }
  );
}
