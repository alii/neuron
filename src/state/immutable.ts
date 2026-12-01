/** A copy of a map with one entry set. */
export const withEntry = <K, V>(map: ReadonlyMap<K, V>, key: K, value: V): ReadonlyMap<K, V> =>
  new Map([...map, [key, value]]);

/** A copy of a map without one entry. */
export const withoutKey = <K, V>(map: ReadonlyMap<K, V>, key: K): ReadonlyMap<K, V> =>
  new Map([...map].filter(([other]) => other !== key));

/** A copy of a list without one item. */
export const withoutItem = <T>(items: readonly T[], item: T): readonly T[] =>
  items.filter((other) => other !== item);

const isDefined = ([, value]: readonly [string, unknown]) => value !== undefined;

/** A copy of an object without what's undefined, for APIs that treat that as a value. */
export const compact = (object: Readonly<Record<string, unknown>>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(object).filter(isDefined));
