import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import type { ToolContext } from './context.ts';

export function registerAvatarTools(
  server: McpServer,
  { client, successResponse, formatError, readLocalFile }: ToolContext
): void {
  server.registerTool(
    'discord_set_avatar',
    {
      title: 'Set Bot Avatar',
      description:
        "Set the bot's own avatar image. Provide either a local image file path (filepath) " +
        'or an image URL (imageUrl).',
      inputSchema: z.object({
        filepath: z.string().optional().describe('Local image file path to use as the new avatar'),
        imageUrl: z.string().url().optional().describe('URL of the image to use as the new avatar'),
      }),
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
          return formatError('Provide at least one of filepath or imageUrl');

        if (!client.user) return formatError('Discord client user not ready');

        const buffer = filepath
          ? await readLocalFile(filepath)
          : Buffer.from(await (await fetch(imageUrl as string)).arrayBuffer());

        await client.user.setAvatar(buffer);
        return successResponse({ updated: true, username: client.user.username });
      } catch (error) {
        return formatError(error);
      }
    }
  );
}
