const BYTES_PER_SAMPLE = 2; // 16-bit
const DISCORD_RATE = 48_000;

// Everything we run on is little-endian, which is what Discord wants.
const toBuffer = (samples: Int16Array): Buffer =>
  Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength);

/** Silence as base64 PCM, mono and 16-bit. */
export function generateSilence(sampleRate: number, durationMs: number): string {
  const samples = Math.floor((sampleRate * durationMs) / 1000);
  return Buffer.alloc(samples * BYTES_PER_SAMPLE).toString("base64");
}

/**
 * Turn Discord's 48kHz stereo PCM into mono at another rate. It takes the
 * nearest sample, which is fast and good enough for speech to text.
 */
export function downsampleFromDiscord(input: Buffer, rate: number): Buffer {
  const ratio = DISCORD_RATE / rate;
  const samples = Math.floor(input.length / (BYTES_PER_SAMPLE * 2) / ratio);
  return toBuffer(
    Int16Array.from({ length: samples }, (_, i) => {
      const from = Math.floor(i * ratio) * 4;
      return Math.round((input.readInt16LE(from) + input.readInt16LE(from + 2)) / 2);
    })
  );
}

/** Turn mono PCM at any rate into Discord's 48kHz stereo. */
export function upsampleToDiscord(input: Buffer, rate: number): Buffer {
  const ratio = DISCORD_RATE / rate;
  const inputSamples = Math.floor(input.length / BYTES_PER_SAMPLE);
  const samples = Math.floor(inputSamples * ratio);
  return toBuffer(
    Int16Array.from({ length: samples * 2 }, (_, i) => {
      // Both channels get the same sample.
      const from = Math.min(Math.floor(Math.floor(i / 2) / ratio), inputSamples - 1);
      return input.readInt16LE(from * BYTES_PER_SAMPLE);
    })
  );
}
