import { parseJSON } from "partial-json";
import { LanguageSchema, type ScriptLanguage } from "./script-language";
import { buildScreenplayMessages, validateScreenplayResult, type ScreenplayResult } from "./multilingual-screenplay";
import { classifyOpenAIRejection, getOpenAIApiKey, getOpenAIModel, openAIErrorMessage, OpenAIServiceError } from "./openai.server";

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
  const apiKey = getOpenAIApiKey();
  if (!apiKey) {
    throw new OpenAIServiceError("OPENAI_API_KEY is not configured.", 500);
  }

  const model = getOpenAIModel("OPENAI_CONVERT_MODEL", "gpt-4o-mini");
  const upstream = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    signal: opts.signal,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      stream: true,
      messages: buildScreenplayMessages(opts),
      response_format: { type: "json_object" },
      max_tokens: 16_000,
    }),
  });

  if (!upstream.ok || !upstream.body) {
    const rejected: unknown = await upstream.json().catch(() => null);
    const failure = classifyOpenAIRejection(upstream.status, rejected);
    console.warn("[convert] openai rejected", upstream.status, failure.code);
    throw new OpenAIServiceError("Upstream generation rejected.", failure.code === "billing_quota" ? 402 : upstream.status || 502);
  }

  const reader = upstream.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let json = "";
  let finished = false;

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let nl: number;
      while ((nl = buffer.indexOf("\n")) !== -1) {
        const line = buffer.slice(0, nl).replace(/\r$/, "");
        buffer = buffer.slice(nl + 1);
        if (!line.startsWith("data:")) continue;
        const payload = line.slice(5).trim();
        if (!payload || payload === "[DONE]") continue;
        let event: {
          error?: unknown;
          choices?: Array<{ finish_reason?: string | null; delta?: { content?: string | null } }>;
        };
        try {
          event = JSON.parse(payload) as typeof event;
        } catch {
          continue;
        }
        if (event.error) throw new Error("Generation interrupted.");
        for (const choice of event.choices ?? []) {
          if (choice.finish_reason && choice.finish_reason !== "stop") {
            throw new Error("Generation ended before a complete result.");
          }
          if (choice.finish_reason === "stop") finished = true;
          const delta = choice.delta?.content;
          if (delta) {
            json += delta;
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
            } catch {
              /* Incomplete JSON prefixes are expected; final validation is mandatory. */
            }
          }
        }
      }
    }
  } finally {
    reader.releaseLock();
  }

  if (!finished || opts.signal.aborted) throw new Error("Generation interrupted.");
  return validateScreenplayResult(JSON.parse(json), opts.source, opts.output, opts.language);
}

export function generationErrorMessage(error: unknown): string {
  if (error instanceof OpenAIServiceError) {
    return openAIErrorMessage(error.httpStatus);
  }
  return "Generation or translation could not be validated. Your previous work is safe. Check the input language and retry.";
}