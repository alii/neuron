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

interface GenerateParams {
  apiKey: string;
  prompt: string;
  model: string;
  size: string;
  quality?: string;
  // When provided, the image EDIT endpoint is used with these images as input.
  // One image → edits that image; multiple → combined per the prompt.
  sourceBuffers?: Buffer[];
}

// Calls OpenAI's image API and returns the resulting image bytes.
// When sourceBuffers is set, the EDIT endpoint is used (multipart form);
// otherwise the GENERATIONS endpoint is used (JSON body). Both retry on
// 429 / 5xx with exponential backoff; client errors fail fast.
// gpt-image-* models return base64; dall-e-* generations may return a URL.
// With 2+ source images, all are passed via the `image[]` form field and
// the model combines them according to the prompt.
export async function generateImage(params: GenerateParams): Promise<Buffer> {
  const { apiKey } = params;
  const sources = params.sourceBuffers ?? [];
  const isEdit = sources.length > 0;

  const maxAttempts = 4;
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let res: Response;
    try {
      if (isEdit) {
        // Rebuild the FormData on each attempt since the body stream is consumed.
        const form = new FormData();
        form.append("model", params.model);
        if (sources.length === 1) {
          // Single image: use the singular `image` field (back-compat).
          const blob = new Blob([new Uint8Array(sources[0] as Buffer)], {
            type: "image/png",
          });
          form.append("image", blob, "source.png");
        } else {
          // Multiple reference images: pass each via `image[]`. The model
          // combines them as described by the prompt.
          sources.forEach((buf, i) => {
            const blob = new Blob([new Uint8Array(buf)], { type: "image/png" });
            form.append("image[]", blob, `source-${i + 1}.png`);
          });
        }
        form.append("prompt", params.prompt);
        form.append("size", params.size);
        form.append("n", "1");
        // Do NOT set Content-Type manually; fetch sets the multipart boundary.
        res = await fetch(OPENAI_IMAGE_EDIT_ENDPOINT, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiKey}`,
          },
          body: form,
        });
      } else {
        const body: Record<string, unknown> = {
          model: params.model,
          prompt: params.prompt,
          size: params.size,
          n: 1,
        };
        if (params.quality) body.quality = params.quality;
        res = await fetch(OPENAI_IMAGE_ENDPOINT, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify(body),
        });
      }
    } catch (err) {
      lastError = err;
      if (attempt < maxAttempts) await sleep(backoffMs(attempt));
      continue;
    }

    if (res.ok) {
      const json = (await res.json()) as {
        data?: { b64_json?: string; url?: string }[];
      };
      const first = json.data?.[0];
      if (first?.b64_json) return Buffer.from(first.b64_json, "base64");
      if (first?.url) {
        const imgRes = await fetch(first.url);
        return Buffer.from(await imgRes.arrayBuffer());
      }
      throw new Error("OpenAI returned no image data");
    }

    if (res.status === 429 || res.status >= 500) {
      lastError = new Error(`OpenAI API ${res.status}: ${await safeText(res)}`);
      if (attempt < maxAttempts) await sleep(backoffMs(attempt));
      continue;
    }

    throw new Error(`OpenAI API ${res.status}: ${await safeText(res)}`);
  }

  throw lastError instanceof Error ? lastError : new Error("Image generation failed after retries");
}
