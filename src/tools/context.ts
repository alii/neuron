import type { Config } from "../config.ts";
import type { Discord } from "../discord/client.ts";
import type { EventBuffer } from "../events/buffer.ts";
import type { Responder } from "../mcp/respond.ts";
import type { VoiceAgents } from "../voice/agents.ts";
import type { VoiceSessions } from "../voice/sessions.ts";

/** Everything a tool may use. Tools get it passed in, and import no state. */
export interface ToolContext {
  readonly successResponse: Responder["successResponse"];
  readonly formatError: Responder["formatError"];
  readonly config: Config;
  readonly getDiscordClient: Discord["getClient"];
  readonly events: EventBuffer;
  readonly voice: VoiceSessions;
  readonly agents: VoiceAgents;
}
