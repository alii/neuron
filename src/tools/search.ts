import type { APIAttachment } from "discord.js";
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { RESTGetAPIGuildMessagesSearchResult } from "discord.js";
import type { ToolContext } from "./context.ts";

const describeAttachment = (attachment: APIAttachment) => ({
  name: attachment.filename,
  url: attachment.url,
});

export function registerSearchTools(
  server: McpServer,
  { client, successResponse, formatError }: ToolContext
): void {
  server.registerTool(
    "discord_search_messages",
    {
      title: "Search Messages",
      description: "Search a guild's messages by text, author, channel, or what they contain.",
      inputSchema: z.object({
        guildId: z.string().regex(/^\d+$/).describe("Guild ID"),
        content: z.string().max(1024).optional().describe("Text to look for"),
        authorId: z.string().optional().describe("Only messages from this user"),
        channelId: z.string().optional().describe("Only messages in this channel"),
        has: z
          .enum(["image", "video", "file", "link", "embed", "poll", "sticker", "sound"])
          .optional()
          .describe("Only messages that contain this"),
        limit: z
          .number()
          .int()
          .min(1)
          .max(25)
          .default(25)
          .describe("Max messages to return (1-25)"),
        offset: z.number().int().min(0).max(9975).default(0).describe("How many results to skip"),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ guildId, content, authorId, channelId, has, limit, offset }) => {
      try {
        const query = new URLSearchParams({ limit: String(limit), offset: String(offset) });
        if (content) query.set("content", content);
        if (authorId) query.set("author_id", authorId);
        if (channelId) query.set("channel_id", channelId);
        if (has) query.set("has", has);
        const result = (await client.rest.get(`/guilds/${guildId}/messages/search`, {
          query,
        })) as RESTGetAPIGuildMessagesSearchResult;
        if (!("messages" in result))
          return formatError("Discord is still indexing this guild. Try again in a little while.");
        return successResponse({
          totalResults: result.total_results,
          messages: result.messages.flat().map((m) => ({
            id: m.id,
            channelId: m.channel_id,
            author: { id: m.author.id, username: m.author.username },
            content: m.content,
            attachments: m.attachments.map(describeAttachment),
            timestamp: m.timestamp,
            url: `https://discord.com/channels/${guildId}/${m.channel_id}/${m.id}`,
          })),
        });
      } catch (error) {
        return formatError(error);
      }
    }
  );
}
