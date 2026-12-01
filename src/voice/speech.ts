import {
  AudioPlayerStatus,
  createAudioResource,
  entersState,
  StreamType,
  VoiceConnectionStatus,
} from "@discordjs/voice";
import { ElevenLabsClient } from "@elevenlabs/elevenlabs-js";
import { Readable } from "node:stream";
import { createCell } from "../state/cell.ts";
import { required, type Config } from "../config.ts";
import type { VoiceSession } from "./sessions.ts";

/** Speak text with ElevenLabs. The API client is made the first time it's needed. */
export function createSpeaker(config: Config) {
  const api = createCell<ElevenLabsClient | undefined>(undefined);

  return async function speakNow(
    { connection, player }: Pick<VoiceSession, "connection" | "player">,
    text: string
  ): Promise<void> {
    if (connection.state.status !== VoiceConnectionStatus.Ready) {
      throw new Error(`Voice connection is not ready (status: ${connection.state.status})`);
    }

    const client =
      api.get() ??
      new ElevenLabsClient({ apiKey: required(config.elevenLabsApiKey, "ELEVENLABS_API_KEY") });
    api.update(() => client);

    console.error(`TTS: generating speech for "${text.slice(0, 50)}..."`);
    const audio = await client.textToSpeech.stream(config.elevenLabsVoiceId, {
      text,
      modelId: "eleven_turbo_v2_5",
      outputFormat: "mp3_44100_128",
    });

    // We may have left while ElevenLabs was working.
    if ((connection.state.status as VoiceConnectionStatus) === VoiceConnectionStatus.Destroyed) {
      await audio.cancel();
      return;
    }

    // stream() returns a Web ReadableStream; @discordjs/voice needs a Node Readable
    player.play(
      createAudioResource(Readable.fromWeb(audio as any), { inputType: StreamType.Arbitrary })
    );
    await entersState(player, AudioPlayerStatus.Idle, 300_000);
    console.error("TTS: finished playing");
  };
}
