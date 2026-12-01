import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { ChannelType } from "discord.js";
import type { ToolContext } from "./context.ts";

function channelTypeToString(type: ChannelType): string {
  const map: Record<number, string> = {
    [ChannelType.GuildText]: "text",
    [ChannelType.GuildVoice]: "voice",
    [ChannelType.GuildCategory]: "category",
    [ChannelType.GuildAnnouncement]: "announcement",
    [ChannelType.GuildStageVoice]: "stage",
    [ChannelType.GuildForum]: "forum",
    [ChannelType.PublicThread]: "public_thread",
    [ChannelType.PrivateThread]: "private_thread",
    [ChannelType.AnnouncementThread]: "announcement_thread",
  };
  return map[type] ?? `unknown(${type})`;
}

export function registerChannelTools(
  server: McpServer,
  { getDiscordClient, successResponse, formatError }: ToolContext
): void {
  server.registerTool(
    "discord_get_channels",
    {
      title: "Get Channels",
      description: "List all channels in a guild, grouped by category.",
      inputSchema: {
        guildId: z.string().describe("Guild ID to list channels for"),
      },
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
        const channels = await guild.channels.fetch();
        return successResponse(
          channels
            .filter((c) => c !== null)
            .map((c) => ({
              id: c!.id,
              name: c!.name,
              type: channelTypeToString(c!.type),
              parentId: c!.parentId,
              position: c!.position,
            }))
        );
      } catch (error) {
        return formatError(error);
      }
    }
  );

  server.registerTool(
    "discord_get_channel",
    {
      title: "Get Channel",
      description: "Get detailed info about a specific channel.",
      inputSchema: {
        channelId: z.string().describe("Channel ID to fetch"),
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
        const channel = await client.channels.fetch(channelId);
        if (!channel) return formatError("Channel not found");

        const base: Record<string, unknown> = {
          id: channel.id,
          type: channelTypeToString(channel.type),
        };

        if ("name" in channel) base.name = (channel as any).name;
        if ("topic" in channel) base.topic = (channel as any).topic;
        if ("parentId" in channel) base.parentId = (channel as any).parentId;
        if ("nsfw" in channel) base.nsfw = (channel as any).nsfw;
        if ("rateLimitPerUser" in channel)
          base.rateLimitPerUser = (channel as any).rateLimitPerUser;
        if ("position" in channel) base.position = (channel as any).position;
        if ("bitrate" in channel) base.bitrate = (channel as any).bitrate;
        if ("userLimit" in channel) base.userLimit = (channel as any).userLimit;

        return successResponse(base);
      } catch (error) {
        return formatError(error);
      }
    }
  );

  server.registerTool(
    "discord_create_channel",
    {
      title: "Create Channel",
      description:
        "Create a new channel in a guild. Type can be: text (0), voice (2), category (4), announcement (5), stage (13), forum (15).",
      inputSchema: {
        guildId: z.string().describe("Guild ID to create the channel in"),
        name: z.string().max(100).describe("Channel name"),
        type: z
          .number()
          .int()
          .default(0)
          .describe(
            "Channel type: 0=text, 2=voice, 4=category, 5=announcement, 13=stage, 15=forum"
          ),
        parentId: z.string().optional().describe("Category channel ID to put this channel under"),
        topic: z.string().max(1024).optional().describe("Channel topic (text channels only)"),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async ({ guildId, name, type, parentId, topic }) => {
      try {
        const client = await getDiscordClient();
        const guild = await client.guilds.fetch(guildId);
        const options: Record<string, unknown> = { name, type };
        if (parentId) options.parent = parentId;
        if (topic) options.topic = topic;

        const channel = await guild.channels.create(options as any);
        return successResponse({
          id: channel.id,
          name: channel.name,
          type: channelTypeToString(channel.type),
        });
      } catch (error) {
        return formatError(error);
      }
    }
  );

  server.registerTool(
    "discord_edit_channel",
    {
      title: "Edit Channel",
      description: "Edit a channel's settings (name, topic, nsfw, slowmode, category, position).",
      inputSchema: {
        channelId: z.string().describe("Channel ID to edit"),
        name: z.string().max(100).optional().describe("New channel name"),
        topic: z.string().max(1024).optional().describe("New channel topic"),
        nsfw: z.boolean().optional().describe("Whether the channel is NSFW"),
        rateLimitPerUser: z
          .number()
          .int()
          .min(0)
          .max(21600)
          .optional()
          .describe("Slowmode in seconds (0 to disable, max 21600 = 6 hours)"),
        parentId: z
          .string()
          .nullable()
          .optional()
          .describe("Category to move it to (null for none)"),
        position: z.number().int().min(0).optional().describe("New position in the channel list"),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ channelId, name, topic, nsfw, rateLimitPerUser, parentId, position }) => {
      try {
        const client = await getDiscordClient();
        const channel = await client.channels.fetch(channelId);
        if (!channel || !("edit" in channel))
          return formatError("Channel not found or cannot be edited");

        const options: Record<string, unknown> = {};
        if (name !== undefined) options.name = name;
        if (topic !== undefined) options.topic = topic;
        if (nsfw !== undefined) options.nsfw = nsfw;
        if (rateLimitPerUser !== undefined) options.rateLimitPerUser = rateLimitPerUser;
        if (parentId !== undefined) options.parent = parentId;
        if (position !== undefined) options.position = position;

        const edited = await (channel as any).edit(options);
        return successResponse({
          id: edited.id,
          name: edited.name,
        });
      } catch (error) {
        return formatError(error);
      }
    }
  );

  server.registerTool(
    "discord_delete_channel",
    {
      title: "Delete Channel",
      description: "Permanently delete a channel. This cannot be undone.",
      inputSchema: {
        channelId: z.string().describe("Channel ID to delete"),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async ({ channelId }) => {
      try {
        const client = await getDiscordClient();
        const channel = await client.channels.fetch(channelId);
        if (!channel || !("delete" in channel))
          return formatError("Channel not found or cannot be deleted");
        await (channel as any).delete();
        return successResponse({ success: true, deletedChannelId: channelId });
      } catch (error) {
        return formatError(error);
      }
    }
  );
}
