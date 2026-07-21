import { z } from "zod";
import { drain, type DiscordEvent } from "./event-buffer.ts";

export const embedFieldSchema = z.object({
  name: z.string().max(256),
  value: z.string().max(1024),
  inline: z.boolean().optional(),
});

export const embedSchema = z.object({
  title: z.string().max(256).optional(),
  description: z.string().max(4096).optional(),
  url: z.string().url().optional(),
  color: z
    .number()
    .int()
    .optional()
    .describe("Decimal color value (e.g. 0xFF0000 for red)"),
  timestamp: z.string().optional().describe("ISO8601 timestamp"),
  footer: z
    .object({
      text: z.string().max(2048),
      icon_url: z.string().url().optional(),
    })
    .optional(),
  image: z.object({ url: z.string().url() }).optional(),
  thumbnail: z.object({ url: z.string().url() }).optional(),
  author: z
    .object({
      name: z.string().max(256),
      url: z.string().url().optional(),
      icon_url: z.string().url().optional(),
    })
    .optional(),
  fields: z.array(embedFieldSchema).max(25).optional(),
});

function attachEvents(content: { type: "text"; text: string }[]): { type: "text"; text: string }[] {
  const events = drain();
  if (events.length > 0) {
    content.push({
      type: "text" as const,
      text: `\n--- ${events.length} new Discord event(s) since last call ---\n${JSON.stringify(events, null, 2)}`,
    });
  }
  return content;
}

export function successResponse(data: unknown) {
  return {
    content: attachEvents([
      {
        type: "text" as const,
        text: JSON.stringify(data, null, 2),
      },
    ]),
  };
}

export function formatError(error: unknown) {
  let message: string;
  if (error instanceof Error) {
    // A DOMException AbortError also carries a numeric `code` (20 = ABORT_ERR),
    // which previously got mislabeled as "Discord API Error [20]". Aborts are
    // timeouts (e.g. the REST request timeout firing on a slow upload), not
    // Discord API errors — report them as such.
    const isAbort =
      error.name === "AbortError" ||
      error.name === "TimeoutError" ||
      (typeof DOMException !== "undefined" && error instanceof DOMException);
    const discordCode = (error as any).code;
    if (isAbort) {
      message = `Request timed out / was aborted: ${error.message}`;
    } else if (discordCode) {
      message = `Discord API Error [${discordCode}]: ${error.message}`;
    } else {
      message = error.message;
    }
  } else if (typeof error === "string") {
    message = error;
  } else {
    message = "An unknown error occurred";
  }

  return {
    content: attachEvents([{ type: "text" as const, text: message }]),
    isError: true,
  };
}
