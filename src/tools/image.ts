import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { AttachmentBuilder } from "discord.js";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeFile, readFile } from "node:fs/promises";
import { getDiscordClient } from "../discord-client.ts";
import { formatError, successResponse } from "../helpers.ts";

const OPENAI_IMAGE_ENDPOINT = "https://api.openai.com/v1/images/generations";
const OPENAI_IMAGE_EDIT_ENDPOINT = "https://api.openai.com/v1/images/edits";

// Some image hosts (Wikimedia, certain CDNs) reject requests with no / a
// non-browser User-Agent. Send a current Chrome UA when downloading remote
// source images so those hosts serve us the bytes. Uses Chrome's "reduced"
// UA format (minor/build/patch frozen to .0.0.0).
const BROWSER_HEADERS: Record<string, string> = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
    "(KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36",
};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// exponential backoff with jitter, capped at 30s
function backoffMs(attempt: number): number {
  return Math.min(30_000, 2 ** attempt * 1_000) + Math.floor(Math.random() * 1_000);
}

async function safeText(res: Response): Promise<string> {
  try {
    return (await res.text()).slice(0, 500);
  } catch {
    return res.statusText;
  }
}

// Extract a short, human-readable message from an unknown thrown value, for
// embedding inside a larger source-specific error string.
function formatErr(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === "string") return err;
  return "unknown error";
}

function requireApiKey(): string {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    throw new Error(
      "OPENAI_API_KEY environment variable is not set. " +
        "Add it to your .env file or the MCP configuration env field."
    );
  }
  return apiKey;
}

interface GenerateParams {
  prompt: string;
  model: string;
  size: string;
  quality?: string;
  // When provided, the image EDIT endpoint is used with these images as input.
  // One image → edits that image; multiple → combined per the prompt.
  sourceBuffers?: Buffer[];
}

// Calls OpenAI's image API and returns the resulting image bytes.
// When sourceBuffers is set, the EDIT endpoint is used (multipart form);
// otherwise the GENERATIONS endpoint is used (JSON body). Both retry on
// 429 / 5xx with exponential backoff; client errors fail fast.
// gpt-image-* models return base64; dall-e-* generations may return a URL.
// With 2+ source images, all are passed via the `image[]` form field and
// the model combines them according to the prompt.
async function generateImage(params: GenerateParams): Promise<Buffer> {
  const apiKey = requireApiKey();
  const sources = params.sourceBuffers ?? [];
  const isEdit = sources.length > 0;

  const maxAttempts = 4;
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let res: Response;
    try {
      if (isEdit) {
        // Rebuild the FormData on each attempt since the body stream is consumed.
        const form = new FormData();
        form.append("model", params.model);
        if (sources.length === 1) {
          // Single image: use the singular `image` field (back-compat).
          const blob = new Blob([new Uint8Array(sources[0] as Buffer)], {
            type: "image/png",
          });
          form.append("image", blob, "source.png");
        } else {
          // Multiple reference images: pass each via `image[]`. The model
          // combines them as described by the prompt.
          sources.forEach((buf, i) => {
            const blob = new Blob([new Uint8Array(buf)], { type: "image/png" });
            form.append("image[]", blob, `source-${i + 1}.png`);
          });
        }
        form.append("prompt", params.prompt);
        form.append("size", params.size);
        form.append("n", "1");
        // Do NOT set Content-Type manually; fetch sets the multipart boundary.
        res = await fetch(OPENAI_IMAGE_EDIT_ENDPOINT, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiKey}`,
          },
          body: form,
        });
      } else {
        const body: Record<string, unknown> = {
          model: params.model,
          prompt: params.prompt,
          size: params.size,
          n: 1,
        };
        if (params.quality) body.quality = params.quality;
        res = await fetch(OPENAI_IMAGE_ENDPOINT, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify(body),
        });
      }
    } catch (err) {
      lastError = err;
      if (attempt < maxAttempts) await sleep(backoffMs(attempt));
      continue;
    }

    if (res.ok) {
      const json = (await res.json()) as {
        data?: { b64_json?: string; url?: string }[];
      };
      const first = json.data?.[0];
      if (first?.b64_json) return Buffer.from(first.b64_json, "base64");
      if (first?.url) {
        const imgRes = await fetch(first.url);
        return Buffer.from(await imgRes.arrayBuffer());
      }
      throw new Error("OpenAI returned no image data");
    }

    if (res.status === 429 || res.status >= 500) {
      lastError = new Error(`OpenAI API ${res.status}: ${await safeText(res)}`);
      if (attempt < maxAttempts) await sleep(backoffMs(attempt));
      continue;
    }

    throw new Error(`OpenAI API ${res.status}: ${await safeText(res)}`);
  }

  throw lastError instanceof Error ? lastError : new Error("Image generation failed after retries");
}

export function registerImageTools(server: McpServer): void {
  server.registerTool(
    "discord_generate_image",
    {
      title: "Generate Image",
      description:
        "Generate an image from a text prompt using OpenAI's image models (default gpt-image-2). " +
        "Can also EDIT/caption an existing input image (e.g. add meme captions): provide a source " +
        "image via sourceUserId (a Discord user's avatar), sourceImageUrl, or sourceFilepath, and " +
        "the prompt describes the edit. " +
        "To COMBINE multiple reference images in one call, pass arrays: sourceImageUrls, " +
        "sourceUserIds, and/or sourceFilepaths (mix-and-match allowed, up to 4 images total). " +
        "All resolved images are sent to the model together and merged per the prompt — refer to " +
        "them in order as 'image 1', 'image 2', etc. (e.g. 'use the style of image 1 and the " +
        "character from image 2'). " +
        "If channelId is provided, the image is posted to that Discord channel as a file attachment " +
        "(optionally as a reply); otherwise it is saved to disk and the file path is returned. " +
        "Note: image generation can take up to ~2 minutes for complex prompts.",
      inputSchema: {
        prompt: z
          .string()
          .min(1)
          .describe("Text description of the image to generate or the edit to apply"),
        sourceUserId: z
          .string()
          .optional()
          .describe("Discord user whose avatar is used as the input image to edit"),
        sourceImageUrl: z.string().url().optional().describe("URL of an input image to edit"),
        sourceFilepath: z.string().optional().describe("Local file path of an input image to edit"),
        sourceUserIds: z
          .array(z.string())
          .optional()
          .describe(
            "Multiple Discord users whose avatars are used as reference images, combined per the prompt"
          ),
        sourceImageUrls: z
          .array(z.string().url())
          .optional()
          .describe(
            "Multiple input image URLs used as reference images, combined per the prompt (refer to them as 'image 1', 'image 2', ...)"
          ),
        sourceFilepaths: z
          .array(z.string())
          .optional()
          .describe("Multiple local file paths used as reference images, combined per the prompt"),
        channelId: z
          .string()
          .optional()
          .describe("If set, post the generated image to this Discord channel as an attachment"),
        replyToMessageId: z
          .string()
          .optional()
          .describe("When posting to a channel, optionally reply to this message"),
        model: z
          .enum(["gpt-image-2", "gpt-image-1", "gpt-image-1-mini", "dall-e-3"])
          .default("gpt-image-2")
          .describe("OpenAI image model to use"),
        size: z
          .enum(["auto", "1024x1024", "1536x1024", "1024x1536"])
          .default("auto")
          .describe("Image dimensions (use 'auto' for gpt-image models)"),
        quality: z
          .enum(["auto", "low", "medium", "high"])
          .optional()
          .describe("Rendering quality for gpt-image models"),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async ({
      prompt,
      sourceUserId,
      sourceImageUrl,
      sourceFilepath,
      sourceUserIds,
      sourceImageUrls,
      sourceFilepaths,
      channelId,
      replyToMessageId,
      model,
      size,
      quality,
    }) => {
      try {
        // Collect every requested source, preserving a stable order so the
        // prompt's "image 1 / image 2" references line up: avatars, then URLs,
        // then filepaths. Singular params are merged with the array params.
        const userIds = [...(sourceUserId ? [sourceUserId] : []), ...(sourceUserIds ?? [])];
        const imageUrls = [...(sourceImageUrl ? [sourceImageUrl] : []), ...(sourceImageUrls ?? [])];
        const filepaths = [...(sourceFilepath ? [sourceFilepath] : []), ...(sourceFilepaths ?? [])];

        const MAX_SOURCES = 4;
        const totalSources = userIds.length + imageUrls.length + filepaths.length;
        if (totalSources > MAX_SOURCES) {
          return formatError(
            `Too many source images (${totalSources}); at most ${MAX_SOURCES} are supported per call.`
          );
        }

        // Resolve every source to image bytes. Each failure is reported with a
        // clear, source-specific message rather than a generic fetch error.
        async function resolveAvatar(userId: string): Promise<Buffer> {
          try {
            const client = await getDiscordClient();
            const u = await client.users.fetch(userId);
            const url = u.displayAvatarURL({ extension: "png", size: 512, forceStatic: true });
            const res = await fetch(url, { headers: BROWSER_HEADERS });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            return Buffer.from(await res.arrayBuffer());
          } catch (err) {
            throw new Error(`Failed to resolve avatar for user ${userId}: ${formatErr(err)}`, {
              cause: err,
            });
          }
        }
        async function resolveUrl(url: string): Promise<Buffer> {
          try {
            const res = await fetch(url, { headers: BROWSER_HEADERS });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            return Buffer.from(await res.arrayBuffer());
          } catch (err) {
            throw new Error(`Failed to fetch image URL ${url}: ${formatErr(err)}`, { cause: err });
          }
        }
        async function resolveFile(path: string): Promise<Buffer> {
          try {
            return await readFile(path);
          } catch (err) {
            throw new Error(`Failed to read image file ${path}: ${formatErr(err)}`, { cause: err });
          }
        }

        const sourceBuffers: Buffer[] = [
          ...(await Promise.all(userIds.map(resolveAvatar))),
          ...(await Promise.all(imageUrls.map(resolveUrl))),
          ...(await Promise.all(filepaths.map(resolveFile))),
        ];

        const image = await generateImage({
          prompt,
          model,
          size,
          quality,
          sourceBuffers: sourceBuffers.length > 0 ? sourceBuffers : undefined,
        });
        const filename = `image-${Date.now()}.png`;

        if (channelId) {
          const client = await getDiscordClient();
          const channel = (await client.channels.fetch(channelId)) as any;
          if (!channel?.isTextBased())
            return formatError("Channel not found or is not a text channel");

          const attachment = new AttachmentBuilder(image, { name: filename });
          const options: Record<string, unknown> = { files: [attachment] };
          if (replyToMessageId) options.reply = { messageReference: replyToMessageId };

          const msg = await channel.send(options);
          return successResponse({
            posted: true,
            channelId,
            messageId: msg.id,
            url: msg.url,
            model,
            bytes: image.length,
          });
        }

        // No channel: save to disk and return the path (avoids dumping a huge
        // base64 blob into the tool response).
        const outDir = process.env.IMAGE_OUTPUT_DIR || tmpdir();
        const filepath = join(outDir, filename);
        await writeFile(filepath, image);
        return successResponse({ posted: false, model, filepath, bytes: image.length });
      } catch (error) {
        return formatError(error);
      }
    }
  );
}
