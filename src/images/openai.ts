const OPENAI_IMAGE_ENDPOINT = "https://api.openai.com/v1/images/generations";
const OPENAI_IMAGE_EDIT_ENDPOINT = "https://api.openai.com/v1/images/edits";

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// exponential backoff with jitter, capped at 30s
function backoffMs(attempt: number): number {
  return Math.min(30_000, 2 ** attempt * 1_000) + Math.floor(Math.random() * 1_000);
}

async function safeText(res: Response): Promise<string> {
  try {
    return (await res.text()).slice(0, 500);
  } catch {
    return res.statusText;
  }
}

type ImageMode =
  | { readonly kind: "generate"; readonly quality: string | undefined }
  /** If there's more than one image, they're combined as the prompt says. */
  | { readonly kind: "edit"; readonly images: readonly Buffer[] };

interface GenerateParams {
  readonly apiKey: string;
  readonly prompt: string;
  readonly model: string;
  readonly size: string;
  readonly mode: ImageMode;
}

const MAX_ATTEMPTS = 4;

function editForm({ model, prompt, size }: GenerateParams, sources: readonly Buffer[]): FormData {
  const form = new FormData();
  form.append("model", model);
  // One image goes in `image`. More than one go in `image[]`.
  sources.forEach((source, i) => {
    const blob = new Blob([new Uint8Array(source)], { type: "image/png" });
    if (sources.length === 1) form.append("image", blob, "source.png");
    else form.append("image[]", blob, `source-${i + 1}.png`);
  });
  form.append("prompt", prompt);
  form.append("size", size);
  form.append("n", "1");
  return form;
}

function request(params: GenerateParams): Promise<Response> {
  const { apiKey, model, prompt, size, mode } = params;
  const headers = { Authorization: `Bearer ${apiKey}` };

  // Don't set Content-Type for a form, because fetch adds the boundary.
  if (mode.kind === "edit") {
    return fetch(OPENAI_IMAGE_EDIT_ENDPOINT, {
      method: "POST",
      headers,
      body: editForm(params, mode.images),
    });
  }
  return fetch(OPENAI_IMAGE_ENDPOINT, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ model, prompt, size, n: 1, quality: mode.quality }),
  });
}

// gpt-image-* models return base64; dall-e-* generations may return a URL.
async function readImage(res: Response): Promise<Buffer> {
  const json = (await res.json()) as { data?: { b64_json?: string; url?: string }[] };
  const first = json.data?.[0];
  if (first?.b64_json) return Buffer.from(first.b64_json, "base64");
  if (first?.url) return Buffer.from(await (await fetch(first.url)).arrayBuffer());
  throw new Error("OpenAI returned no image data");
}

/** Make or edit an image. It tries again on network errors, 429 and 5xx. */
export function generateImage(params: GenerateParams): Promise<Buffer> {
  return tryImage(params, 1);
}

async function tryImage(params: GenerateParams, attempt: number): Promise<Buffer> {
  const retry = async (error: unknown): Promise<Buffer> => {
    if (attempt >= MAX_ATTEMPTS) {
      throw error instanceof Error ? error : new Error("Image generation failed after retries");
    }
    await sleep(backoffMs(attempt));
    return tryImage(params, attempt + 1);
  };

  const res = await request(params).catch((error: unknown) => ({ error }));
  if ("error" in res && !(res instanceof Response)) return retry(res.error);
  if (res.ok) return readImage(res);

  const error = new Error(`OpenAI API ${res.status}: ${await safeText(res)}`);
  if (res.status === 429 || res.status >= 500) return retry(error);
  throw error;
}
