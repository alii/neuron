import type { Client } from "discord.js";
import type { Config } from "../config.ts";
import type { EventBuffer } from "../events/buffer.ts";
import type { Responder } from "../mcp/respond.ts";
import type { ReadLocalFile } from "../mcp/server.ts";
import type { TaskStore } from "../mcp/tasks.ts";
import type { VoiceAgents } from "../voice/agents.ts";
import type { VoiceSessions } from "../voice/sessions.ts";

/** Everything a tool may use. Tools get it passed in, and import no state. */
export interface ToolContext {
  readonly successResponse: Responder["successResponse"];
  readonly plainResponse: Responder["plainResponse"];
  readonly formatError: Responder["formatError"];
  readonly readLocalFile: ReadLocalFile;
  readonly config: Config;
  readonly client: Client;
  readonly events: EventBuffer;
  readonly tasks: TaskStore;
  readonly voice: VoiceSessions;
  readonly agents: VoiceAgents;
}
