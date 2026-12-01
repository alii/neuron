import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { fileURLToPath } from "node:url";
import { startApp } from "./app.ts";
import { loadConfig } from "./config.ts";

async function main(): Promise<void> {
  const stopped = Promise.withResolvers<string>();
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
    process.once(signal, () => stopped.resolve(signal));
  }
  // The MCP host closes our stdin when it's done with us.
  process.stdin.once("end", () => stopped.resolve("stdin closed"));
  process.stdin.once("close", () => stopped.resolve("stdin closed"));

  const config = loadConfig(process.env, fileURLToPath(new URL("../.env", import.meta.url)));
  const app = await startApp({ config, transport: new StdioServerTransport() });
  console.error("discord-mcp-server started");

  console.error(`discord-mcp-server stopping: ${await stopped.promise}`);
  // Don't hang if something won't close.
  setTimeout(() => process.exit(1), 5_000).unref();
  await app[Symbol.asyncDispose]();
  process.exit(0);
}

await main();
