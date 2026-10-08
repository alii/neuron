import {
  EndBehaviorType,
  type VoiceConnection,
  createAudioResource,
  createAudioPlayer,
  AudioPlayerStatus,
  StreamType,
  type AudioPlayer,
} from "@discordjs/voice";
import { WebSocketConnection } from "@elevenlabs/client";
import type { IncomingSocketEvent } from "@elevenlabs/client";
import { PassThrough } from "stream";
import { opus } from "prism-media";
import { push as pushEvent } from "./event-buffer.ts";
import { getSession } from "./voice.ts";

interface ConvAISession {
  guildId: string;
  agentId: string;
  connection: WebSocketConnection;
  userSubscriptions: Map<string, { destroy: () => void }>;
  active: boolean;
  lastInterruptTimestamp: number;
  silenceInterval: ReturnType<typeof setInterval> | null;
}

const convaiSessions = new Map<string, ConvAISession>();

async function getSignedUrl(agentId: string, apiKey: string): Promise<string> {
  const res = await fetch(
    `https://api.elevenlabs.io/v1/convai/conversation/get-signed-url?agent_id=${agentId}`,
    {
      method: "GET",
      headers: { "xi-api-key": apiKey },
    }
  );
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Failed to get signed URL (${res.status}): ${body}`);
  }
  const data = (await res.json()) as { signed_url: string };
  return data.signed_url;
}

/**
 * Generate a buffer of silence at the given sample rate (mono, 16-bit).
 * 100ms of silence = sampleRate/10 samples * 2 bytes each.
 */
function generateSilence(sampleRate: number, durationMs: number): string {
  const samples = Math.floor((sampleRate * durationMs) / 1000);
  const buf = Buffer.alloc(samples * 2); // 16-bit = 2 bytes, all zeros = silence
  return buf.toString("base64");
}

/**
 * Start a real-time conversational AI session in the voice channel.
 * The bot listens to all users, sends audio to ElevenLabs ConvAI,
 * and plays agent responses back.
 */
export async function startConvAI(
  guildId: string,
  agentId: string,
  overrides?: {
    prompt?: string;
    firstMessage?: string;
    language?: string;
  }
): Promise<{ conversationId: string }> {
  const voiceSession = getSession(guildId);
  if (!voiceSession) {
    throw new Error("Bot must be in a voice channel first. Use discord_join_voice.");
  }

  // stop existing convai session if any
  if (convaiSessions.has(guildId)) {
    await stopConvAI(guildId);
  }

  const apiKey = process.env.ELEVENLABS_API_KEY;
  if (!apiKey) {
    throw new Error("ELEVENLABS_API_KEY environment variable is not set.");
  }

  console.error(`ConvAI: connecting to agent ${agentId}...`);

  // Get a signed URL first -- the bearer subprotocol doesn't work with API keys
  const signedUrl = await getSignedUrl(agentId, apiKey);
  console.error(`ConvAI: got signed URL`);

  const wsConn = await WebSocketConnection.create({
    signedUrl,
    connectionType: "websocket" as const,
    overrides: {
      agent: {
        prompt: overrides?.prompt ? { prompt: overrides.prompt } : undefined,
        firstMessage: overrides?.firstMessage,
        language: overrides?.language as any,
      },
    },
  });

  console.error(`ConvAI: connected! conversationId=${wsConn.conversationId}`);
  console.error(
    `ConvAI: input format: ${wsConn.inputFormat.format}_${wsConn.inputFormat.sampleRate}`
  );
  console.error(
    `ConvAI: output format: ${wsConn.outputFormat.format}_${wsConn.outputFormat.sampleRate}`
  );

  pushEvent({
    type: "voice_agent_connected",
    timestamp: new Date().toISOString(),
    guildId,
    conversationId: wsConn.conversationId,
    inputFormat: `${wsConn.inputFormat.format}_${wsConn.inputFormat.sampleRate}`,
    outputFormat: `${wsConn.outputFormat.format}_${wsConn.outputFormat.sampleRate}`,
  });

  const session: ConvAISession = {
    guildId,
    agentId,
    connection: wsConn,
    userSubscriptions: new Map(),
    active: true,
    lastInterruptTimestamp: 0,
    silenceInterval: null,
  };

  convaiSessions.set(guildId, session);

  // Hook into the raw WebSocket for debug logging
  const rawSocket = (wsConn as any).socket;
  if (rawSocket) {
    rawSocket.addEventListener("close", (e: any) => {
      console.error(
        `ConvAI: RAW WebSocket close event - code=${e.code} reason="${e.reason}" wasClean=${e.wasClean}`
      );
      pushEvent({
        type: "voice_agent_debug",
        timestamp: new Date().toISOString(),
        guildId,
        debug: `RAW WS close: code=${e.code} reason="${e.reason}" wasClean=${e.wasClean}`,
      });
    });
    rawSocket.addEventListener("error", (e: any) => {
      console.error(`ConvAI: RAW WebSocket error event:`, e.message ?? e);
      pushEvent({
        type: "voice_agent_debug",
        timestamp: new Date().toISOString(),
        guildId,
        debug: `RAW WS error: ${e.message ?? JSON.stringify(e)}`,
      });
    });
  }

  // Handle incoming messages from ElevenLabs
  // Register IMMEDIATELY to avoid losing queued messages
  wsConn.onMessage((event: IncomingSocketEvent) => {
    try {
      handleIncomingEvent(session, event);
    } catch (err) {
      console.error("ConvAI: error handling event:", err);
    }
  });

  // Flush any messages that arrived between create() and onMessage()
  // The SDK queues them in connection.queue
  const conn = wsConn as any;
  if (conn.queue && Array.isArray(conn.queue)) {
    const queued = conn.queue.splice(0);
    for (const event of queued) {
      try {
        handleIncomingEvent(session, event);
      } catch (err) {
        console.error("ConvAI: error handling queued event:", err);
      }
    }
    if (queued.length > 0) {
      console.error(`ConvAI: flushed ${queued.length} queued message(s)`);
    }
  }

  wsConn.onDisconnect((details) => {
    const d = details as any;
    // Dump everything we can about the disconnect
    const debugInfo = {
      reason: d.reason,
      message: d.message,
      closeCode: d.closeCode,
      closeReason: d.closeReason,
      context: d.context ? String(d.context) : undefined,
      allKeys: Object.keys(d),
      fullDump: JSON.stringify(
        details,
        (key, val) => {
          if (key === "context" && val instanceof Event) {
            return { type: val.type, ...(val as any) };
          }
          return val;
        },
        2
      ),
    };
    console.error("ConvAI: DISCONNECT DEBUG:", JSON.stringify(debugInfo, null, 2));
    cleanup(guildId);
    pushEvent({
      type: "voice_agent_disconnected",
      timestamp: new Date().toISOString(),
      guildId,
      ...debugInfo,
    });
  });

  // Send silence periodically when no one is speaking.
  // ElevenLabs disconnects after 60s of no audio (transport_receive_timeout).
  // 200ms of silence every 3 seconds keeps the connection alive.
  const silenceB64 = generateSilence(wsConn.inputFormat.sampleRate, 200);
  let silenceCount = 0;
  session.silenceInterval = setInterval(() => {
    if (!session.active) return;
    // Only send silence if no user is currently streaming audio
    if (session.userSubscriptions.size === 0) {
      try {
        session.connection.sendMessage({ user_audio_chunk: silenceB64 } as any);
        silenceCount++;
        if (silenceCount % 5 === 1) {
          // Log every 5th silence send (~15s)
          console.error(`ConvAI: sent silence keepalive #${silenceCount}`);
        }
      } catch (e) {
        console.error("ConvAI: failed to send silence keepalive:", e);
      }
    }
  }, 3000);

  // Start listening to users in the voice channel
  startListeningToUsers(session, voiceSession.connection);

  return { conversationId: wsConn.conversationId };
}

/**
 * Stop the conversational AI session.
 */
export async function stopConvAI(guildId: string): Promise<boolean> {
  const session = convaiSessions.get(guildId);
  if (!session) return false;

  session.active = false;

  // Stop silence keepalive
  if (session.silenceInterval) {
    clearInterval(session.silenceInterval);
    session.silenceInterval = null;
  }

  // Destroy all user audio subscriptions
  for (const [userId, sub] of session.userSubscriptions) {
    sub.destroy();
    console.error(`ConvAI: unsubscribed from user ${userId}`);
  }
  session.userSubscriptions.clear();

  // Close WebSocket
  try {
    session.connection.close();
  } catch (e) {
    console.error("ConvAI: error closing connection:", e);
  }

  convaiSessions.delete(guildId);
  console.error(`ConvAI: session stopped for guild ${guildId}`);
  return true;
}

export function getConvAISession(guildId: string) {
  const session = convaiSessions.get(guildId);
  if (!session) return null;
  return {
    agentId: session.agentId,
    conversationId: session.connection.conversationId,
    active: session.active,
    listeningToUsers: session.userSubscriptions.size,
  };
}

// ---- Audio pipeline: Discord -> ElevenLabs ----

function startListeningToUsers(session: ConvAISession, voiceConn: VoiceConnection) {
  const receiver = voiceConn.receiver;
  const targetSampleRate = session.connection.inputFormat.sampleRate;

  // Listen for new speakers
  receiver.speaking.on("start", (userId: string) => {
    if (!session.active) return;
    if (session.userSubscriptions.has(userId)) return;

    console.error(`ConvAI: user ${userId} started speaking, subscribing...`);

    const opusStream = receiver.subscribe(userId, {
      end: {
        behavior: EndBehaviorType.AfterInactivity,
        duration: 1000, // 1s of silence before ending stream (was 300ms, too aggressive)
      },
    });

    // Opus -> PCM 48kHz stereo -> PCM 16kHz mono -> base64 -> ElevenLabs
    const decoder = new opus.Decoder({
      rate: 48000,
      channels: 2,
      frameSize: 960,
    });

    const downsampler = new Downsampler(48000, 2, targetSampleRate, 1);

    decoder.on("data", (pcm48k: Buffer) => {
      if (!session.active) return;
      const pcmTarget = downsampler.process(pcm48k);
      if (pcmTarget.length > 0) {
        const b64 = pcmTarget.toString("base64");
        try {
          session.connection.sendMessage({ user_audio_chunk: b64 } as any);
        } catch {
          // connection might be closed
        }
      }
    });

    opusStream.pipe(decoder);

    opusStream.on("end", () => {
      console.error(`ConvAI: user ${userId} stopped speaking`);
      session.userSubscriptions.delete(userId);
      decoder.destroy();
    });

    opusStream.on("error", (err: Error) => {
      console.error(`ConvAI: opus stream error for user ${userId}:`, err.message);
      session.userSubscriptions.delete(userId);
    });

    session.userSubscriptions.set(userId, {
      destroy: () => {
        opusStream.destroy();
        decoder.destroy();
      },
    });
  });
}

// ---- Audio pipeline: ElevenLabs -> Discord ----

// Per-guild streaming playback state
const agentStreams = new Map<string, { passthrough: PassThrough; player: AudioPlayer }>();

function ensurePlaybackStream(session: ConvAISession): PassThrough {
  const existing = agentStreams.get(session.guildId);
  if (existing) return existing.passthrough;

  const voiceSession = getSession(session.guildId);
  if (!voiceSession) throw new Error("No voice session");

  // PassThrough stream we continuously write upsampled PCM into
  const passthrough = new PassThrough();

  const resource = createAudioResource(passthrough, {
    inputType: StreamType.Raw, // raw s16le pcm 48kHz stereo
  });

  // Dedicated player for ConvAI -- separate from the TTS player
  const player = createAudioPlayer();
  voiceSession.connection.subscribe(player);
  player.play(resource);

  player.on("error", (err) => {
    console.error("ConvAI playback error:", err);
    agentStreams.delete(session.guildId);
  });

  player.on(AudioPlayerStatus.Idle, () => {
    // Stream ended (passthrough was closed)
    agentStreams.delete(session.guildId);
    // Re-subscribe the original TTS player
    voiceSession.connection.subscribe(voiceSession.player);
  });

  agentStreams.set(session.guildId, { passthrough, player });
  console.error("ConvAI: playback stream started");
  return passthrough;
}

function handleIncomingEvent(session: ConvAISession, event: IncomingSocketEvent) {
  const ev = event as any;
  const type: string = ev.type ?? (ev.audio_event ? "audio" : "unknown");

  if (type === "audio") {
    handleAgentAudio(session, ev);
  } else if (type === "user_transcript") {
    handleUserTranscript(session, ev);
  } else if (type === "agent_response") {
    handleAgentResponse(session, ev);
  } else if (type === "interruption") {
    handleInterruption(session, ev);
  } else if (type === "ping") {
    // MUST respond to pings or ElevenLabs kills the connection
    const eventId = ev.ping_event?.event_id;
    const pingMs = ev.ping_event?.ping_ms;
    console.error(`ConvAI: ping received (event_id=${eventId}, ping_ms=${pingMs}), sending pong`);
    session.connection.sendMessage({ type: "pong", event_id: eventId } as any);
  } else if (type === "agent_response_correction") {
    console.error("ConvAI: agent response corrected");
  } else if (type === "agent_tool_response") {
    // Handle end_call tool -- agent decided to end the conversation
    if (ev.agent_tool_response?.tool_name === "end_call") {
      console.error("ConvAI: agent ended the call");
      cleanup(session.guildId);
      pushEvent({
        type: "voice_agent_disconnected",
        timestamp: new Date().toISOString(),
        guildId: session.guildId,
        reason: "agent",
        message: "Agent ended the call",
      });
    }
  } else if (type === "error") {
    const errEvent = ev.error_event ?? ev;
    console.error("ConvAI: error event:", JSON.stringify(errEvent));

    // max_duration_exceeded means we should disconnect
    if (errEvent.error_type === "max_duration_exceeded") {
      console.error("ConvAI: max duration exceeded, ending session");
      cleanup(session.guildId);
    }

    pushEvent({
      type: "voice_agent_error",
      timestamp: new Date().toISOString(),
      guildId: session.guildId,
      error: errEvent,
    });
  } else if (type === "conversation_initiation_metadata" || type === "asr_initiation_metadata") {
    // Metadata events -- just acknowledge
    console.error(`ConvAI: received ${type}`);
  } else if (type === "vad_score") {
    // Voice activity detection score -- ignore
  } else if (type === "tentative_user_transcript" || type === "internal_tentative_agent_response") {
    // Interim/tentative results -- ignore
  } else {
    console.error(`ConvAI: unhandled event type=${type}`);
  }
}

function handleAgentAudio(session: ConvAISession, event: any) {
  const audioB64 = event.audio_event?.audio_base_64;
  if (!audioB64) return;

  // Filter out audio from before the last interruption
  const eventId = event.audio_event?.event_id ?? 0;
  if (eventId <= session.lastInterruptTimestamp) return;

  // Decode base64 to PCM buffer at agent's output sample rate
  const pcmBuffer = Buffer.from(audioB64, "base64");

  // Upsample to 48kHz stereo for Discord
  const outputRate = session.connection.outputFormat.sampleRate;
  const upsampled = upsampleToDiscord(pcmBuffer, outputRate);

  try {
    const stream = ensurePlaybackStream(session);
    stream.write(upsampled);
  } catch {
    // voice session gone
  }
}

function handleUserTranscript(session: ConvAISession, event: any) {
  const transcript = event.user_transcription_event?.user_transcript;
  if (!transcript) return;
  console.error(`ConvAI: user said: "${transcript}"`);
  pushEvent({
    type: "voice_user_transcript",
    timestamp: new Date().toISOString(),
    guildId: session.guildId,
    transcript,
  });
}

function handleAgentResponse(session: ConvAISession, event: any) {
  const response = event.agent_response_event?.agent_response;
  if (!response) return;
  console.error(`ConvAI: agent response: "${response.slice(0, 80)}..."`);
  pushEvent({
    type: "voice_agent_response",
    timestamp: new Date().toISOString(),
    guildId: session.guildId,
    response,
  });
}

function handleInterruption(session: ConvAISession, event: any) {
  const eventId = event.interruption_event?.event_id ?? 0;
  console.error(`ConvAI: user interrupted agent (event_id=${eventId})`);

  // Track so we can filter stale audio chunks
  session.lastInterruptTimestamp = eventId;

  // Kill the current playback stream -- this stops audio immediately
  const existing = agentStreams.get(session.guildId);
  if (existing) {
    existing.player.stop();
    existing.passthrough.destroy();
    agentStreams.delete(session.guildId);
  }

  // Re-subscribe the original TTS player
  const voiceSession = getSession(session.guildId);
  if (voiceSession) {
    voiceSession.connection.subscribe(voiceSession.player);
  }
}

function cleanup(guildId: string) {
  const session = convaiSessions.get(guildId);
  if (session) {
    session.active = false;

    // Stop silence keepalive
    if (session.silenceInterval) {
      clearInterval(session.silenceInterval);
      session.silenceInterval = null;
    }

    for (const sub of session.userSubscriptions.values()) {
      sub.destroy();
    }
    session.userSubscriptions.clear();
  }
  convaiSessions.delete(guildId);

  // Clean up playback stream
  const stream = agentStreams.get(guildId);
  if (stream) {
    stream.player.stop();
    stream.passthrough.destroy();
    agentStreams.delete(guildId);
  }
}

// ---- Audio resampling utilities ----

/**
 * Downsample PCM audio from source rate/channels to target rate/mono.
 * Simple nearest-neighbor -- not audiophile quality but fast and good enough for STT.
 */
class Downsampler {
  private ratio: number;
  private srcChannels: number;
  private dstChannels: number;

  constructor(srcRate: number, srcChannels: number, dstRate: number, dstChannels: number) {
    this.srcChannels = srcChannels;
    this.dstChannels = dstChannels;
    this.ratio = srcRate / dstRate;
  }

  process(input: Buffer): Buffer {
    const bytesPerSample = 2; // 16-bit
    const srcSamples = input.length / (bytesPerSample * this.srcChannels);
    const dstSamples = Math.floor(srcSamples / this.ratio);

    if (dstSamples === 0) return Buffer.alloc(0);

    const output = Buffer.alloc(dstSamples * bytesPerSample * this.dstChannels);

    for (let i = 0; i < dstSamples; i++) {
      const srcIdx = Math.floor(i * this.ratio);

      if (this.srcChannels === 2 && this.dstChannels === 1) {
        // Average stereo to mono
        const left = input.readInt16LE(srcIdx * 4);
        const right = input.readInt16LE(srcIdx * 4 + 2);
        const mono = Math.round((left + right) / 2);
        output.writeInt16LE(Math.max(-32768, Math.min(32767, mono)), i * 2);
      } else {
        const val = input.readInt16LE(srcIdx * bytesPerSample * this.srcChannels);
        output.writeInt16LE(val, i * bytesPerSample);
      }
    }

    return output;
  }
}

/**
 * Upsample mono PCM from source rate to 48kHz stereo for Discord.
 * Discord expects 48000Hz, 16-bit, signed, little-endian, stereo (2ch).
 */
function upsampleToDiscord(input: Buffer, srcRate: number): Buffer {
  const ratio = 48000 / srcRate;
  const srcSamples = input.length / 2; // 16-bit mono
  const dstSamples = Math.floor(srcSamples * ratio);

  // Output: 48kHz stereo = 4 bytes per sample
  const output = Buffer.alloc(dstSamples * 4);

  for (let i = 0; i < dstSamples; i++) {
    const srcIdx = Math.min(Math.floor(i / ratio), srcSamples - 1);
    const val = input.readInt16LE(srcIdx * 2);
    // Write same value to both channels (mono -> stereo)
    output.writeInt16LE(val, i * 4);
    output.writeInt16LE(val, i * 4 + 2);
  }

  return output;
}
