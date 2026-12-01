import {
  AudioPlayerStatus,
  createAudioPlayer,
  createAudioResource,
  entersState,
  joinVoiceChannel,
  StreamType,
  VoiceConnectionStatus,
  type AudioPlayer,
  type VoiceConnection,
} from "@discordjs/voice";
import type { Guild, VoiceBasedChannel } from "discord.js";
import { ElevenLabsClient } from "@elevenlabs/elevenlabs-js";
import { Readable } from "stream";

interface VoiceSession {
  connection: VoiceConnection;
  player: AudioPlayer;
  guildId: string;
  channelId: string;
  queue: string[];
  speaking: boolean;
}

const sessions = new Map<string, VoiceSession>();

let elevenlabs: ElevenLabsClient | null = null;

function getElevenLabs(): ElevenLabsClient {
  if (!elevenlabs) {
    const apiKey = process.env.ELEVENLABS_API_KEY;
    if (!apiKey) {
      throw new Error(
        "ELEVENLABS_API_KEY environment variable is not set. " +
          "Set it in your Claude Code MCP configuration env field."
      );
    }
    elevenlabs = new ElevenLabsClient({ apiKey });
  }
  return elevenlabs;
}

export function getSession(guildId: string): VoiceSession | undefined {
  return sessions.get(guildId);
}

export async function joinVoice(guild: Guild, channel: VoiceBasedChannel): Promise<VoiceSession> {
  // if already in a voice channel in this guild, move
  const existing = sessions.get(guild.id);
  if (existing) {
    existing.connection.destroy();
    sessions.delete(guild.id);
  }

  const connection = joinVoiceChannel({
    channelId: channel.id,
    guildId: guild.id,
    adapterCreator: guild.voiceAdapterCreator,
    selfDeaf: false,
    selfMute: false,
  });

  connection.on("stateChange", (oldState, newState) => {
    console.error(`Voice connection: ${oldState.status} -> ${newState.status}`);
  });

  connection.on("error", (error) => {
    console.error("Voice connection error:", error);
  });

  try {
    await entersState(connection, VoiceConnectionStatus.Ready, 30_000);
  } catch (error) {
    connection.destroy();
    throw new Error(
      `Failed to join voice channel: ${error instanceof Error ? error.message : error}. ` +
        "Check that the bot has Connect and Speak permissions in this channel.",
      { cause: error }
    );
  }

  const player = createAudioPlayer();
  connection.subscribe(player);

  player.on("error", (error) => {
    console.error("Audio player error:", error);
  });

  // when a track finishes, play next in queue
  player.on(AudioPlayerStatus.Idle, () => {
    const session = sessions.get(guild.id);
    if (!session) return;
    session.speaking = false;
    processQueue(guild.id);
  });

  const session: VoiceSession = {
    connection,
    player,
    guildId: guild.id,
    channelId: channel.id,
    queue: [],
    speaking: false,
  };

  sessions.set(guild.id, session);
  console.error(`Joined voice channel ${channel.name} in ${guild.name}`);
  return session;
}

export function leaveVoice(guildId: string): boolean {
  const session = sessions.get(guildId);
  if (!session) return false;
  session.player.stop();
  session.connection.destroy();
  sessions.delete(guildId);
  console.error(`Left voice in guild ${guildId}`);
  return true;
}

export function queueSpeech(guildId: string, text: string): number {
  const session = sessions.get(guildId);
  if (!session) throw new Error("Bot is not in a voice channel in this guild");
  session.queue.push(text);
  const position = session.queue.length;
  processQueue(guildId);
  return position;
}

async function processQueue(guildId: string) {
  const session = sessions.get(guildId);
  if (!session || session.speaking || session.queue.length === 0) return;

  const text = session.queue.shift()!;
  session.speaking = true;

  try {
    await speakNow(session, text);
  } catch (error) {
    console.error("TTS playback error:", error);
    session.speaking = false;
    // try next in queue
    processQueue(guildId);
  }
}

async function speakNow(session: VoiceSession, text: string): Promise<void> {
  // verify connection is still alive
  if (session.connection.state.status !== VoiceConnectionStatus.Ready) {
    throw new Error(
      "Voice connection is not ready (status: " + session.connection.state.status + ")"
    );
  }

  const client = getElevenLabs();
  const voiceId = process.env.ELEVENLABS_VOICE_ID ?? "j05EIz3iI3JmBTWC3CsA";

  console.error(`TTS: generating speech for "${text.slice(0, 50)}..."`);

  const audioStream = await client.textToSpeech.stream(voiceId, {
    text,
    modelId: "eleven_turbo_v2_5",
    outputFormat: "mp3_44100_128",
  });

  console.error("TTS: got audio stream, playing...");

  // stream() returns a Web ReadableStream; @discordjs/voice needs a Node Readable
  const resource = createAudioResource(Readable.fromWeb(audioStream as any), {
    inputType: StreamType.Arbitrary,
  });

  session.player.play(resource);

  // wait for it to finish
  await entersState(session.player, AudioPlayerStatus.Idle, 300_000);
  console.error("TTS: finished playing");
}

export function getVoiceStatus(guildId: string) {
  const session = sessions.get(guildId);
  if (!session) return null;
  return {
    channelId: session.channelId,
    speaking: session.speaking,
    queueLength: session.queue.length,
  };
}
