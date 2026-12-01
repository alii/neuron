import { listenTo } from "../discord/listen.ts";

import { Events } from "discord.js";
import type {
  Client,
  Message,
  GuildMember,
  ThreadChannel,
  PartialGuildMember,
  PartialMessage,
} from "discord.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

export function sendNotifications(
  client: Client,
  mcpServer: Pick<McpServer, "sendLoggingMessage">
): Disposable {
  return listenTo(client, (listen) => {
    const send = (event: string, data: Record<string, unknown>) => {
      mcpServer
        .sendLoggingMessage({
          level: "info",
          logger: "discord-events",
          data: JSON.stringify({ event, timestamp: new Date().toISOString(), ...data }),
        })
        .catch(() => {
          // silently drop if MCP client disconnected
        });
    };

    listen(Events.MessageCreate, (message: Message) => {
      if (message.author.bot) return;
      send("messageCreate", {
        channelId: message.channelId,
        guildId: message.guildId,
        messageId: message.id,
        author: { id: message.author.id, username: message.author.username },
        content: message.content.slice(0, 500),
        hasEmbeds: message.embeds.length > 0,
        hasAttachments: message.attachments.size > 0,
      });
    });

    listen(
      Events.MessageUpdate,
      (_old: Message | PartialMessage, newMsg: Message | PartialMessage) => {
        if (!newMsg.author || newMsg.author.bot) return;
        send("messageUpdate", {
          channelId: newMsg.channelId,
          guildId: newMsg.guildId,
          messageId: newMsg.id,
          author: { id: newMsg.author.id, username: newMsg.author.username },
          content: (newMsg.content ?? "").slice(0, 500),
        });
      }
    );

    listen(Events.MessageDelete, (message: Message | PartialMessage) => {
      send("messageDelete", {
        channelId: message.channelId,
        guildId: message.guildId,
        messageId: message.id,
      });
    });

    listen(Events.MessageReactionAdd, (reaction, user) => {
      send("messageReactionAdd", {
        channelId: reaction.message.channelId,
        messageId: reaction.message.id,
        emoji: reaction.emoji.name,
        userId: user.id,
        username: (user as any).username ?? user.id,
      });
    });

    listen(Events.GuildMemberAdd, (member: GuildMember) => {
      send("guildMemberAdd", {
        guildId: member.guild.id,
        userId: member.id,
        username: member.user.username,
      });
    });

    listen(Events.GuildMemberRemove, (member: GuildMember | PartialGuildMember) => {
      send("guildMemberRemove", {
        guildId: member.guild.id,
        userId: member.id,
        username: member.user.username,
      });
    });

    listen(Events.ThreadCreate, (thread: ThreadChannel) => {
      send("threadCreate", {
        guildId: thread.guildId,
        threadId: thread.id,
        name: thread.name,
        parentId: thread.parentId,
      });
    });

    listen(Events.InteractionCreate, (interaction) => {
      send("interactionCreate", {
        guildId: interaction.guildId,
        type: interaction.type,
        userId: interaction.user.id,
        username: interaction.user.username,
      });
    });
  });
}
