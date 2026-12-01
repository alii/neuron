import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerGuildTools } from "./guilds.ts";
import { registerMessageTools } from "./messages.ts";
import { registerChannelTools } from "./channels.ts";
import { registerThreadTools } from "./threads.ts";
import { registerForumTools } from "./forums.ts";
import { registerMemberTools } from "./members.ts";
import { registerRoleTools } from "./roles.ts";
import { registerReactionTools } from "./reactions.ts";
import { registerWebhookTools } from "./webhooks.ts";
import { registerEventTools } from "./events.ts";
import { registerInviteTools } from "./invites.ts";
import { registerWaitTools } from "./wait.ts";
import { registerVoiceTools } from "./voice.ts";
import { registerImageTools } from "./image.ts";
import { registerAvatarTools } from "./avatar.ts";
import { registerFileTools } from "./files.ts";
import { registerSearchTools } from "./search.ts";
import { registerPollTools } from "./polls.ts";
import { registerEmojiTools } from "./emojis.ts";
import { registerModerationTools } from "./moderation.ts";
import { registerPermissionTools } from "./permissions.ts";
import type { ToolContext } from "./context.ts";

const registrations = [
  registerGuildTools,
  registerMessageTools,
  registerChannelTools,
  registerThreadTools,
  registerForumTools,
  registerMemberTools,
  registerRoleTools,
  registerReactionTools,
  registerWebhookTools,
  registerEventTools,
  registerInviteTools,
  registerWaitTools,
  registerVoiceTools,
  registerImageTools,
  registerAvatarTools,
  registerFileTools,
  registerSearchTools,
  registerPollTools,
  registerEmojiTools,
  registerModerationTools,
  registerPermissionTools,
] as const;

export function registerAllTools(server: McpServer, context: ToolContext): void {
  for (const register of registrations) register(server, context);
}
