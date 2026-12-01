import { serveStdio, StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { readFile } from "node:fs/promises";
import { PassThrough, type Readable, type Writable } from "node:stream";
import { createServerFactory } from "../mcp/server.ts";
import type { Edge } from "./run.ts";

interface StdioOptions {
  readonly stdin: Readable;
  readonly stdout: Writable;
  readonly stop: (why: string) => void;
}

const readLocalFile = (path: string) => readFile(path);

/** Serve one client, on this machine, that started us. */
export function createStdioEdge({ stdin, stdout, stop }: StdioOptions): Edge {
  // The MCP host closes our stdin when it's done with us.
  stdin.once("end", () => stop("stdin closed"));
  stdin.once("close", () => stop("stdin closed"));
  // Nothing reads the transport until we've logged in, and stdin only ends once
  // it's been read. So read it now, and keep what comes in.
  const input = stdin.pipe(new PassThrough());

  return {
    open(core) {
      const factory = createServerFactory({ core, readLocalFile: readLocalFile });
      const handle = serveStdio(factory, { transport: new StdioServerTransport(input, stdout) });
      return { [Symbol.asyncDispose]: () => handle.close() };
    },
  };
}
