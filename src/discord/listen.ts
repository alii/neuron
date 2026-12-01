import type { Client, ClientEvents } from "discord.js";

type Listen = <K extends keyof ClientEvents>(
  event: K,
  handler: (...args: ClientEvents[K]) => void
) => void;

/** Add listeners that all come off again when the result is disposed. */
export function listenTo(client: Client, attach: (listen: Listen) => void): Disposable {
  const stack = new DisposableStack();
  attach((event, handler) => {
    client.on(event, handler);
    stack.defer(() => void client.off(event, handler));
  });
  return stack;
}
