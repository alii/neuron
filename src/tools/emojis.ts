import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { readFile } from "node:fs/promises";
import type { ToolContext } from "./context.ts";

export function registerEmojiTools(
  server: McpServer,
  { getDiscordClient, successResponse, formatError }: ToolContext
): void {
  server.registerTool(
    "discord_get_emojis",
    {
      title: "Get Emojis",
      description: "List a guild's custom emojis.",
      inputSchema: { guildId: z.string().describe("Guild ID") },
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
        const emojis = await guild.emojis.fetch();
        return successResponse(
          emojis.map((e) => ({
            id: e.id,
            name: e.name,
            animated: e.animated,
            mention: e.toString(),
            url: e.imageURL(),
          }))
        );
      } catch (error) {
        return formatError(error);
      }
    }
  );

  server.registerTool(
    "discord_create_emoji",
    {
      title: "Create Emoji",
      description:
        "Create a custom emoji from a local image file or an image URL. Images must be 256 KB or smaller.",
      inputSchema: {
        guildId: z.string().describe("Guild ID"),
        name: z
          .string()
          .min(2)
          .max(32)
          .regex(/^\w+$/)
          .describe("Emoji name (letters, numbers and underscores)"),
        filepath: z.string().optional().describe("Local image file path"),
        imageUrl: z.string().url().optional().describe("Image URL"),
        reason: z.string().max(512).optional().describe("Reason shown in the audit log"),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async ({ guildId, name, filepath, imageUrl, reason }) => {
      try {
        const client = await getDiscordClient();
        if (!filepath === !imageUrl) return formatError("Give exactly one of filepath or imageUrl");
        const guild = await client.guilds.fetch(guildId);
        const attachment = filepath ? await readFile(filepath) : (imageUrl as string);
        const emoji = await guild.emojis.create({ name, attachment, reason });
        return successResponse({ id: emoji.id, name: emoji.name, mention: emoji.toString() });
      } catch (error) {
        return formatError(error);
      }
    }
  );

  server.registerTool(
    "discord_edit_emoji",
    {
      title: "Edit Emoji",
      description: "Rename a custom emoji.",
      inputSchema: {
        guildId: z.string().describe("Guild ID"),
        emojiId: z.string().describe("Emoji ID"),
        name: z.string().min(2).max(32).regex(/^\w+$/).describe("New name"),
        reason: z.string().max(512).optional().describe("Reason shown in the audit log"),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ guildId, emojiId, name, reason }) => {
      try {
        const client = await getDiscordClient();
        const guild = await client.guilds.fetch(guildId);
        const emoji = await guild.emojis.edit(emojiId, { name, reason });
        return successResponse({ id: emoji.id, name: emoji.name });
      } catch (error) {
        return formatError(error);
      }
    }
  );

  server.registerTool(
    "discord_delete_emoji",
    {
      title: "Delete Emoji",
      description: "Permanently delete a custom emoji.",
      inputSchema: {
        guildId: z.string().describe("Guild ID"),
        emojiId: z.string().describe("Emoji ID"),
        reason: z.string().max(512).optional().describe("Reason shown in the audit log"),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async ({ guildId, emojiId, reason }) => {
      try {
        const client = await getDiscordClient();
        const guild = await client.guilds.fetch(guildId);
        await guild.emojis.delete(emojiId, reason);
        return successResponse({ success: true, deletedEmojiId: emojiId });
      } catch (error) {
        return formatError(error);
      }
    }
  );
}
