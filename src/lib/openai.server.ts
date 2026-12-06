/** Shared server-side OpenAI API helpers (no third-party gateway dependencies). */

import { getServerEnv } from "./server-env";

export class OpenAIServiceError extends Error {
  constructor(
    message: string,
    public httpStatus: number,
  ) {
    super(message);
    this.name = "OpenAIServiceError";
  }
}

export function getOpenAIApiKey(): string | undefined {
  return getServerEnv("OPENAI_API_KEY");
}

export function getOpenAIModel(
  envVar: "OPENAI_CONVERT_MODEL" | "OPENAI_COWRITER_MODEL" | "OPENAI_ANALYZE_MODEL" | "OPENAI_INSPECT_MODEL",
  fallback = "gpt-4o-mini",
): string {
  const specific = getServerEnv(envVar);
  if (specific) return specific;
  const general = getServerEnv("OPENAI_MODEL");
  return general || fallback;
}

export function isOpenAIReasoningModel(model: string): boolean {
  return /^(?:o1|o3|o4|gpt-5)(?:$|[-.])/i.test(model.trim());
}
