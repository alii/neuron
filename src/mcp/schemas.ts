import { z } from 'zod';

const embedFieldSchema = z.object({
  name: z.string().max(256),
  value: z.string().max(1024),
  inline: z.boolean().optional(),
});

export const embedSchema = z.object({
  title: z.string().max(256).optional(),
  description: z.string().max(4096).optional(),
  url: z.string().url().optional(),
  color: z.number().int().optional().describe('Decimal color value (e.g. 0xFF0000 for red)'),
  timestamp: z.string().optional().describe('ISO8601 timestamp'),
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
