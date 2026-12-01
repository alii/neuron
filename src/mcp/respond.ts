import type { EventBuffer } from '../events/buffer.ts';

interface TextContent {
  readonly type: 'text';
  readonly text: string;
}

function describeError(error: unknown): string {
  if (typeof error === 'string') return error;
  if (!(error instanceof Error)) return 'An unknown error occurred';

  // A DOMException AbortError also carries a numeric `code` (20 = ABORT_ERR),
  // but it means a timeout rather than a Discord API error.
  const isAbort =
    error.name === 'AbortError' || error.name === 'TimeoutError' || error instanceof DOMException;
  if (isAbort) return `Request timed out / was aborted: ${error.message}`;

  const discordCode = (error as any).code;
  if (discordCode) return `Discord API Error [${discordCode}]: ${error.message}`;
  return error.message;
}

const plain = (data: unknown): TextContent => ({
  type: 'text',
  text: JSON.stringify(data, null, 2),
});

/** Just the data, without any other events. */
const plainResponse = (data: unknown) => ({ content: [plain(data)] });

/** Answers to tool calls. Each one also carries events that came in since the last. */
export function createResponder(events: Pick<EventBuffer, 'drain'>) {
  function withEvents(text: string): TextContent[] {
    const content: TextContent[] = [{ type: 'text', text }];
    const fresh = events.drain();
    if (fresh.length === 0) return content;
    return [
      ...content,
      {
        type: 'text',
        text: `\n--- ${fresh.length} new Discord event(s) since last call ---\n${JSON.stringify(fresh, null, 2)}`,
      },
    ];
  }

  return {
    plainResponse,
    successResponse: (data: unknown) => ({ content: withEvents(plain(data).text) }),
    formatError: (error: unknown) => ({ content: withEvents(describeError(error)), isError: true }),
  };
}

export type Responder = Readonly<ReturnType<typeof createResponder>>;
