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

export function registerAllTools(server: McpServer): void {
  registerGuildTools(server);
  registerMessageTools(server);
  registerChannelTools(server);
  registerThreadTools(server);
  registerForumTools(server);
  registerMemberTools(server);
  registerRoleTools(server);
  registerReactionTools(server);
  registerWebhookTools(server);
  registerEventTools(server);
  registerInviteTools(server);
  registerWaitTools(server);
  registerVoiceTools(server);
  registerImageTools(server);
  registerAvatarTools(server);
}
