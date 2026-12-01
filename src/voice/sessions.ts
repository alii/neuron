import type { VoiceConnectionState } from "@discordjs/voice";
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
import { createCell, type Cell } from "../state/cell.ts";
import { withEntry, withoutItem, withoutKey } from "../state/immutable.ts";
import { createSpeaker } from "./speech.ts";

interface SessionState {
  readonly queue: readonly string[];
  readonly speaking: boolean;
  /** What has to stop before we leave. */
  readonly cleanups: readonly (() => void)[];
}

export interface VoiceSession {
  readonly connection: VoiceConnection;
  readonly player: AudioPlayer;
  readonly guildId: string;
  readonly channelId: string;
  readonly state: Cell<SessionState>;
  /** Run something before we leave. Call what it gives back to take it off again. */
  readonly onLeave: (cleanup: () => void) => () => void;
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

const logStateChange = (before: VoiceConnectionState, after: VoiceConnectionState): void => {
  console.error(`Voice connection: ${before.status} -> ${after.status}`);
};

const logConnectionError = (error: Error): void => console.error("Voice connection error:", error);

async function connect(guild: Guild, channel: VoiceBasedChannel): Promise<VoiceConnection> {
  const connection = joinVoiceChannel({
    channelId: channel.id,
    guildId: guild.id,
    adapterCreator: guild.voiceAdapterCreator,
    selfDeaf: false,
    selfMute: false,
  });
  connection.on("stateChange", logStateChange);
  connection.on("error", logConnectionError);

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

const notSpeaking = (now: SessionState): SessionState => ({ ...now, speaking: false });

const withEmptyQueue = (now: SessionState): SessionState => ({ ...now, queue: [] });

const runCleanup = (cleanup: () => void): void => cleanup();

const logPlayerError = (error: Error): void => console.error("Audio player error:", error);

export function createVoiceSessions(config: Config): VoiceSessions {
  const sessions = createCell<ReadonlyMap<string, VoiceSession>>(new Map());
  const speakNow = createSpeaker(config);
  const closing = new AbortController();

  const isCurrent = (session: VoiceSession) => sessions.get().get(session.guildId) === session;

  async function processQueue(session: VoiceSession): Promise<void> {
    const { queue, speaking } = session.state.get();
    const [text, ...rest] = queue;
    if (!isCurrent(session) || speaking || text === undefined) return;

    session.state.update((now) => ({ ...now, queue: rest, speaking: true }));
    try {
      await speakNow(session, text);
    } catch (error) {
      console.error("TTS playback error:", error);
      session.state.update(notSpeaking);
      void processQueue(session);
    }
  }

  function leave(guildId: string): boolean {
    const session = sessions.get().get(guildId);
    if (!session) return false;
    // Take it out first, or stopping the player would play what's next.
    sessions.update((now) => withoutKey(now, guildId));
    for (const cleanup of session.state.get().cleanups) cleanup();
    session.state.update(withEmptyQueue);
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
    sessions.get().get(guild.id)?.state.get().cleanups.forEach(runCleanup);

    const player = createAudioPlayer();
    connection.subscribe(player);
    player.on("error", logPlayerError);

    const state = createCell<SessionState>({ queue: [], speaking: false, cleanups: [] });
    const session: VoiceSession = {
      connection,
      player,
      guildId: guild.id,
      channelId: channel.id,
      state,
      onLeave(cleanup) {
        state.update((now) => ({ ...now, cleanups: [...now.cleanups, cleanup] }));
        return () =>
          void state.update((now) => ({ ...now, cleanups: withoutItem(now.cleanups, cleanup) }));
      },
    };
    player.on(AudioPlayerStatus.Idle, () => {
      state.update(notSpeaking);
      void processQueue(session);
    });

    sessions.update((now) => withEntry(now, guild.id, session));
    console.error(`Joined voice channel ${channel.name} in ${guild.name}`);
    return session;
  }

  return {
    get: (guildId) => sessions.get().get(guildId),
    join,
    leave,
    speak(guildId, text) {
      const session = sessions.get().get(guildId);
      if (!session) throw new Error("Bot is not in a voice channel in this guild");
      const position = session.state.update((now) => ({ ...now, queue: [...now.queue, text] }))
        .queue.length;
      void processQueue(session);
      return position;
    },
    status(guildId) {
      const session = sessions.get().get(guildId);
      if (!session) return null;
      const { speaking, queue } = session.state.get();
      return {
        channelId: session.channelId,
        speaking,
        queueLength: queue.length,
      };
    },
    [Symbol.dispose]() {
      closing.abort(new Error("Voice is closed"));
      for (const guildId of sessions.get().keys()) leave(guildId);
    },
  };
}
