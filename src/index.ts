import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { fileURLToPath } from "node:url";
import { PassThrough } from "node:stream";
import { startApp } from "./app.ts";
import { loadConfig } from "./config.ts";
import { createClient } from "./discord/client.ts";
import { connectToAgent } from "./voice/elevenlabs.ts";

const stopping = new AbortController();
const stopped = Promise.withResolvers<void>();

function stop(why: string): void {
  if (stopping.signal.aborted) return;
  console.error(`discord-mcp-server stopping: ${why}`);
  // Don't hang if something won't close.
  setTimeout(() => process.exit(1), 5_000).unref();
  stopping.abort(new Error(why));
  stopped.resolve();
}

for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
  process.once(signal, () => stop(signal));
}
// The MCP host closes our stdin when it's done with us.
process.stdin.once("end", () => stop("stdin closed"));
process.stdin.once("close", () => stop("stdin closed"));
// Nothing reads the transport until we've logged in, and stdin only ends once
// it's been read. So read it now, and keep what comes in.
const input = process.stdin.pipe(new PassThrough());

const app = await startApp({
  config: loadConfig(process.env, fileURLToPath(new URL("../.env", import.meta.url))),
  transport: new StdioServerTransport(input, process.stdout),
  signal: stopping.signal,
  createClient,
  connectToAgent,
}).catch((error: unknown) => {
  // Being told to stop while we log in isn't a failure.
  if (stopping.signal.aborted) process.exit(0);
  console.error(
    "discord-mcp-server could not start:",
    error instanceof Error ? error.message : error
  );
  process.exit(1);
});
console.error("discord-mcp-server started");

await stopped.promise;
await app[Symbol.asyncDispose]();
process.exit(0);
