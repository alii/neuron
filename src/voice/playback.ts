import {
  AudioPlayerStatus,
  createAudioPlayer,
  createAudioResource,
  StreamType,
} from "@discordjs/voice";
import { PassThrough } from "node:stream";
import { createCell } from "../state/cell.ts";
import type { VoiceSession } from "./sessions.ts";

interface Playback extends Disposable {
  /** Play 48kHz stereo PCM, after whatever is playing already. */
  readonly write: (pcm: Buffer) => void;
  /** Stop what's playing. The next write starts again. */
  readonly interrupt: () => void;
}

const stopped = () => null;

/** Play the agent's audio on a player of its own, then give the channel back to TTS. */
export function createPlayback({
  connection,
  player: ttsPlayer,
}: Pick<VoiceSession, "connection" | "player">): Playback {
  const playing = createCell<{ readonly input: PassThrough; readonly stop: () => void } | null>(
    null
  );

  function start(): PassThrough {
    const input = new PassThrough();
    const player = createAudioPlayer();

    const end = () => {
      if (playing.get()?.input !== input) return;
      playing.update(stopped);
      player.stop(true);
      input.destroy();
      connection.subscribe(ttsPlayer);
    };

    player.on("error", (error) => {
      console.error("ConvAI playback error:", error);
      end();
    });
    player.on(AudioPlayerStatus.Idle, end);

    connection.subscribe(player);
    player.play(createAudioResource(input, { inputType: StreamType.Raw }));
    playing.update(() => ({ input, stop: end }));
    console.error("ConvAI: playback stream started");
    return input;
  }

  const interrupt = () => playing.get()?.stop();

  return {
    write: (pcm) => void (playing.get()?.input ?? start()).write(pcm),
    interrupt,
    [Symbol.dispose]: interrupt,
  };
}
