/** Holds what's current. The value itself never changes; we swap in a new one. */
export interface Cell<T> {
  readonly get: () => T;
  /** Swap in what `next` makes of the current value, and give it back. */
  readonly update: (next: (current: T) => T) => T;
}

// This is the only place in src that reassigns anything.
export function createCell<T>(initial: T): Cell<T> {
  let current = initial;
  return {
    get: () => current,
    update(next) {
      current = next(current);
      return current;
    },
  };
}
