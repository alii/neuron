import type { GuildMember } from "discord.js";
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { ChannelType } from "discord.js";
import type { VoiceBasedChannel } from "discord.js";
import type { ToolContext } from "./context.ts";

const describeVoiceMember = (member: GuildMember) => ({
  id: member.id,
  username: member.user.username,
  displayName: member.displayName,
  bot: member.user.bot,
  selfMute: member.voice.selfMute,
  selfDeaf: member.voice.selfDeaf,
  serverMute: member.voice.serverMute,
  serverDeaf: member.voice.serverDeaf,
  streaming: member.voice.streaming,
});

export function registerVoiceTools(
  server: McpServer,
  { client, successResponse, formatError, voice, agents }: ToolContext
): void {
  server.registerTool(
    "discord_join_voice",
    {
      title: "Join Voice Channel",
      description:
        "Join a voice channel. The bot will connect and be ready to speak. " +
        "If already in a voice channel in this guild, it will move to the new one.",
      inputSchema: z.object({
        channelId: z.string().describe("Voice channel ID to join"),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ channelId }) => {
      try {
        const channel = await client.channels.fetch(channelId);
        if (
          !channel ||
          (channel.type !== ChannelType.GuildVoice && channel.type !== ChannelType.GuildStageVoice)
        ) {
          return formatError("Channel not found or is not a voice channel");
        }
        const voiceChannel = channel as VoiceBasedChannel;
        const guild = voiceChannel.guild;
        const session = await voice.join(guild, voiceChannel);
        return successResponse({
          success: true,
          channelId: session.channelId,
          channelName: voiceChannel.name,
          guildId: session.guildId,
        });
      } catch (error) {
        return formatError(error);
      }
    }
  );

  server.registerTool(
    "discord_leave_voice",
    {
      title: "Leave Voice Channel",
      description: "Leave the voice channel in a guild.",
      inputSchema: z.object({
        guildId: z.string().describe("Guild ID to leave voice in"),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ guildId }) => {
      try {
        const left = voice.leave(guildId);
        if (!left) return formatError("Bot is not in a voice channel in this guild");
        return successResponse({ success: true });
      } catch (error) {
        return formatError(error);
      }
    }
  );

  server.registerTool(
    "discord_speak",
    {
      title: "Speak in Voice Channel",
      description:
        "Make the bot speak text in the voice channel using ElevenLabs TTS. " +
        "If the bot is already speaking, the text is queued and will be spoken next. " +
        "The bot must have already joined a voice channel via discord_join_voice.",
      inputSchema: z.object({
        guildId: z.string().describe("Guild ID where the bot is in voice"),
        text: z.string().max(5000).describe("Text to speak"),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async ({ guildId, text }) => {
      try {
        const position = voice.speak(guildId, text);
        const status = voice.status(guildId);
        return successResponse({
          queued: true,
          queuePosition: position,
          speaking: status?.speaking ?? false,
          queueLength: status?.queueLength ?? 0,
        });
      } catch (error) {
        return formatError(error);
      }
    }
  );

  server.registerTool(
    "discord_get_voice_status",
    {
      title: "Get Voice Status",
      description:
        "Get the bot's current voice status in a guild -- which channel it's in, whether it's speaking, and the speech queue length.",
      inputSchema: z.object({
        guildId: z.string().describe("Guild ID"),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ guildId }) => {
      try {
        const status = voice.status(guildId);
        if (!status) {
          return successResponse({ inVoice: false });
        }
        return successResponse({ inVoice: true, ...status });
      } catch (error) {
        return formatError(error);
      }
    }
  );

  server.registerTool(
    "discord_get_voice_members",
    {
      title: "Get Voice Members",
      description: "List all members currently in a voice channel.",
      inputSchema: z.object({
        channelId: z.string().describe("Voice channel ID"),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ channelId }) => {
      try {
        const channel = await client.channels.fetch(channelId);
        if (
          !channel ||
          (channel.type !== ChannelType.GuildVoice && channel.type !== ChannelType.GuildStageVoice)
        ) {
          return formatError("Channel not found or is not a voice channel");
        }
        const voiceChannel = channel as VoiceBasedChannel;
        const members = voiceChannel.members.map(describeVoiceMember);
        return successResponse(members);
      } catch (error) {
        return formatError(error);
      }
    }
  );

  server.registerTool(
    "discord_start_voice_agent",
    {
      title: "Start Voice Agent",
      description:
        "Start a real-time conversational AI agent in the voice channel. " +
        "The bot will listen to users speaking, transcribe their speech, " +
        "process it through an ElevenLabs Conversational AI agent (which uses an LLM), " +
        "and speak responses back in real-time. The bot must already be in a voice channel. " +
        "Requires an ElevenLabs agent ID (create one at elevenlabs.io/conversational-ai). " +
        "User transcripts and agent responses are pushed as events (voice_user_transcript, voice_agent_response).",
      inputSchema: z.object({
        guildId: z.string().describe("Guild ID where the bot is in voice"),
        agentId: z.string().describe("ElevenLabs Conversational AI agent ID"),
        prompt: z.string().optional().describe("Override the agent's system prompt"),
        firstMessage: z
          .string()
          .optional()
          .describe("Override the agent's first message (spoken when session starts)"),
        language: z.string().optional().describe("Language code (e.g. 'en' for English)"),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async ({ guildId, agentId, prompt, firstMessage, language }) => {
      try {
        const result = await agents.start(guildId, agentId, {
          prompt,
          firstMessage,
          language,
        });
        return successResponse({
          success: true,
          conversationId: result.conversationId,
          message: "Voice agent started. The bot is now listening and will respond in real-time.",
        });
      } catch (error) {
        return formatError(error);
      }
    }
  );

  server.registerTool(
    "discord_stop_voice_agent",
    {
      title: "Stop Voice Agent",
      description:
        "Stop the real-time conversational AI agent in the voice channel. " +
        "The bot will stop listening and responding. It remains in the voice channel.",
      inputSchema: z.object({
        guildId: z.string().describe("Guild ID"),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ guildId }) => {
      try {
        const stopped = agents.stop(guildId);
        if (!stopped) return formatError("No voice agent is running in this guild");
        return successResponse({ success: true, message: "Voice agent stopped." });
      } catch (error) {
        return formatError(error);
      }
    }
  );

  server.registerTool(
    "discord_get_voice_agent_status",
    {
      title: "Get Voice Agent Status",
      description: "Get the status of the real-time conversational AI agent in a guild.",
      inputSchema: z.object({
        guildId: z.string().describe("Guild ID"),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ guildId }) => {
      try {
        const status = agents.status(guildId);
        if (!status) {
          return successResponse({ active: false });
        }
        return successResponse(status);
      } catch (error) {
        return formatError(error);
      }
    }
  );
}
