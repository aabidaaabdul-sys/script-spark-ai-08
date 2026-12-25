/** Legacy deployment adapter using Google's official SDK; no provider fallback. */
import { GoogleGenAI } from "npm:@google/genai@3.12.0/web";
import { geminiFailure, GeminiServiceError, requireGeminiCompletion, retryGemini } from "../../../src/lib/gemini-errors.ts";
export { geminiFailure } from "../../../src/lib/gemini-errors.ts";
type Task = "CONVERT" | "COWRITER" | "ANALYZE" | "INSPECT" | "IMAGE";
type Part = { text?: string; inlineData?: { mimeType: string; data: string } };
type Content = { role: string; parts: Part[] };
type Input = { task: Task; system?: string; contents: Content[]; signal: AbortSignal; json?: boolean; jsonSchema?: unknown; maxTokens?: number; imageConfig?: { aspectRatio: string; imageSize: string } };
export function legacyGeminiModel(task: Task): string {
  const model = Deno.env.get(`GEMINI_${task}_MODEL`)?.trim() || (task === "IMAGE" ? "" : Deno.env.get("GEMINI_MODEL")?.trim()) || (task === "IMAGE" ? "gemini-3.1-flash-image" : task === "CONVERT" || task === "COWRITER" ? "gemini-3.5-flash" : "gemini-3.5-flash-lite");
  if (!/^gemini-[a-z0-9.-]+$/.test(model)) throw new GeminiServiceError("config_error", 500);
  return model;
}
function setup(input: Input) {
  const key = Deno.env.get("GEMINI_API_KEY")?.trim(); if (!key) throw new GeminiServiceError("config_error", 500);
  const signal = AbortSignal.any([input.signal, AbortSignal.timeout(input.task === "IMAGE" ? 85_000 : 55_000)]);
  const client = new GoogleGenAI({ apiKey: key, httpOptions: { apiVersion: "v1beta", retryOptions: { attempts: 1 } } });
  return { client, signal, params: { model: legacyGeminiModel(input.task), contents: input.contents, config: {
    abortSignal: signal, maxOutputTokens: input.maxTokens ?? 4096,
    ...(input.system ? { systemInstruction: input.system } : {}),
    ...(input.json || input.jsonSchema ? { responseMimeType: "application/json" } : {}),
    ...(input.jsonSchema ? { responseJsonSchema: input.jsonSchema } : {}),
    ...(input.imageConfig ? { responseModalities: ["TEXT", "IMAGE"], imageConfig: input.imageConfig } : {}),
  } } };
}
export function legacyGeminiMessages(messages: { role: string; content: string }[]): { system: string; contents: Content[] } {
  return { system: messages.filter((m) => m.role === "system").map((m) => m.content).join("\n"), contents: messages.filter((m) => m.role !== "system").map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] })) };
}
export async function legacyGeminiGenerate(input: Input) {
  const { client, signal, params } = setup(input);
  try {
    const response = await retryGemini(() => client.models.generateContent(params), signal);
    requireGeminiCompletion(response.candidates?.[0]?.finishReason, Boolean(response.promptFeedback?.blockReason));
    return response;
  } catch (error) { throw geminiFailure(error, signal); }
}
export async function legacyGeminiText(input: Input): Promise<string> {
  const response = await legacyGeminiGenerate(input);
  const text = (response.candidates?.[0]?.content?.parts ?? []).filter((p) => !p.thought).map((p) => p.text ?? "").join("");
  if (!text.trim() || text.length > 1_100_000) throw new GeminiServiceError("invalid_response", 502);
  return text;
}
export async function legacyGeminiStream(input: Input): Promise<ReadableStream<Uint8Array>> {
  const { client, signal, params } = setup(input);
  let source;
  try { source = await retryGemini(() => client.models.generateContentStream(params), signal); } catch (error) { throw geminiFailure(error, signal); }
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({ async start(controller) {
    const emit = (event: unknown) => controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
    try {
      let reason: string | undefined; let length = 0;
      for await (const response of source) {
        signal.throwIfAborted();
        if (response.promptFeedback?.blockReason) requireGeminiCompletion(undefined, true);
        const candidate = response.candidates?.[0];
        if (candidate?.finishReason) { requireGeminiCompletion(candidate.finishReason); reason = candidate.finishReason; }
        const delta = (candidate?.content?.parts ?? []).filter((p) => !p.thought).map((p) => p.text ?? "").join("");
        length += delta.length; if (length > 1_100_000) throw new GeminiServiceError("invalid_response", 502);
        if (delta) emit({ choices: [{ delta: { content: delta } }] });
      }
      requireGeminiCompletion(reason); if (!length) throw new GeminiServiceError("invalid_response", 502);
      controller.enqueue(encoder.encode("data: [DONE]\n\n"));
    } catch (error) {
      const failure = geminiFailure(error, signal);
      try { emit({ error: failure.message, code: failure.code }); } catch { /* Caller left. */ }
    } finally { try { controller.close(); } catch { /* Caller left. */ } }
  }, cancel() { void source.return(undefined); } });
}
