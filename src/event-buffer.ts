import { Events } from "discord.js";
import type {
  Client,
  Message,
  PartialMessage,
  GuildMember,
  PartialGuildMember,
  ThreadChannel,
} from "discord.js";

export interface DiscordEvent {
  type: string;
  timestamp: string;
  channelId?: string | null;
  guildId?: string | null;
  [key: string]: unknown;
}

type Waiter = (event: DiscordEvent) => void;

const buffer: DiscordEvent[] = [];
const waiters: Set<Waiter> = new Set();
const MAX_BUFFER = 500;

export function push(event: DiscordEvent) {
  // if someone is waiting, deliver directly -- skip the buffer
  for (const waiter of waiters) {
    waiter(event);
  }
  // always buffer so nothing is lost between wait calls
  buffer.push(event);
  if (buffer.length > MAX_BUFFER) {
    buffer.splice(0, buffer.length - MAX_BUFFER);
  }
}

/** Drain all buffered events, clearing the buffer. */
export function drain(): DiscordEvent[] {
  const events = buffer.splice(0);
  return events;
}

/** Register a callback that fires on each new event (used by wait tool). */
export function addWaiter(fn: Waiter): () => void {
  waiters.add(fn);
  return () => waiters.delete(fn);
}

/** How many events are buffered right now. */
export function bufferedCount(): number {
  return buffer.length;
}

/** Attach persistent listeners to the Discord client. Call once on ready. */
export function startBuffering(client: Client): void {
  client.on(Events.MessageCreate, (message: Message) => {
    push({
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
      embeds: message.embeds.length > 0 ? message.embeds.map((e) => e.toJSON()) : undefined,
      attachments:
        message.attachments.size > 0
          ? [...message.attachments.values()].map((a) => ({ name: a.name, url: a.url }))
          : undefined,
      replyTo: message.reference?.messageId ?? null,
      url: message.url,
    });
  });

  client.on(
    Events.MessageUpdate,
    (_old: Message | PartialMessage, newMsg: Message | PartialMessage) => {
      if (!newMsg.author) return;
      push({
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

  client.on(Events.MessageDelete, (message: Message | PartialMessage) => {
    push({
      type: "message_delete",
      timestamp: new Date().toISOString(),
      channelId: message.channelId,
      guildId: message.guildId,
      messageId: message.id,
      content: message.content ?? null,
      authorId: message.author?.id ?? null,
    });
  });

  client.on(Events.MessageReactionAdd, (reaction: any, user: any) => {
    push({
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

  client.on(Events.MessageReactionRemove, (reaction: any, user: any) => {
    push({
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

  client.on(Events.GuildMemberAdd, (member: GuildMember) => {
    push({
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

  client.on(Events.GuildMemberRemove, (member: GuildMember | PartialGuildMember) => {
    push({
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

  client.on(Events.ThreadCreate, (thread: ThreadChannel) => {
    push({
      type: "thread_create",
      timestamp: thread.createdAt?.toISOString() ?? new Date().toISOString(),
      guildId: thread.guildId,
      channelId: thread.parentId,
      threadId: thread.id,
      name: thread.name,
    });
  });

  console.error("Event buffering started");
}
