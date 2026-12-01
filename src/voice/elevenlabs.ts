import { WebSocketConnection, type IncomingSocketEvent } from "@elevenlabs/client";

export interface AgentOverrides {
  readonly prompt?: string;
  readonly firstMessage?: string;
  readonly language?: string;
}

async function getSignedUrl(agentId: string, apiKey: string): Promise<string> {
  const url = new URL("https://api.elevenlabs.io/v1/convai/conversation/get-signed-url");
  url.searchParams.set("agent_id", agentId);
  const res = await fetch(url, { headers: { "xi-api-key": apiKey } });
  if (!res.ok) throw new Error(`Failed to get signed URL (${res.status}): ${await res.text()}`);
  const data = (await res.json()) as { signed_url: string };
  return data.signed_url;
}

export async function connectToAgent(
  agentId: string,
  apiKey: string,
  overrides: AgentOverrides
): Promise<WebSocketConnection> {
  console.error(`ConvAI: connecting to agent ${agentId}...`);
  // Get a signed URL first, because the bearer subprotocol doesn't take API keys.
  const signedUrl = await getSignedUrl(agentId, apiKey);
  const connection = await WebSocketConnection.create({
    signedUrl,
    connectionType: "websocket" as const,
    overrides: {
      agent: {
        prompt: overrides.prompt ? { prompt: overrides.prompt } : undefined,
        firstMessage: overrides.firstMessage,
        language: overrides.language as any,
      },
    },
  });
  console.error(`ConvAI: connected! conversationId=${connection.conversationId}`);
  return connection;
}

/** Get every message, with the ones the SDK queued before anyone was listening. */
export function onMessages(
  connection: WebSocketConnection,
  handle: (event: IncomingSocketEvent) => void
): void {
  const safely = (event: IncomingSocketEvent) => {
    try {
      handle(event);
    } catch (error) {
      console.error("ConvAI: error handling event:", error);
    }
  };
  connection.onMessage(safely);

  const { queue } = connection as unknown as { queue?: IncomingSocketEvent[] };
  if (Array.isArray(queue)) queue.splice(0).forEach(safely);
}

/** What we can say about why the connection closed. */
export function describeDisconnect(details: unknown) {
  const d = details as any;
  return {
    reason: d.reason,
    message: d.message,
    closeCode: d.closeCode,
    closeReason: d.closeReason,
    context: d.context ? String(d.context) : undefined,
  };
}

export const formatOf = ({ format, sampleRate }: { format: string; sampleRate: number }) =>
  `${format}_${sampleRate}`;
