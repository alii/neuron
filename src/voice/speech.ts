import {
  AudioPlayerStatus,
  createAudioResource,
  entersState,
  StreamType,
  VoiceConnectionStatus,
} from "@discordjs/voice";
import { Readable } from "node:stream";
import { failedResponse, fetchWithRetries } from "../net/retry.ts";
import { required, type Config } from "../config.ts";
import type { VoiceSession } from "./sessions.ts";

const ANSWER_WITHIN_MS = 240_000;

async function requestSpeech(config: Config, text: string): Promise<NonNullable<Response["body"]>> {
  const url = new URL(
    `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(config.elevenLabsVoiceId)}/stream`
  );
  url.searchParams.set("output_format", "mp3_44100_128");
  const apiKey = required(config.elevenLabsApiKey, "ELEVENLABS_API_KEY");

  const send = async () => {
    // Only wait this long for the answer to start. Playing it can take longer.
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ANSWER_WITHIN_MS);
    try {
      return await fetch(url, {
        method: "POST",
        headers: { "xi-api-key": apiKey, "Content-Type": "application/json" },
        body: JSON.stringify({ text, model_id: "eleven_turbo_v2_5" }),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  };
  const res = await fetchWithRetries(send);
  if (!res.ok) throw await failedResponse("ElevenLabs", res);
  if (!res.body) throw new Error("ElevenLabs returned no audio");
  return res.body;
}

/** Speak text with ElevenLabs. */
export function createSpeaker(config: Config) {
  return async function speakNow(
    { connection, player }: Pick<VoiceSession, "connection" | "player">,
    text: string
  ): Promise<void> {
    if (connection.state.status !== VoiceConnectionStatus.Ready) {
      throw new Error(`Voice connection is not ready (status: ${connection.state.status})`);
    }

    console.error(`TTS: generating speech for "${text.slice(0, 50)}..."`);
    const audio = await requestSpeech(config, text);

    // We may have left while ElevenLabs was working.
    if ((connection.state.status as VoiceConnectionStatus) === VoiceConnectionStatus.Destroyed) {
      await audio.cancel();
      return;
    }

    // fetch gives a Web ReadableStream; @discordjs/voice needs a Node Readable
    player.play(
      createAudioResource(Readable.fromWeb(audio as any), { inputType: StreamType.Arbitrary })
    );
    await entersState(player, AudioPlayerStatus.Idle, 300_000);
    console.error("TTS: finished playing");
  };
}
