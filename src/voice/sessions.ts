import {
  AudioPlayerStatus,
  createAudioPlayer,
  entersState,
  joinVoiceChannel,
  VoiceConnectionStatus,
  type AudioPlayer,
  type VoiceConnection,
} from "@discordjs/voice";
import type { Guild, VoiceBasedChannel } from "discord.js";
import type { Config } from "../config.ts";
import { createSpeaker } from "./speech.ts";

export interface VoiceSession {
  readonly connection: VoiceConnection;
  readonly player: AudioPlayer;
  readonly guildId: string;
  readonly channelId: string;
  /** What has to stop before we leave. */
  readonly cleanups: Set<() => void>;
  readonly queue: string[];
  speaking: boolean;
}

export interface VoiceSessions extends Disposable {
  readonly get: (guildId: string) => VoiceSession | undefined;
  readonly join: (guild: Guild, channel: VoiceBasedChannel) => Promise<VoiceSession>;
  readonly leave: (guildId: string) => boolean;
  readonly speak: (guildId: string, text: string) => number;
  readonly status: (
    guildId: string
  ) => { channelId: string; speaking: boolean; queueLength: number } | null;
}

async function connect(guild: Guild, channel: VoiceBasedChannel): Promise<VoiceConnection> {
  const connection = joinVoiceChannel({
    channelId: channel.id,
    guildId: guild.id,
    adapterCreator: guild.voiceAdapterCreator,
    selfDeaf: false,
    selfMute: false,
  });
  connection.on("stateChange", (before, after) => {
    console.error(`Voice connection: ${before.status} -> ${after.status}`);
  });
  connection.on("error", (error) => console.error("Voice connection error:", error));

  try {
    await entersState(connection, VoiceConnectionStatus.Ready, 30_000);
    return connection;
  } catch (error) {
    destroy(connection);
    throw new Error(
      `Failed to join voice channel: ${error instanceof Error ? error.message : error}. ` +
        "Check that the bot has Connect and Speak permissions in this channel.",
      { cause: error }
    );
  }
}

// Destroying a connection twice throws.
function destroy(connection: VoiceConnection): void {
  if (connection.state.status !== VoiceConnectionStatus.Destroyed) connection.destroy();
}

export function createVoiceSessions(config: Config): VoiceSessions {
  const sessions = new Map<string, VoiceSession>();
  const speakNow = createSpeaker(config);
  const closing = new AbortController();

  const isCurrent = (session: VoiceSession) => sessions.get(session.guildId) === session;

  async function processQueue(session: VoiceSession): Promise<void> {
    if (!isCurrent(session) || session.speaking) return;
    const text = session.queue.shift();
    if (text === undefined) return;

    session.speaking = true;
    try {
      await speakNow(session, text);
    } catch (error) {
      console.error("TTS playback error:", error);
      session.speaking = false;
      void processQueue(session);
    }
  }

  function leave(guildId: string): boolean {
    const session = sessions.get(guildId);
    if (!session) return false;
    // Take it out first, or stopping the player would play what's next.
    sessions.delete(guildId);
    for (const cleanup of [...session.cleanups]) cleanup();
    session.queue.length = 0;
    session.player.stop(true);
    destroy(session.connection);
    console.error(`Left voice in guild ${guildId}`);
    return true;
  }

  async function join(guild: Guild, channel: VoiceBasedChannel): Promise<VoiceSession> {
    closing.signal.throwIfAborted();
    leave(guild.id);
    const connection = await connect(guild, channel);
    if (closing.signal.aborted) {
      destroy(connection);
      closing.signal.throwIfAborted();
    }
    // Someone else may have joined this guild while we were connecting. They
    // share our connection, so only drop their session, and let ours take over.
    sessions.get(guild.id)?.cleanups.forEach((cleanup) => cleanup());

    const player = createAudioPlayer();
    connection.subscribe(player);
    player.on("error", (error) => console.error("Audio player error:", error));

    const session: VoiceSession = {
      connection,
      player,
      guildId: guild.id,
      channelId: channel.id,
      cleanups: new Set(),
      queue: [],
      speaking: false,
    };
    player.on(AudioPlayerStatus.Idle, () => {
      session.speaking = false;
      void processQueue(session);
    });

    sessions.set(guild.id, session);
    console.error(`Joined voice channel ${channel.name} in ${guild.name}`);
    return session;
  }

  return {
    get: (guildId) => sessions.get(guildId),
    join,
    leave,
    speak(guildId, text) {
      const session = sessions.get(guildId);
      if (!session) throw new Error("Bot is not in a voice channel in this guild");
      session.queue.push(text);
      const position = session.queue.length;
      void processQueue(session);
      return position;
    },
    status(guildId) {
      const session = sessions.get(guildId);
      if (!session) return null;
      return {
        channelId: session.channelId,
        speaking: session.speaking,
        queueLength: session.queue.length,
      };
    },
    [Symbol.dispose]() {
      closing.abort(new Error("Voice is closed"));
      for (const guildId of [...sessions.keys()]) leave(guildId);
    },
  };
}
