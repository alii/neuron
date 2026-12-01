const MAX_ATTEMPTS = 4;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// exponential backoff with jitter, capped at 30s
const backoffMs = (attempt: number) =>
  Math.min(30_000, 2 ** attempt * 1_000) + Math.floor(Math.random() * 1_000);

const isWorthRetrying = ({ status }: Response) => status === 408 || status === 429 || status >= 500;

/** Say what went wrong, with the start of what the server said. */
export async function failedResponse(api: string, res: Response): Promise<Error> {
  const text = await res.text().catch(() => res.statusText);
  return new Error(`${api} API ${res.status}: ${text.slice(0, 500)}`);
}

async function attempt(send: () => Promise<Response>, number: number): Promise<Response> {
  const isLast = number >= MAX_ATTEMPTS;
  try {
    const res = await send();
    if (isLast || !isWorthRetrying(res)) return res;
    await res.body?.cancel();
  } catch (error) {
    if (isLast) throw error;
  }
  await sleep(backoffMs(number));
  return attempt(send, number + 1);
}

/** Send a request, and again on network errors, 408, 429 and 5xx. */
export const fetchWithRetries = (send: () => Promise<Response>): Promise<Response> =>
  attempt(send, 1);
