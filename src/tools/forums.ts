import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { ChannelType, type ForumChannel } from "discord.js";
import type { ToolContext } from "./context.ts";

export function registerForumTools(
  server: McpServer,
  { getDiscordClient, successResponse, formatError }: ToolContext
): void {
  server.registerTool(
    "discord_create_forum_post",
    {
      title: "Create Forum Post",
      description: "Create a new post (thread with starter message) in a forum channel.",
      inputSchema: {
        channelId: z.string().describe("Forum channel ID"),
        title: z.string().max(100).describe("Post title (thread name)"),
        content: z.string().max(2000).describe("Initial message content"),
        tags: z.array(z.string()).optional().describe("Array of tag IDs to apply to the post"),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async ({ channelId, title, content, tags }) => {
      try {
        const client = await getDiscordClient();
        const channel = await client.channels.fetch(channelId);
        if (!channel || channel.type !== ChannelType.GuildForum) {
          return formatError("Channel not found or is not a forum channel");
        }
        const forum = channel as ForumChannel;
        const thread = await forum.threads.create({
          name: title,
          message: { content },
          appliedTags: tags,
        });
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
    "discord_get_forum_tags",
    {
      title: "Get Forum Tags",
      description: "List the tags you can put on posts in a forum channel.",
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
        if (channel?.type !== ChannelType.GuildForum)
          return formatError("Channel not found or is not a forum channel");
        return successResponse(
          channel.availableTags.map((t) => ({
            id: t.id,
            name: t.name,
            moderated: t.moderated,
            emoji: t.emoji,
          }))
        );
      } catch (error) {
        return formatError(error);
      }
    }
  );
}
