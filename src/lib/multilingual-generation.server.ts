import { streamChatCompletion, GatewayError } from "@lovable.dev/ai-gateway";
import { parseJSON } from "partial-json";
import { LanguageSchema, type ScriptLanguage } from "./script-language";
import { screenplayPrompt, validateScreenplayResult, type ScreenplayResult } from "./multilingual-screenplay";

export type MultilingualProgress = { language?: ScriptLanguage; screenplay?: string; meaning?: string };
export async function generateScreenplayPart(opts: {
  source: string; mode: string; output: "paired" | "screenplay" | "meaning";
  language: string; context: string; part: number; total: number; signal: AbortSignal;
  onProgress: (progress: MultilingualProgress) => void;
}): Promise<ScreenplayResult> {
  const stream = await streamChatCompletion({
    model: "google/gemini-3-flash-preview",
    messages: [
      { role: "system", content: screenplayPrompt(opts.mode, opts.output, opts.language) },
      { role: "user", content: JSON.stringify({ source: opts.source, continuityContext: opts.context, part: opts.part + 1, totalParts: opts.total }) },
    ],
    response_format: { type: "json_object" },
    max_tokens: 16_000,
  }, { signal: opts.signal });
  let json = "";
  let finished = false;
  for await (const event of stream) {
    for (const choice of event.choices) {
      if (choice.finish_reason && choice.finish_reason !== "stop") throw new Error("Generation ended before a complete result.");
      if (choice.finish_reason === "stop") finished = true;
      if (choice.delta.content) {
        json += choice.delta.content;
        if (json.length > 1_100_000) throw new Error("Generated output exceeded the safe response size.");
        try {
          const partial: unknown = parseJSON(json);
          if (partial && typeof partial === "object") {
            const data = partial as Record<string, unknown>;
            const language = LanguageSchema.safeParse(data["language"]);
            opts.onProgress({
              ...(language.success ? { language: language.data } : {}),
              ...(typeof data["screenplay"] === "string" ? { screenplay: data["screenplay"] } : {}),
              ...(typeof data["meaning"] === "string" ? { meaning: data["meaning"] } : {}),
            });
          }
        } catch { /* Incomplete JSON prefixes are expected; final validation is mandatory. */ }
      }
    }
  }
  if (!finished || opts.signal.aborted) throw new Error("Generation interrupted.");
  return validateScreenplayResult(JSON.parse(json), opts.source, opts.output, opts.language);
}

export function generationErrorMessage(error: unknown): string {
  if (error instanceof GatewayError) {
    if (error.httpStatus === 429) return "Generation rate limit reached. Wait before trying again.";
    if (error.httpStatus === 402) return "Generation credits are unavailable. Please check workspace usage.";
    if (error.httpStatus === 401 || error.httpStatus === 403) return "The generation service is unavailable for this configuration.";
    return "The generation service could not finish. Your previous work is safe. Retry only when ready.";
  }
  return "Generation or translation could not be validated. Your previous work is safe. Check the input language and retry.";
}