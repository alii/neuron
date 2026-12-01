import { createCell } from "../state/cell.ts";
import { withoutItem } from "../state/immutable.ts";

export interface DiscordEvent {
  readonly type: string;
  readonly timestamp: string;
  readonly channelId?: string | null;
  readonly guildId?: string | null;
  readonly [key: string]: unknown;
}

type WaitLimit = { readonly kind: "forever" } | { readonly kind: "timeout"; readonly ms: number };

interface WaitOptions {
  readonly matches: (event: DiscordEvent) => boolean;
  readonly limit: WaitLimit;
  readonly signal: AbortSignal;
}

export interface WaitResult {
  readonly events: readonly DiscordEvent[];
  readonly fromBuffer: boolean;
  readonly timedOut: boolean;
}

export interface EventBuffer extends Disposable {
  readonly push: (event: DiscordEvent) => void;
  /** Take everything that's buffered. */
  readonly drain: () => readonly DiscordEvent[];
  /** Put back events that nobody got to see. */
  readonly restore: (events: readonly DiscordEvent[]) => void;
  readonly wait: (options: WaitOptions) => Promise<WaitResult>;
}

const MAX_BUFFER = 500;
// People often send a few messages at once, so wait a little for the rest.
const BATCH_MS = 500;

/** Says whether it took the event. */
type Waiter = (event: DiscordEvent) => boolean;

const emptied = (): readonly DiscordEvent[] => [];

export function createEventBuffer(): EventBuffer {
  const buffer = createCell<readonly DiscordEvent[]>([]);
  const waiters = createCell<readonly Waiter[]>([]);
  const closing = new AbortController();

  function drain(): readonly DiscordEvent[] {
    const events = buffer.get();
    buffer.update(emptied);
    return events;
  }

  function take(matches: WaitOptions["matches"]): readonly DiscordEvent[] {
    const events = buffer.get();
    buffer.update(() => events.filter((event) => !matches(event)));
    return events.filter(matches);
  }

  function restore(events: readonly DiscordEvent[]): void {
    buffer.update((current) => [...events, ...current].slice(-MAX_BUFFER));
  }

  function wait({ matches, limit, signal }: WaitOptions): Promise<WaitResult> {
    const stop = AbortSignal.any([signal, closing.signal]);
    if (stop.aborted) return Promise.resolve({ events: [], fromBuffer: false, timedOut: true });

    const waiting = take(matches);
    if (waiting.length > 0) {
      return Promise.resolve({ events: waiting, fromBuffer: true, timedOut: false });
    }

    const { promise, resolve } = Promise.withResolvers<WaitResult>();
    const stack = new DisposableStack();
    const collected = createCell<readonly DiscordEvent[]>([]);

    function finish(events: readonly DiscordEvent[], timedOut: boolean) {
      stack.dispose();
      resolve({ events, fromBuffer: false, timedOut });
    }

    const finishBatch = () => finish(collected.get(), false);

    function after(ms: number, run: () => void) {
      const timer = setTimeout(run, ms);
      stack.defer(() => clearTimeout(timer));
    }

    const onEvent: Waiter = (event) => {
      if (!matches(event)) return false;
      const events = collected.update((current) => [...current, event]);
      if (events.length === 1) after(BATCH_MS, finishBatch);
      return true;
    };
    waiters.update((current) => [...current, onEvent]);
    stack.defer(() => void waiters.update((current) => withoutItem(current, onEvent)));

    // Give back what we took when we're cancelled, so the next call gets it.
    const onStop = () => {
      restore(collected.get());
      finish([], true);
    };
    stop.addEventListener("abort", onStop, { once: true });
    stack.defer(() => stop.removeEventListener("abort", onStop));

    if (limit.kind === "timeout") {
      after(limit.ms, () => (collected.get().length === 0 ? finish([], true) : finishBatch()));
    }

    return promise;
  }

  return {
    push(event) {
      if (closing.signal.aborted) return;
      // Everyone who's waiting for it gets it. Keep it for later if nobody is.
      const takers = waiters.get().filter((waiter) => waiter(event));
      if (takers.length > 0) return;
      buffer.update((current) => [...current, event].slice(-MAX_BUFFER));
    },
    drain,
    restore,
    wait,
    [Symbol.dispose]() {
      closing.abort();
      drain();
    },
  };
}
