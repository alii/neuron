import type { CallToolResult } from '@modelcontextprotocol/server';
import { createCell } from '../state/cell.ts';
import { withEntry, withoutKey } from '../state/immutable.ts';

type TaskState =
  | { readonly status: 'working' }
  | { readonly status: 'completed'; readonly result: CallToolResult }
  | { readonly status: 'failed'; readonly message: string }
  | { readonly status: 'cancelled' };

export interface Task {
  readonly id: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly state: TaskState;
}

interface TaskOptions<T> {
  readonly run: (signal: AbortSignal) => Promise<T>;
  readonly toResult: (value: T) => CallToolResult;
  /** Called with a value that nobody came back for. */
  readonly onUnread: (value: T) => void;
}

export interface TaskStore extends Disposable {
  readonly start: <T>(options: TaskOptions<T>) => Task;
  /** Look at a task. This also says someone still wants it. */
  readonly poll: (id: string) => Task | undefined;
  readonly cancel: (id: string) => boolean;
  /** Drop tasks that nobody has asked about for a while. This also runs on a timer. */
  readonly sweep: () => void;
}

interface Entry {
  readonly task: Task;
  readonly lastPolled: number;
  readonly abort: () => void;
  /** Runs once, when we stop keeping the task. */
  readonly forget: () => void;
}

const MAX_WORKING = 100;
const MAX_SETTLED = 100;
// A client that stops asking has gone away, so don't keep working for it.
const ABANDONED_AFTER_MS = 10 * 60_000;
const SWEEP_EVERY_MS = 60_000;

const noop = () => {};

const isWorking = ([, entry]: readonly [string, Entry]) => entry.task.state.status === 'working';
const isSettled = ([, entry]: readonly [string, Entry]) => entry.task.state.status !== 'working';
/** Whether dropping it loses nothing. */
const isDone = ([, entry]: readonly [string, Entry]) => entry.forget === noop;
const isUnread = ([, entry]: readonly [string, Entry]) => entry.forget !== noop;

export function createTaskStore(now: () => number): TaskStore {
  const entries = createCell<ReadonlyMap<string, Entry>>(new Map());

  function patch(id: string, change: (entry: Entry) => Entry): void {
    entries.update((all) => {
      const entry = all.get(id);
      return entry ? withEntry(all, id, change(entry)) : all;
    });
  }

  function drop(id: string): void {
    const entry = entries.get().get(id);
    if (!entry) return;
    entries.update((all) => withoutKey(all, id));
    entry.abort();
    entry.forget();
  }

  function sweep(): void {
    const oldest = now() - ABANDONED_AFTER_MS;
    for (const [id, entry] of entries.get()) if (entry.lastPolled < oldest) drop(id);
  }

  /** Finished tasks are only kept so clients can look at them, so drop the oldest. */
  function trim(): void {
    const settled = [...entries.get()].filter(isSettled);
    const leastNeeded = [...settled.filter(isDone), ...settled.filter(isUnread)];
    const extra = Math.max(0, settled.length - MAX_SETTLED);
    for (const [id] of leastNeeded.slice(0, extra)) drop(id);
  }

  function settle(id: string, state: TaskState): void {
    patch(id, (entry) =>
      entry.task.state.status === 'working'
        ? { ...entry, task: { ...entry.task, state, updatedAt: new Date(now()).toISOString() } }
        : entry
    );
  }

  const timer = setInterval(sweep, SWEEP_EVERY_MS);

  return {
    sweep,
    start({ run, toResult, onUnread }) {
      sweep();
      trim();
      if ([...entries.get()].filter(isWorking).length >= MAX_WORKING) {
        throw new Error('Too many tasks are already running');
      }

      const id = crypto.randomUUID();
      const controller = new AbortController();
      const at = new Date(now()).toISOString();
      const task: Task = { id, createdAt: at, updatedAt: at, state: { status: 'working' } };

      const entry: Entry = {
        task,
        lastPolled: now(),
        abort: () => controller.abort(),
        forget: noop,
      };
      entries.update((all) => withEntry(all, id, entry));

      run(controller.signal).then(
        (value) => {
          if (controller.signal.aborted) return;
          settle(id, { status: 'completed', result: toResult(value) });
          patch(id, (current) => ({ ...current, forget: () => onUnread(value) }));
        },
        (error: unknown) =>
          settle(id, {
            status: 'failed',
            message: error instanceof Error ? error.message : String(error),
          })
      );
      return task;
    },
    poll(id) {
      const entry = entries.get().get(id);
      if (!entry) return undefined;
      const read = entry.task.state.status === 'completed';
      patch(id, (current) => ({
        ...current,
        lastPolled: now(),
        forget: read ? noop : current.forget,
      }));
      return entry.task;
    },
    cancel(id) {
      const entry = entries.get().get(id);
      if (!entry) return false;
      settle(id, { status: 'cancelled' });
      entry.abort();
      return true;
    },
    [Symbol.dispose]() {
      clearInterval(timer);
      for (const id of entries.get().keys()) drop(id);
    },
  };
}
