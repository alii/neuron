import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { AttachmentBuilder } from "discord.js";
import { join } from "node:path";
import { writeFile } from "node:fs/promises";
import { required } from "../config.ts";
import { generateImage } from "../images/openai.ts";
import { resolveAvatar, resolveFile, resolveUrl } from "../images/sources.ts";
import { compact } from "../state/immutable.ts";
import type { ToolContext } from "./context.ts";

export function registerImageTools(
  server: McpServer,
  { client, successResponse, formatError, readLocalFile, config }: ToolContext
): void {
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
      inputSchema: z.object({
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
      }),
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

        const sourceBuffers: Buffer[] = [
          ...(await Promise.all(userIds.map(async (id) => resolveAvatar(client, id)))),
          ...(await Promise.all(imageUrls.map(resolveUrl))),
          ...(await Promise.all(filepaths.map((path) => resolveFile(readLocalFile, path)))),
        ];

        const image = await generateImage({
          apiKey: required(config.openAiApiKey, "OPENAI_API_KEY"),
          prompt,
          model,
          size,
          mode:
            sourceBuffers.length > 0
              ? { kind: "edit", images: sourceBuffers }
              : { kind: "generate", quality },
        });
        const filename = `image-${Date.now()}.png`;

        if (channelId) {
          const channel = (await client.channels.fetch(channelId)) as any;
          if (!channel?.isTextBased())
            return formatError("Channel not found or is not a text channel");

          const attachment = new AttachmentBuilder(image, { name: filename });
          const options = compact({
            files: [attachment],
            reply: replyToMessageId ? { messageReference: replyToMessageId } : undefined,
          });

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
        const outDir = config.imageOutputDir;
        const filepath = join(outDir, filename);
        await writeFile(filepath, image);
        return successResponse({ posted: false, model, filepath, bytes: image.length });
      } catch (error) {
        return formatError(error);
      }
    }
  );
}
