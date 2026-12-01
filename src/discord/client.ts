import { Client, Events, GatewayIntentBits, Partials } from "discord.js";

export function createClient(): Client {
  return new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.GuildMembers,
      GatewayIntentBits.MessageContent,
      GatewayIntentBits.GuildMessageReactions,
      GatewayIntentBits.GuildScheduledEvents,
      GatewayIntentBits.GuildInvites,
      GatewayIntentBits.GuildWebhooks,
      GatewayIntentBits.GuildVoiceStates,
      GatewayIntentBits.DirectMessages,
    ],
    // Without these, discord.js drops DMs, and drops reactions, edits and
    // deletes on messages sent before the bot started.
    partials: [Partials.Channel, Partials.Message, Partials.Reaction],
    // discord.js gives up on a request after 15s by default, which is too short
    // to upload a big image on a slow connection.
    rest: { timeout: 300_000 },
  });
}

interface ConnectOptions {
  readonly token: string;
  /** Stops a login that's still going. */
  readonly signal: AbortSignal;
  readonly createClient: () => Client;
}

/** Log in, and wait until Discord says we're ready. */
export async function connectDiscord({
  token,
  signal,
  createClient,
}: ConnectOptions): Promise<Client> {
  signal.throwIfAborted();
  const client = createClient();
  const stack = new DisposableStack();

  const stopped = Promise.withResolvers<never>();
  const onStop = () => stopped.reject(signal.reason);
  signal.addEventListener("abort", onStop, { once: true });
  stack.defer(() => signal.removeEventListener("abort", onStop));

  const ready = Promise.withResolvers<void>();
  client.once(Events.ClientReady, () => ready.resolve());

  try {
    await Promise.race([Promise.all([client.login(token), ready.promise]), stopped.promise]);
    console.error(`Discord bot logged in as ${client.user?.tag}`);
    return client;
  } catch (error) {
    await client.destroy();
    throw error;
  } finally {
    stack.dispose();
  }
}
