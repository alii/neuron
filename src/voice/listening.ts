import { EndBehaviorType, type VoiceConnection } from "@discordjs/voice";
import { opus } from "prism-media";
import { createCell } from "../state/cell.ts";
import { withEntry, withoutKey } from "../state/immutable.ts";
import { downsampleFromDiscord } from "./resample.ts";

interface Listening extends Disposable {
  /** How many people are talking right now. */
  readonly count: () => number;
}

/** Send what people say to `onAudio`, as base64 mono PCM at `sampleRate`. */
export function listenToUsers(
  { receiver }: Pick<VoiceConnection, "receiver">,
  sampleRate: number,
  onAudio: (base64: string) => void
): Listening {
  const users = createCell<ReadonlyMap<string, () => void>>(new Map());

  function onStart(userId: string): void {
    if (users.get().has(userId)) return;
    console.error(`ConvAI: user ${userId} started speaking, subscribing...`);

    const input = receiver.subscribe(userId, {
      end: { behavior: EndBehaviorType.AfterInactivity, duration: 1000 },
    });
    const decoder = new opus.Decoder({ rate: 48000, channels: 2, frameSize: 960 });

    const stop = () => {
      if (users.get().get(userId) !== stop) return;
      users.update((now) => withoutKey(now, userId));
      input.destroy();
      decoder.destroy();
    };
    users.update((now) => withEntry(now, userId, stop));

    decoder.on("data", (pcm: Buffer) => {
      const audio = downsampleFromDiscord(pcm, sampleRate);
      if (audio.length > 0) onAudio(audio.toString("base64"));
    });
    const onError = (error: Error) => {
      console.error(`ConvAI: audio error for user ${userId}:`, error.message);
      stop();
    };
    decoder.on("error", onError);
    input.on("error", onError);
    input.on("end", stop);
    input.pipe(decoder);
  }

  receiver.speaking.on("start", onStart);

  return {
    count: () => users.get().size,
    [Symbol.dispose]() {
      receiver.speaking.off("start", onStart);
      for (const stop of users.get().values()) stop();
    },
  };
}
