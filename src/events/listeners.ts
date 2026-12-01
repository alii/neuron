import type { Attachment } from "discord.js";
import type { Embed } from "discord.js";
import { listenTo } from "../discord/listen.ts";
import type { EventBuffer } from "./buffer.ts";
import { Events } from "discord.js";
import type {
  Client,
  Message,
  PartialMessage,
  GuildMember,
  PartialGuildMember,
  ThreadChannel,
} from "discord.js";

const embedToJSON = (embed: Embed) => embed.toJSON();

const describeAttachment = (attachment: Attachment) => ({
  name: attachment.name,
  url: attachment.url,
});

/** Put what happens on Discord in the buffer, until it's disposed. */
export function bufferEvents(client: Client, events: Pick<EventBuffer, "push">): Disposable {
  return listenTo(client, (listen) => {
    listen(Events.MessageCreate, (message: Message) => {
      events.push({
        type: "message_create",
        timestamp: message.createdAt.toISOString(),
        channelId: message.channelId,
        guildId: message.guildId,
        messageId: message.id,
        author: {
          id: message.author.id,
          username: message.author.username,
          bot: message.author.bot,
        },
        content: message.content,
        embeds: message.embeds.length > 0 ? message.embeds.map(embedToJSON) : undefined,
        attachments:
          message.attachments.size > 0
            ? [...message.attachments.values()].map(describeAttachment)
            : undefined,
        replyTo: message.reference?.messageId ?? null,
        url: message.url,
      });
    });

    listen(
      Events.MessageUpdate,
      (_old: Message | PartialMessage, newMsg: Message | PartialMessage) => {
        if (!newMsg.author) return;
        events.push({
          type: "message_update",
          timestamp: new Date().toISOString(),
          channelId: newMsg.channelId,
          guildId: newMsg.guildId,
          messageId: newMsg.id,
          author: {
            id: newMsg.author.id,
            username: newMsg.author.username,
            bot: newMsg.author.bot,
          },
          content: newMsg.content ?? "",
        });
      }
    );

    listen(Events.MessageDelete, (message: Message | PartialMessage) => {
      events.push({
        type: "message_delete",
        timestamp: new Date().toISOString(),
        channelId: message.channelId,
        guildId: message.guildId,
        messageId: message.id,
        content: message.content ?? null,
        authorId: message.author?.id ?? null,
      });
    });

    listen(Events.MessageReactionAdd, (reaction, user) => {
      events.push({
        type: "reaction_add",
        timestamp: new Date().toISOString(),
        channelId: reaction.message.channelId,
        guildId: reaction.message.guildId,
        messageId: reaction.message.id,
        messageAuthorId: reaction.message.author?.id ?? null,
        emoji: reaction.emoji.name ?? reaction.emoji.toString(),
        user: {
          id: user.id,
          username: user.username ?? user.id,
          bot: user.bot ?? false,
        },
      });
    });

    listen(Events.MessageReactionRemove, (reaction, user) => {
      events.push({
        type: "reaction_remove",
        timestamp: new Date().toISOString(),
        channelId: reaction.message.channelId,
        guildId: reaction.message.guildId,
        messageId: reaction.message.id,
        emoji: reaction.emoji.name ?? reaction.emoji.toString(),
        user: {
          id: user.id,
          username: user.username ?? user.id,
        },
      });
    });

    listen(Events.GuildMemberAdd, (member: GuildMember) => {
      events.push({
        type: "member_join",
        timestamp: member.joinedAt?.toISOString() ?? new Date().toISOString(),
        guildId: member.guild.id,
        guildName: member.guild.name,
        user: {
          id: member.id,
          username: member.user.username,
          bot: member.user.bot,
        },
      });
    });

    listen(Events.GuildMemberRemove, (member: GuildMember | PartialGuildMember) => {
      events.push({
        type: "member_leave",
        timestamp: new Date().toISOString(),
        guildId: member.guild.id,
        guildName: member.guild.name,
        user: {
          id: member.id,
          username: member.user.username,
        },
      });
    });

    listen(Events.ThreadCreate, (thread: ThreadChannel) => {
      events.push({
        type: "thread_create",
        timestamp: thread.createdAt?.toISOString() ?? new Date().toISOString(),
        guildId: thread.guildId,
        channelId: thread.parentId,
        threadId: thread.id,
        name: thread.name,
      });
    });
  });
}
