import {
  ProtocolError,
  ProtocolErrorCode,
  type CallToolResult,
  type McpServer,
  type ServerContext,
} from "@modelcontextprotocol/server";
import { z } from "zod";
import type { Task, TaskStore } from "./tasks.ts";

// https://modelcontextprotocol.io/seps/2663-tasks-extension
export const TASKS_EXTENSION = "io.modelcontextprotocol/tasks";
const MISSING_CAPABILITY = -32021;
const POLL_INTERVAL_MS = 1_000;

const taskParams = z.object({ taskId: z.string() }).loose();

/** Whether the client said, on this request, that it can take a task as the answer. */
export function acceptsTasks({ mcpReq }: ServerContext): boolean {
  // The SDK's type for this only names the keys it uses itself.
  const envelope = mcpReq.envelope as Readonly<Record<string, unknown>> | undefined;
  const capabilities = envelope?.["io.modelcontextprotocol/clientCapabilities"] as
    { readonly extensions?: Readonly<Record<string, unknown>> } | undefined;
  return capabilities?.extensions?.[TASKS_EXTENSION] !== undefined;
}

function describe({ id, createdAt, updatedAt, state }: Task) {
  return {
    taskId: id,
    status: state.status,
    createdAt,
    lastUpdatedAt: updatedAt,
    ttlMs: null,
    pollIntervalMs: POLL_INTERVAL_MS,
  };
}

/** What tools/call answers when it has started a task. The SDK has no type for it. */
export const taskStarted = (task: Task): CallToolResult =>
  ({ ...describe(task), resultType: "task" }) as unknown as CallToolResult;

function outcome({ state }: Task) {
  if (state.status === "completed") return { result: state.result };
  if (state.status !== "failed") return {};
  return {
    statusMessage: state.message,
    error: { code: ProtocolErrorCode.InternalError, message: state.message },
  };
}

/** Let clients follow tasks. This goes on servers that speak 2026-07-28 or newer. */
export function serveTasks(server: McpServer, tasks: TaskStore): void {
  function requireTasks(context: ServerContext): void {
    if (acceptsTasks(context)) return;
    throw new ProtocolError(MISSING_CAPABILITY, "This needs the tasks extension", {
      requiredCapabilities: { extensions: { [TASKS_EXTENSION]: {} } },
    });
  }
  const notFound = () =>
    new ProtocolError(ProtocolErrorCode.InvalidParams, "Failed to retrieve task: Task not found");

  const handle = (
    method: string,
    run: (taskId: string) => Readonly<Record<string, unknown>>
  ): void =>
    server.server.setRequestHandler(method, { params: taskParams }, ({ taskId }, context) => {
      requireTasks(context);
      return { ...run(taskId), resultType: "complete" };
    });

  handle("tasks/get", (id) => {
    const task = tasks.poll(id);
    if (!task) throw notFound();
    return { ...describe(task), ...outcome(task) };
  });
  handle("tasks/cancel", (id) => {
    if (!tasks.cancel(id)) throw notFound();
    return {};
  });
  // Our tasks never ask the client for anything, so there's nothing to update.
  handle("tasks/update", (id) => {
    if (!tasks.poll(id)) throw notFound();
    return {};
  });
}
