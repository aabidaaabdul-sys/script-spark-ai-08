import { GEMINI_SCREENPLAY_SCHEMA } from "./gemini-screenplay-schema";
import { parseJSON } from "partial-json";
import { LanguageSchema, type ScriptLanguage } from "./script-language";
import { buildScreenplayMessages, validateScreenplayResult, LanguageUncertainError, type ScreenplayResult } from "./multilingual-screenplay";
import { geminiContents, startGeminiTextStream, GeminiServiceError } from "./gemini.server";

export type MultilingualProgress = { language?: ScriptLanguage; screenplay?: string; meaning?: string };

export async function generateScreenplayPart(opts: {
  source: string;
  mode: string;
  output: "paired" | "screenplay" | "meaning";
  language: string;
  context: string;
  part: number;
  total: number;
  signal: AbortSignal;
  onProgress: (progress: MultilingualProgress) => void;
}): Promise<ScreenplayResult> {
  const { system, contents } = geminiContents(buildScreenplayMessages(opts));
  const stream = await startGeminiTextStream({ task: "CONVERT", system, contents, signal: opts.signal, jsonSchema: GEMINI_SCREENPLAY_SCHEMA, maxTokens: 16_000 });
  let json = "";
  for await (const delta of stream) {
    json += delta;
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
    } catch { /* Partial JSON is preview-only; final validation remains mandatory. */ }
  }
  if (opts.signal.aborted) throw new Error("Generation interrupted.");
  try { return validateScreenplayResult(JSON.parse(json), opts.source, opts.output, opts.language); }
  catch (error) {
    if (error instanceof LanguageUncertainError) throw error;
    throw new GeminiServiceError("invalid_response", 502);
  }
}

export function generationErrorMessage(error: unknown): string {
  if (error instanceof GeminiServiceError) return error.message;
  return "Generation or translation could not be validated. Your previous work is safe. Check the input language and retry.";
}