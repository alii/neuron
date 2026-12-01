import type { Webhook } from "discord.js";
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { WebhookClient, type TextChannel } from "discord.js";
import { compact } from "../state/immutable.ts";
import type { ToolContext } from "./context.ts";
import { embedSchema } from "../mcp/schemas.ts";

const describeWebhook = (webhook: Webhook) => ({
  id: webhook.id,
  name: webhook.name,
  channelId: webhook.channelId,
  ownerId: webhook.owner?.id ?? null,
});

export function registerWebhookTools(
  server: McpServer,
  { client, successResponse, formatError }: ToolContext
): void {
  server.registerTool(
    "discord_create_webhook",
    {
      title: "Create Webhook",
      description: "Create a webhook for a channel. Returns the webhook ID, token, and URL.",
      inputSchema: z.object({
        channelId: z.string().describe("Channel ID to create the webhook in"),
        name: z.string().max(80).describe("Webhook name"),
        avatar: z.string().url().optional().describe("Avatar URL for the webhook"),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async ({ channelId, name, avatar }) => {
      try {
        const channel = (await client.channels.fetch(channelId)) as TextChannel;
        if (!channel || !("createWebhook" in channel))
          return formatError("Channel not found or does not support webhooks");

        const options = compact({ name, avatar: avatar || undefined });

        const webhook = await channel.createWebhook(options as any);
        return successResponse({
          id: webhook.id,
          token: webhook.token,
          url: webhook.url,
          name: webhook.name,
          channelId: webhook.channelId,
        });
      } catch (error) {
        return formatError(error);
      }
    }
  );

  server.registerTool(
    "discord_send_webhook_message",
    {
      title: "Send Webhook Message",
      description: "Send a message via a webhook. Allows custom username and avatar per message.",
      inputSchema: z.object({
        webhookId: z.string().describe("Webhook ID"),
        webhookToken: z.string().describe("Webhook token"),
        content: z.string().max(2000).describe("Message content"),
        username: z.string().optional().describe("Override display username"),
        avatarURL: z.string().url().optional().describe("Override display avatar URL"),
        embeds: z.array(embedSchema).optional().describe("Optional embeds"),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async ({ webhookId, webhookToken, content, username, avatarURL, embeds }) => {
      try {
        const webhookClient = new WebhookClient({ id: webhookId, token: webhookToken });
        const options = compact({
          content,
          username: username || undefined,
          avatarURL: avatarURL || undefined,
          embeds: embeds || undefined,
        });

        const msg = await webhookClient.send(options);
        webhookClient.destroy();
        return successResponse({ messageId: msg.id });
      } catch (error) {
        return formatError(error);
      }
    }
  );

  server.registerTool(
    "discord_delete_webhook",
    {
      title: "Delete Webhook",
      description: "Delete a webhook by its ID.",
      inputSchema: z.object({
        webhookId: z.string().describe("Webhook ID to delete"),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async ({ webhookId }) => {
      try {
        const webhook = await client.fetchWebhook(webhookId);
        await webhook.delete();
        return successResponse({ success: true, deletedWebhookId: webhookId });
      } catch (error) {
        return formatError(error);
      }
    }
  );

  server.registerTool(
    "discord_get_webhooks",
    {
      title: "Get Webhooks",
      description: "List a channel's webhooks. Tokens are left out.",
      inputSchema: z.object({ channelId: z.string().describe("Channel ID") }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ channelId }) => {
      try {
        const channel = await client.channels.fetch(channelId);
        if (!channel || !("fetchWebhooks" in channel))
          return formatError("Channel not found or does not support webhooks");
        const webhooks = await channel.fetchWebhooks();
        return successResponse(webhooks.map(describeWebhook));
      } catch (error) {
        return formatError(error);
      }
    }
  );
}
