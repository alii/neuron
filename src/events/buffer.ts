export interface DiscordEvent {
  type: string;
  timestamp: string;
  channelId?: string | null;
  guildId?: string | null;
  [key: string]: unknown;
}

interface WaitOptions {
  readonly matches: (event: DiscordEvent) => boolean;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
}

interface WaitResult {
  readonly events: DiscordEvent[];
  readonly fromBuffer: boolean;
  readonly timedOut: boolean;
}

export interface EventBuffer extends Disposable {
  readonly push: (event: DiscordEvent) => void;
  /** Take everything that's buffered. */
  readonly drain: () => DiscordEvent[];
  readonly wait: (options: WaitOptions) => Promise<WaitResult>;
}

const MAX_BUFFER = 500;
// People often send a few messages at once, so wait a little for the rest.
const BATCH_MS = 500;

export function createEventBuffer(): EventBuffer {
  const buffer: DiscordEvent[] = [];
  const waiters = new Set<(event: DiscordEvent) => void>();
  const closing = new AbortController();

  const drain = () => buffer.splice(0);

  function wait({ matches, timeoutMs, signal }: WaitOptions): Promise<WaitResult> {
    const stop = signal ? AbortSignal.any([signal, closing.signal]) : closing.signal;
    if (stop.aborted) return Promise.resolve({ events: [], fromBuffer: false, timedOut: true });

    const waiting = drain().filter(matches);
    if (waiting.length > 0) {
      return Promise.resolve({ events: waiting, fromBuffer: true, timedOut: false });
    }

    const { promise, resolve } = Promise.withResolvers<WaitResult>();
    const stack = new DisposableStack();
    const collected: DiscordEvent[] = [];
    let batching = false;

    function finish(events: DiscordEvent[], timedOut: boolean) {
      stack.dispose();
      resolve({ events, fromBuffer: false, timedOut });
    }

    function after(ms: number, run: () => void) {
      const timer = setTimeout(run, ms);
      stack.defer(() => clearTimeout(timer));
    }

    const onEvent = (event: DiscordEvent) => {
      if (!matches(event)) return;
      collected.push(event);
      if (batching) return;
      batching = true;
      // Another call may have drained the buffer, so keep what we collected too.
      after(BATCH_MS, () =>
        finish([...new Set([...collected, ...drain().filter(matches)])], false)
      );
    };
    waiters.add(onEvent);
    stack.defer(() => void waiters.delete(onEvent));

    // Leave the buffer alone when we're cancelled, so the next call gets it.
    const onStop = () => finish([], true);
    stop.addEventListener("abort", onStop, { once: true });
    stack.defer(() => stop.removeEventListener("abort", onStop));

    if (timeoutMs !== undefined) {
      after(timeoutMs, () => {
        if (collected.length === 0) return finish([], true);
        finish([...new Set([...collected, ...drain().filter(matches)])], false);
      });
    }

    return promise;
  }

  return {
    push(event) {
      if (closing.signal.aborted) return;
      buffer.push(event);
      buffer.splice(0, buffer.length - MAX_BUFFER);
      for (const waiter of waiters) waiter(event);
    },
    drain,
    wait,
    [Symbol.dispose]() {
      closing.abort();
      buffer.length = 0;
    },
  };
}
