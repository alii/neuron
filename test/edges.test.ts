import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createInterface } from "node:readline";
import { PassThrough } from "node:stream";
import { Client, Events } from "discord.js";
import { loadConfig } from "../src/config.ts";
import { startCore, type Core } from "../src/core.ts";
import { createStdioEdge } from "../src/edges/stdio.ts";
import { createTaskStore } from "../src/mcp/tasks.ts";

const TASKS = { extensions: { "io.modelcontextprotocol/tasks": {} } };

const asText = (value: string) => ({ content: [{ type: "text" as const, text: value }] });

describe("task store", () => {
  test("finishes, and keeps the result for the next poll", async () => {
    using tasks = createTaskStore(Date.now);
    const { id, state } = tasks.start({
      run: async () => "hi",
      toResult: asText,
      onUnread: () => {},
    });
    expect(state.status).toBe("working");
    await Bun.sleep(1);
    expect(tasks.poll(id)?.state).toEqual({ status: "completed", result: asText("hi") });
  });

  test("a failure says why", async () => {
    using tasks = createTaskStore(Date.now);
    const run = () => Promise.reject(new Error("broken"));
    const { id } = tasks.start({ run, toResult: asText, onUnread: () => {} });
    await Bun.sleep(1);
    expect(tasks.poll(id)?.state).toEqual({ status: "failed", message: "broken" });
  });

  test("cancelling stops the work", () => {
    using tasks = createTaskStore(Date.now);
    const signals: AbortSignal[] = [];
    const { id } = tasks.start({
      run: (signal) => (signals.push(signal), new Promise<string>(() => {})),
      toResult: asText,
      onUnread: () => {},
    });
    expect(tasks.cancel(id)).toBe(true);
    expect(signals[0]?.aborted).toBe(true);
    expect(tasks.poll(id)?.state.status).toBe("cancelled");
    expect(tasks.cancel("nope")).toBe(false);
  });

  test("finished tasks don't stop new ones from starting", async () => {
    using tasks = createTaskStore(Date.now);
    const unread: string[] = [];
    for (let i = 0; i < 500; i++) {
      const { id } = tasks.start({
        run: async () => "hi",
        toResult: asText,
        onUnread: (value) => void unread.push(value),
      });
      await Bun.sleep(0);
      expect(tasks.poll(id)?.state.status).toBe("completed");
    }
    expect(unread).toEqual([]);
  });

  test("too many running tasks are turned away", () => {
    using tasks = createTaskStore(Date.now);
    const start = () =>
      tasks.start({
        run: () => new Promise<string>(() => {}),
        toResult: asText,
        onUnread: () => {},
      });
    for (let i = 0; i < 100; i++) start();
    expect(start).toThrow("Too many");
  });

  test("gives back what an absent client didn't read, and only that", async () => {
    let now = 0;
    using tasks = createTaskStore(() => now);
    const unread: string[] = [];
    const start = (value: string) =>
      tasks.start({
        run: async () => value,
        toResult: asText,
        onUnread: (v) => void unread.push(v),
      });
    const read = start("read");
    start("unread");
    await Bun.sleep(1);
    tasks.poll(read.id);
    now = 11 * 60_000;
    tasks.sweep();
    expect(unread).toEqual(["unread"]);
    expect(tasks.poll(read.id)).toBeUndefined();
  });
});

describe("over stdio", () => {
  const client = new Client({ intents: [] });
  client.login = async () => {
    queueMicrotask(() => client.emit(Events.ClientReady, client as Client<true>));
    return "x";
  };
  let core: Core;
  let edge: AsyncDisposable;
  let nextId = 1;
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const stops: string[] = [];
  const replies = new Map<number, (message: any) => void>();

  beforeAll(async () => {
    core = await startCore({
      config: loadConfig({ DISCORD_BOT_TOKEN: "x" }),
      signal: new AbortController().signal,
      createClient: () => client,
      connectToAgent: () => Promise.reject(new Error("no agents here")),
    });
    edge = createStdioEdge({ stdin, stdout, stop: (why) => void stops.push(why) }).open(core);
    createInterface({ input: stdout }).on("line", (line) => {
      const message = JSON.parse(line);
      replies.get(message.id)?.(message);
    });
  });
  afterAll(async () => {
    await edge[Symbol.asyncDispose]();
    await core[Symbol.asyncDispose]();
  });

  function call(
    method: string,
    params: Record<string, unknown>,
    capabilities: object = TASKS
  ): Promise<any> {
    const id = nextId++;
    const { promise, resolve } = Promise.withResolvers<any>();
    replies.set(id, resolve);
    const _meta = {
      "io.modelcontextprotocol/protocolVersion": "2026-07-28",
      "io.modelcontextprotocol/clientInfo": { name: "test", version: "1" },
      "io.modelcontextprotocol/clientCapabilities": capabilities,
    };
    stdin.write(
      JSON.stringify({ jsonrpc: "2.0", id, method, params: { ...params, _meta } }) + "\n"
    );
    return promise;
  }
  const wait = (args: object = {}, capabilities: object = TASKS) =>
    call("tools/call", { name: "discord_wait_for_events", arguments: args }, capabilities);
  const push = (type: string) => core.events.push({ type, timestamp: "now" });

  test("says it supports tasks, and lists every tool", async () => {
    const { result } = await call("server/discover", {});
    expect(result.capabilities.extensions).toEqual(TASKS.extensions);
    expect((await call("tools/list", {})).result.tools).toHaveLength(81);
  });

  test("waits as a task, and finishes it with the events", async () => {
    const { result: task } = await wait();
    expect(task).toMatchObject({ resultType: "task", status: "working", ttlMs: null });
    expect((await call("tasks/get", { taskId: task.taskId })).result.status).toBe("working");

    push("message_create");
    await Bun.sleep(600);
    const { result } = await call("tasks/get", { taskId: task.taskId });
    expect(result).toMatchObject({ resultType: "complete", status: "completed" });
    expect(JSON.parse(result.result.content[0].text).eventCount).toBe(1);
    expect(core.events.drain()).toEqual([]);
  });

  test("cancelling a task gives its events back", async () => {
    const { result: task } = await wait();
    push("message_create");
    await call("tasks/cancel", { taskId: task.taskId });
    const { result } = await call("tasks/get", { taskId: task.taskId });
    expect(result.status).toBe("cancelled");
    expect(core.events.drain()).toHaveLength(1);
  });

  test("a client without tasks gets a normal answer", async () => {
    push("message_create");
    const { result } = await wait({}, {});
    expect(result.resultType).toBe("complete");
    expect(JSON.parse(result.content[0].text).eventCount).toBe(1);
  });

  test("says what's wrong with a task request", async () => {
    expect((await call("tasks/get", { taskId: "nope" })).error.code).toBe(-32602);
    expect((await call("tasks/get", { taskId: "nope" }, {})).error.code).toBe(-32021);
  });

  test("tools read files the way the edge says", async () => {
    client.user = {} as Client<true>["user"];
    const { result } = await call("tools/call", {
      name: "discord_set_avatar",
      arguments: { filepath: "/nowhere.png" },
    });
    expect(result.content[0].text).toContain("ENOENT");
  });

  test("stops when the client closes stdin", async () => {
    stdin.end();
    await Bun.sleep(10);
    expect(stops).toContain("stdin closed");
  });
});
