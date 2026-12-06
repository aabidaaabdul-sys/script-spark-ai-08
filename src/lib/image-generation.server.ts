/**
 * ImageGenerationService — direct provider abstraction using OPENAI_API_KEY.
 * Swap via IMAGE_PROVIDER / IMAGE_MODEL env vars without touching routes or UI.
 */
import { getServerEnv } from "./server-env";

export type ImageRequest = {
  prompt: string;
  aspectRatio: string;
  references: { mime: string; bytes: Uint8Array }[];
  quality: "fast" | "cinematic" | "max";
  signal?: AbortSignal;
};

export type ImageResult = { mime: string; base64: string; model: string; provider: string };

export class ImageGenError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

export type ProviderCapabilities = {
  referenceImages: boolean;
  imageEdit: boolean;
  inpainting: boolean;
  seed: boolean;
  negativePrompt: boolean;
  qualityLevels: string[];
  sizes: string[];
};

interface ImageProvider {
  name: string;
  model: string;
  capabilities: ProviderCapabilities;
  generate(req: ImageRequest): Promise<ImageResult>;
}

function sizeFor(aspect: string) {
  if (aspect === "9:16") return "1024x1536";
  if (aspect === "1:1") return "1024x1024";
  return "1536x1024"; // 16:9, 4:3, 21:9 — closest landscape size; composition guided by prompt
}

const OPENAI_QUALITY = { fast: "low", cinematic: "medium", max: "high" } as const;

function friendly(status: number) {
  if (status === 429) return "Too many image requests right now. Retrying shortly may help.";
  if (status === 402) return "Image credits are used up. Check billing settings to continue.";
  if (status === 403 || status === 401) return "The image service refused this request.";
  if (status === 400) return "The image request was rejected. Try a different prompt or reference image.";
  return `Image service error (${status}).`;
}

function normalizeOpenAIImageModel(rawModel?: string): string {
  const trimmed = rawModel?.trim();
  if (!trimmed || trimmed.includes("sunburst") || trimmed.startsWith("google/")) {
    return "gpt-image-1";
  }
  return trimmed.startsWith("openai/") ? trimmed.slice("openai/".length) : trimmed;
}

class OpenAIImageProvider implements ImageProvider {
  name = "openai";
  capabilities: ProviderCapabilities = {
    referenceImages: true,
    imageEdit: true,
    inpainting: false,
    seed: false,
    negativePrompt: false,
    qualityLevels: ["fast", "cinematic", "max"],
    sizes: ["1536x1024", "1024x1536", "1024x1024"],
  };
  constructor(
    private apiKey: string,
    public model: string,
  ) {}
  async generate(req: ImageRequest): Promise<ImageResult> {
    const base = "https://api.openai.com/v1/images";
    let r: Response;
    if (req.references.length) {
      const form = new FormData();
      form.set("model", this.model);
      form.set("prompt", req.prompt);
      form.set("size", sizeFor(req.aspectRatio));
      form.set("quality", OPENAI_QUALITY[req.quality]);
      req.references.forEach((ref, i) =>
        form.append("image[]", new Blob([ref.bytes as BlobPart], { type: ref.mime }), `ref-${i}.${ref.mime.split("/")[1]}`),
      );
      r = await fetch(`${base}/edits`, {
        method: "POST",
        headers: { Authorization: `Bearer ${this.apiKey}` },
        body: form,
        signal: req.signal,
      });
    } else {
      const payload: Record<string, unknown> = {
        model: this.model,
        prompt: req.prompt,
        size: sizeFor(req.aspectRatio),
        quality: OPENAI_QUALITY[req.quality],
      };
      if (this.model.startsWith("dall-e")) {
        payload["response_format"] = "b64_json";
      }
      r = await fetch(`${base}/generations`, {
        method: "POST",
        headers: { Authorization: `Bearer ${this.apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: req.signal,
      });
    }
    if (!r.ok) {
      await r.text().catch(() => "");
      console.warn("[image] openai rejected", r.status);
      throw new ImageGenError(friendly(r.status), r.status);
    }
    const data = await r.json();
    const b64: string | undefined = data?.data?.[0]?.b64_json;
    if (!b64) throw new ImageGenError("The image service returned no image.", 502);
    return { mime: "image/png", base64: b64, model: this.model, provider: this.name };
  }
}

export function getImageService(): ImageProvider {
  const provider = (getServerEnv("IMAGE_PROVIDER") || "openai").toLowerCase();
  if (provider === "openai" || provider === "") {
    const key = getServerEnv("OPENAI_API_KEY");
    if (!key) throw new ImageGenError("Image service is not configured.", 500);
    const model = normalizeOpenAIImageModel(getServerEnv("IMAGE_MODEL"));
    return new OpenAIImageProvider(key, model);
  }
  throw new ImageGenError("Image generation is temporarily unavailable.", 500);
}
