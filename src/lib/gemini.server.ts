/** Google official fetch-based web SDK, imported only by server consumers. */
import { GoogleGenAI, type Content, type GenerateContentConfig, type GenerateContentResponse, type Part } from "@google/genai/web";
import { getServerEnv } from "./server-env";
import { GeminiServiceError, geminiFailure, requireGeminiCompletion } from "./gemini-errors";
export { GeminiServiceError, geminiFailure } from "./gemini-errors";
export type GeminiTask = "CONVERT" | "COWRITER" | "ANALYZE" | "INSPECT" | "IMAGE";
export function getGeminiApiKey(): string | undefined { return getServerEnv("GEMINI_API_KEY"); }
export function getGeminiModel(task: GeminiTask): string {
  const model = getServerEnv(`GEMINI_${task}_MODEL`) ?? (task === "IMAGE" ? undefined : getServerEnv("GEMINI_MODEL")) ?? (task === "IMAGE" ? "gemini-3.1-flash-image" : "gemini-3.5-flash-lite");
  if (!/^gemini-[a-z0-9.-]+$/.test(model)) throw new GeminiServiceError("config_error", 500);
  return model;
}
export function geminiContents(messages: readonly { role: string; content: string }[]): { system: string; contents: Content[] } {
  return { system: messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n"), contents: messages.filter((m) => m.role !== "system").map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] })) };
}
export function inlineImage(dataUrl: string): Part {
  const match = dataUrl.match(/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=\s]+)$/);
  if (!match || dataUrl.length > 12_000_000) throw new GeminiServiceError("validation", 400);
  return { inlineData: { mimeType: match[1], data: match[2].replace(/\s/g, "") } };
}
export type GeminiRequest = { task: GeminiTask; system?: string; contents: Content[]; signal?: AbortSignal; maxTokens?: number; jsonSchema?: unknown; json?: boolean; imageConfig?: GenerateContentConfig["imageConfig"] };
function requestParams(opts: GeminiRequest) {
  const key = getGeminiApiKey(); if (!key) throw new GeminiServiceError("config_error", 500);
  const signal = AbortSignal.any([...(opts.signal ? [opts.signal] : []), AbortSignal.timeout(opts.task === "IMAGE" ? 85_000 : 55_000)]);
  const client = new GoogleGenAI({ apiKey: key, httpOptions: { apiVersion: "v1beta", retryOptions: { attempts: 1 } } });
  const config: GenerateContentConfig = { abortSignal: signal, maxOutputTokens: opts.maxTokens ?? 4096,
    ...(opts.system ? { systemInstruction: opts.system } : {}),
    ...(opts.json || opts.jsonSchema ? { responseMimeType: "application/json" } : {}),
    ...(opts.jsonSchema ? { responseJsonSchema: opts.jsonSchema } : {}),
    ...(opts.imageConfig ? { responseModalities: ["TEXT", "IMAGE"], imageConfig: opts.imageConfig } : {}),
  };
  return { client, signal, params: { model: getGeminiModel(opts.task), contents: opts.contents, config } };
}
/** One bounded retry only for explicit temporary rejection, never network ambiguity or partial streams. */
export async function retryGemini<T>(call: () => Promise<T>, signal: AbortSignal, delay = 500): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try { signal.throwIfAborted(); return await call(); }
    catch (error) {
      const failure = geminiFailure(error, signal);
      if (attempt >= 1 || !failure.retryable || signal.aborted) throw failure;
      await new Promise<void>((resolve, reject) => {
        const abort = () => { clearTimeout(timer); reject(geminiFailure(signal.reason, signal)); };
        const timer = setTimeout(() => { signal.removeEventListener("abort", abort); resolve(); }, delay * 2 ** attempt);
        signal.addEventListener("abort", abort, { once: true });
        if (signal.aborted) abort();
      });
    }
  }
}
function outputText(response: GenerateContentResponse): string {
  return (response.candidates?.[0]?.content?.parts ?? []).filter((p) => !p.thought).map((p) => p.text ?? "").join("");
}
export async function generateGemini(opts: GeminiRequest): Promise<GenerateContentResponse> {
  const { client, signal, params } = requestParams(opts);
  const response = await retryGemini(() => client.models.generateContent(params), signal);
  requireGeminiCompletion(response.candidates?.[0]?.finishReason, Boolean(response.promptFeedback?.blockReason));
  return response;
}
export async function generateGeminiText(opts: GeminiRequest): Promise<string> {
  const text = outputText(await generateGemini(opts));
  if (!text.trim() || text.length > 1_100_000) throw new GeminiServiceError("invalid_response", 502);
  return text;
}
export async function startGeminiTextStream(opts: GeminiRequest): Promise<AsyncGenerator<string>> {
  const { client, signal, params } = requestParams(opts);
  const stream = await retryGemini(() => client.models.generateContentStream(params), signal);
  return (async function* () {
    let finished: string | undefined; let length = 0;
    try {
      for await (const response of stream) {
        signal.throwIfAborted();
        if (response.promptFeedback?.blockReason) requireGeminiCompletion(undefined, true);
        const candidate = response.candidates?.[0];
        if (candidate?.finishReason) { requireGeminiCompletion(candidate.finishReason); finished = candidate.finishReason; }
        const delta = outputText(response); length += delta.length;
        if (length > 1_100_000) throw new GeminiServiceError("invalid_response", 502);
        if (delta) yield delta;
      }
      requireGeminiCompletion(finished);
      if (!length) throw new GeminiServiceError("invalid_response", 502);
    } catch (error) { throw geminiFailure(error, signal); }
  })();
}
