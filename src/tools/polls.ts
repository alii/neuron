import type { PartialPollAnswer } from "discord.js";
import type { PollAnswer } from "discord.js";
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { ToolContext } from "./context.ts";

const toAnswer = (text: string) => ({ text });

const describeAnswer = (answer: PollAnswer | PartialPollAnswer) => ({
  id: answer.id,
  text: answer.text,
  votes: answer.voteCount,
});

export function registerPollTools(
  server: McpServer,
  { client, successResponse, formatError }: ToolContext
): void {
  server.registerTool(
    "discord_create_poll",
    {
      title: "Create Poll",
      description: "Post a poll in a channel.",
      inputSchema: z.object({
        channelId: z.string().describe("Channel ID"),
        question: z.string().min(1).max(300).describe("Poll question"),
        answers: z
          .array(z.string().min(1).max(55))
          .min(1)
          .max(10)
          .describe("Answers to choose from (1-10)"),
        durationHours: z
          .number()
          .int()
          .min(1)
          .max(768)
          .default(24)
          .describe("How long the poll runs, in hours"),
        allowMultiselect: z
          .boolean()
          .default(false)
          .describe("Let people pick more than one answer"),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async ({ channelId, question, answers, durationHours, allowMultiselect }) => {
      try {
        const channel = await client.channels.fetch(channelId);
        if (!channel?.isSendable())
          return formatError("Channel not found or the bot can't send messages there");
        const msg = await channel.send({
          poll: {
            question: { text: question },
            answers: answers.map(toAnswer),
            duration: durationHours,
            allowMultiselect,
          },
        });
        return successResponse({ messageId: msg.id, url: msg.url });
      } catch (error) {
        return formatError(error);
      }
    }
  );

  server.registerTool(
    "discord_get_poll",
    {
      title: "Get Poll",
      description: "Get a poll's answers and vote counts.",
      inputSchema: z.object({
        channelId: z.string().describe("Channel ID"),
        messageId: z.string().describe("Message ID"),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ channelId, messageId }) => {
      try {
        const channel = await client.channels.fetch(channelId);
        if (!channel?.isTextBased())
          return formatError("Channel not found or is not a text channel");
        const { poll } = await channel.messages.fetch({ message: messageId, force: true });
        if (!poll) return formatError("That message has no poll");
        return successResponse({
          question: poll.question.text,
          answers: poll.answers.map(describeAnswer),
          expiresAt: poll.expiresAt?.toISOString() ?? null,
          finalized: poll.resultsFinalized,
        });
      } catch (error) {
        return formatError(error);
      }
    }
  );

  server.registerTool(
    "discord_end_poll",
    {
      title: "End Poll",
      description: "End one of the bot's own polls early.",
      inputSchema: z.object({
        channelId: z.string().describe("Channel ID"),
        messageId: z.string().describe("Message ID"),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async ({ channelId, messageId }) => {
      try {
        const channel = await client.channels.fetch(channelId);
        if (!channel?.isTextBased())
          return formatError("Channel not found or is not a text channel");
        await channel.messages.endPoll(messageId);
        return successResponse({ success: true, endedPollMessageId: messageId });
      } catch (error) {
        return formatError(error);
      }
    }
  );
}
