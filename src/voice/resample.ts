const BYTES_PER_SAMPLE = 2; // 16-bit
const DISCORD_RATE = 48_000;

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
  const output = Buffer.alloc(samples * BYTES_PER_SAMPLE);

  for (let i = 0; i < samples; i++) {
    const from = Math.floor(i * ratio) * 4;
    const mono = Math.round((input.readInt16LE(from) + input.readInt16LE(from + 2)) / 2);
    output.writeInt16LE(mono, i * BYTES_PER_SAMPLE);
  }
  return output;
}

/** Turn mono PCM at any rate into Discord's 48kHz stereo. */
export function upsampleToDiscord(input: Buffer, rate: number): Buffer {
  const ratio = DISCORD_RATE / rate;
  const inputSamples = Math.floor(input.length / BYTES_PER_SAMPLE);
  const samples = Math.floor(inputSamples * ratio);
  const output = Buffer.alloc(samples * 4);

  for (let i = 0; i < samples; i++) {
    const from = Math.min(Math.floor(i / ratio), inputSamples - 1);
    const value = input.readInt16LE(from * BYTES_PER_SAMPLE);
    output.writeInt16LE(value, i * 4);
    output.writeInt16LE(value, i * 4 + 2);
  }
  return output;
}
