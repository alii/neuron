import type { WebSocketConnection } from "@elevenlabs/client";
import { required, type Config } from "../config.ts";
import { createCell } from "../state/cell.ts";
import { withEntry, withoutKey } from "../state/immutable.ts";
import type { EventBuffer } from "../events/buffer.ts";
import { handleAgentEvent, type AgentEventHandlers } from "./agent-events.ts";
import {
  describeDisconnect,
  formatOf,
  onMessages,
  type AgentOverrides,
  type ConnectToAgent,
} from "./elevenlabs.ts";
import { listenToUsers } from "./listening.ts";
import { createPlayback } from "./playback.ts";
import { generateSilence, upsampleToDiscord } from "./resample.ts";
import type { VoiceSession, VoiceSessions } from "./sessions.ts";

interface Agent {
  readonly stop: () => void;
  readonly status: () => {
    agentId: string;
    conversationId: string;
    active: boolean;
    listeningToUsers: number;
  };
}

export interface VoiceAgents extends Disposable {
  readonly start: (
    guildId: string,
    agentId: string,
    overrides: AgentOverrides
  ) => Promise<{ conversationId: string }>;
  readonly stop: (guildId: string) => boolean;
  readonly status: (guildId: string) => ReturnType<Agent["status"]> | null;
}

interface VoiceAgentsOptions {
  readonly config: Config;
  readonly voice: Pick<VoiceSessions, "get">;
  readonly events: Pick<EventBuffer, "push">;
  readonly connectToAgent: ConnectToAgent;
}

// ElevenLabs hangs up after 60s without audio, so send a little silence.
const SILENCE_EVERY_MS = 3_000;
const SILENCE_MS = 200;

function runAgent(
  agentId: string,
  connection: WebSocketConnection,
  session: VoiceSession,
  report: AgentEventHandlers["report"],
  onStopped: () => void
): Agent {
  const stack = new DisposableStack();
  const interruptedAt = createCell(0);

  const stop = () => stack.dispose();
  const send = (message: object) => {
    if (stack.disposed) return;
    try {
      connection.sendMessage(message as any);
    } catch (error) {
      console.error("ConvAI: could not send:", error);
    }
  };

  // These come off in reverse, so the connection closes after all that uses it.
  stack.defer(onStopped);
  stack.defer(() => connection.close());
  const playback = stack.use(createPlayback(session));
  const listening = stack.use(
    listenToUsers(session.connection, connection.inputFormat.sampleRate, (user_audio_chunk) =>
      send({ user_audio_chunk })
    )
  );

  const silence = generateSilence(connection.inputFormat.sampleRate, SILENCE_MS);
  const timer = setInterval(() => {
    if (listening.count() === 0) send({ user_audio_chunk: silence });
  }, SILENCE_EVERY_MS);
  stack.defer(() => clearInterval(timer));

  stack.defer(session.onLeave(stop));

  connection.onDisconnect((details) => {
    const info = describeDisconnect(details);
    console.error("ConvAI: disconnected:", JSON.stringify(info));
    stop();
    report("voice_agent_disconnected", info);
  });

  onMessages(connection, (event) => {
    if (stack.disposed) return;
    handleAgentEvent(event, {
      onAudio(audio, eventId) {
        // Skip audio from before the last interruption.
        if (eventId <= interruptedAt.get()) return;
        playback.write(upsampleToDiscord(audio, connection.outputFormat.sampleRate));
      },
      onInterruption(eventId) {
        interruptedAt.update(() => eventId);
        playback.interrupt();
      },
      onPing: (event_id) => send({ type: "pong", event_id }),
      onEnd: stop,
      report,
    });
  });

  return {
    stop,
    status: () => ({
      agentId,
      conversationId: connection.conversationId,
      active: !stack.disposed,
      listeningToUsers: listening.count(),
    }),
  };
}

export function createVoiceAgents({
  config,
  voice,
  events,
  connectToAgent,
}: VoiceAgentsOptions): VoiceAgents {
  const agents = createCell<ReadonlyMap<string, Agent>>(new Map());

  const forget = (guildId: string) => void agents.update((now) => withoutKey(now, guildId));

  function stop(guildId: string): boolean {
    const agent = agents.get().get(guildId);
    if (!agent) return false;
    forget(guildId);
    agent.stop();
    console.error(`ConvAI: session stopped for guild ${guildId}`);
    return true;
  }

  return {
    async start(guildId, agentId, overrides) {
      const session = voice.get(guildId);
      if (!session) {
        throw new Error("Bot must be in a voice channel first. Use discord_join_voice.");
      }
      const apiKey = required(config.elevenLabsApiKey, "ELEVENLABS_API_KEY");
      stop(guildId);

      const connection = await connectToAgent(agentId, apiKey, overrides);
      // We may have left, or moved, while we were connecting.
      if (voice.get(guildId) !== session) {
        connection.close();
        throw new Error("The bot left the voice channel before the agent was ready.");
      }
      stop(guildId);

      const report: AgentEventHandlers["report"] = (type, data) =>
        events.push({ type, timestamp: new Date().toISOString(), guildId, ...data });
      report("voice_agent_connected", {
        conversationId: connection.conversationId,
        inputFormat: formatOf(connection.inputFormat),
        outputFormat: formatOf(connection.outputFormat),
      });

      const ended = new AbortController();
      const agent = runAgent(agentId, connection, session, report, () => {
        ended.abort();
        // Nothing else is added before the old one stops, so this one is ours.
        forget(guildId);
      });
      // A queued message can end the call before we get here.
      if (!ended.signal.aborted) agents.update((now) => withEntry(now, guildId, agent));
      return { conversationId: connection.conversationId };
    },
    stop,
    status: (guildId) => agents.get().get(guildId)?.status() ?? null,
    [Symbol.dispose]() {
      for (const guildId of agents.get().keys()) stop(guildId);
    },
  };
}
