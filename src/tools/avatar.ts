import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { readFile } from "node:fs/promises";
import { getDiscordClient } from "../discord-client.ts";
import { formatError, successResponse } from "../helpers.ts";

export function registerAvatarTools(server: McpServer): void {
  server.registerTool(
    "discord_set_avatar",
    {
      title: "Set Bot Avatar",
      description:
        "Set the bot's own avatar image. Provide either a local image file path (filepath) " +
        "or an image URL (imageUrl).",
      inputSchema: {
        filepath: z
          .string()
          .optional()
          .describe("Local image file path to use as the new avatar"),
        imageUrl: z
          .string()
          .url()
          .optional()
          .describe("URL of the image to use as the new avatar"),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ filepath, imageUrl }) => {
      try {
        if (!filepath && !imageUrl)
          return formatError("Provide at least one of filepath or imageUrl");

        const client = await getDiscordClient();
        if (!client.user) return formatError("Discord client user not ready");

        const buffer = filepath
          ? await readFile(filepath)
          : Buffer.from(await (await fetch(imageUrl as string)).arrayBuffer());

        await client.user.setAvatar(buffer);
        return successResponse({ updated: true, username: client.user.username });
      } catch (error) {
        return formatError(error);
      }
    }
  );
}
