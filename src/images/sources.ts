import type { ReadLocalFile } from "../mcp/server.ts";
import type { Client } from "discord.js";

// Each of these says which source failed, rather than giving a bare fetch error.

// Some image hosts (Wikimedia, certain CDNs) reject requests with no / a
// non-browser User-Agent. Send a current Chrome UA when downloading remote
// source images so those hosts serve us the bytes. Uses Chrome's "reduced"
// UA format (minor/build/patch frozen to .0.0.0).
const BROWSER_HEADERS: Record<string, string> = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
    "(KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36",
};

// Extract a short, human-readable message from an unknown thrown value, for
// embedding inside a larger source-specific error string.
function formatErr(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === "string") return err;
  return "unknown error";
}

export async function resolveAvatar(client: Client, userId: string): Promise<Buffer> {
  try {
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
export async function resolveUrl(url: string): Promise<Buffer> {
  try {
    const res = await fetch(url, { headers: BROWSER_HEADERS });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  } catch (err) {
    throw new Error(`Failed to fetch image URL ${url}: ${formatErr(err)}`, { cause: err });
  }
}
export async function resolveFile(readLocalFile: ReadLocalFile, path: string): Promise<Buffer> {
  try {
    return await readLocalFile(path);
  } catch (err) {
    throw new Error(`Failed to read image file ${path}: ${formatErr(err)}`, { cause: err });
  }
}
