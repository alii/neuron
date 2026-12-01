import { Client, Events, GatewayIntentBits, Partials } from "discord.js";
import { required } from "../config.ts";

function createClient(): Client {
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

export interface Discord extends AsyncDisposable {
  /** Log in the first time, then give back the same client. */
  readonly getClient: () => Promise<Client>;
}

interface DiscordOptions {
  readonly token: string | undefined;
  /** Runs once logged in. What it gives back is disposed before the client is. */
  readonly onReady: (client: Client) => Disposable;
  readonly create?: () => Client;
}

export function createDiscord({ token, onReady, create = createClient }: DiscordOptions): Discord {
  const closing = new AbortController();
  let connecting: Promise<Client> | undefined;
  let current: Client | undefined;
  let listeners: Disposable | undefined;

  async function connect(): Promise<Client> {
    closing.signal.throwIfAborted();
    const botToken = required(token, "DISCORD_BOT_TOKEN");
    const client = create();
    current = client;

    const closed = Promise.withResolvers<never>();
    const onClose = () => closed.reject(new Error("The Discord connection is closed"));
    closing.signal.addEventListener("abort", onClose, { once: true });
    // Whoever is racing sees this rejection. Nobody else has to.
    closed.promise.catch(() => {});

    const ready = Promise.withResolvers<void>();
    client.once(Events.ClientReady, () => ready.resolve());

    try {
      await Promise.race([client.login(botToken), closed.promise]);
      await Promise.race([ready.promise, closed.promise]);
      listeners = onReady(client);
      console.error(`Discord bot logged in as ${client.user?.tag}`);
      return client;
    } catch (error) {
      await client.destroy();
      throw error;
    } finally {
      closing.signal.removeEventListener("abort", onClose);
    }
  }

  return {
    getClient() {
      // Forget a failed login so the next call can try again.
      connecting ??= connect().catch((error: unknown) => {
        connecting = undefined;
        throw error;
      });
      return connecting;
    },
    async [Symbol.asyncDispose]() {
      closing.abort(new Error("The Discord connection is closed"));
      listeners?.[Symbol.dispose]();
      listeners = undefined;
      await current?.destroy();
      current = undefined;
      connecting = undefined;
    },
  };
}
