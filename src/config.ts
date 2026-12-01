import { existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { parseEnv } from "node:util";

export interface Config {
  readonly discordToken: string | undefined;
  readonly elevenLabsApiKey: string | undefined;
  readonly elevenLabsVoiceId: string;
  readonly openAiApiKey: string | undefined;
  readonly imageOutputDir: string;
}

type Env = Readonly<Record<string, string | undefined>>;

// The MCP host may start us from another folder, so Bun's own .env loading
// can't be relied on. What's in the environment wins over the file.
export function readEnv(env: Env, envFile: string): Env {
  const file = existsSync(envFile) ? parseEnv(readFileSync(envFile, "utf8")) : {};
  return { ...file, ...env };
}

export function loadConfig(env: Env): Config {
  return {
    discordToken: env.DISCORD_BOT_TOKEN,
    elevenLabsApiKey: env.ELEVENLABS_API_KEY,
    elevenLabsVoiceId: env.ELEVENLABS_VOICE_ID ?? "j05EIz3iI3JmBTWC3CsA",
    openAiApiKey: env.OPENAI_API_KEY,
    imageOutputDir: env.IMAGE_OUTPUT_DIR || tmpdir(),
  };
}

/** Say which variable is missing, and where to put it. */
export function required(value: string | undefined, name: string): string {
  if (value) return value;
  throw new Error(
    `${name} environment variable is not set. Add it to your .env file or the MCP configuration env field.`
  );
}
