/** Gemini-only storyboard generation and non-destructive reference editing. */
import { generateGemini, getGeminiModel, GeminiServiceError, geminiFailure } from "./gemini.server";
export type ImageRequest = {
  prompt: string; aspectRatio: string; references: { mime: string; bytes: Uint8Array }[];
  quality: "fast" | "cinematic" | "max"; signal?: AbortSignal;
};
export type ImageResult = { mime: string; base64: string; model: string; provider: string };
export class ImageGenError extends Error {
  constructor(message: string, public status: number) { super(message); }
}
export type ProviderCapabilities = {
  referenceImages: boolean; imageEdit: boolean; inpainting: boolean; seed: boolean;
  negativePrompt: boolean; qualityLevels: string[]; sizes: string[];
};
interface ImageProvider {
  name: string; model: string; capabilities: ProviderCapabilities;
  generate(req: ImageRequest): Promise<ImageResult>;
}
class GeminiImageProvider implements ImageProvider {
  name = "google";
  capabilities: ProviderCapabilities = {
    referenceImages: true, imageEdit: true, inpainting: false, seed: false, negativePrompt: false,
    qualityLevels: ["fast", "cinematic", "max"], sizes: ["1K", "2K", "4K"],
  };
  constructor(public model: string) {}
  async generate(req: ImageRequest): Promise<ImageResult> {
    try {
      if (!req.prompt.trim() || req.prompt.length > 7000 || req.references.length > 3 || !["16:9", "9:16", "4:3", "1:1", "21:9"].includes(req.aspectRatio)) throw new GeminiServiceError("validation", 400);
      const response = await generateGemini({ task: "IMAGE", contents: [{ role: "user", parts: [
        { text: req.prompt }, ...req.references.map((ref) => ({ inlineData: { mimeType: ref.mime, data: Buffer.from(ref.bytes).toString("base64") } })),
      ] }], signal: req.signal, maxTokens: 8192,
      imageConfig: { aspectRatio: req.aspectRatio, imageSize: req.quality === "fast" ? "1K" : req.quality === "cinematic" ? "2K" : "4K" } });
      const image = response.candidates?.[0]?.content?.parts?.find((part) => !part.thought && part.inlineData?.mimeType?.startsWith("image/"))?.inlineData;
      if (!image?.data || !image.mimeType || image.data.length > 32_000_000 || !["image/png", "image/jpeg", "image/webp"].includes(image.mimeType)) throw new GeminiServiceError("invalid_response", 502);
      return { mime: image.mimeType, base64: image.data, model: this.model, provider: this.name };
    } catch (error) { const failure = geminiFailure(error, req.signal); throw new ImageGenError(failure.message, failure.httpStatus); }
  }
}
export function getImageService(): ImageProvider { return new GeminiImageProvider(getGeminiModel("IMAGE")); }
