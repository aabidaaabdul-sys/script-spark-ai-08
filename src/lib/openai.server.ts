/** Shared server-side OpenAI API helpers (no third-party gateway dependencies). */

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
  const key = process.env["OPENAI_API_KEY"]?.trim();
  return key || undefined;
}

export function getOpenAIModel(
  envVar: "OPENAI_CONVERT_MODEL" | "OPENAI_COWRITER_MODEL" | "OPENAI_ANALYZE_MODEL" | "OPENAI_INSPECT_MODEL",
  fallback = "gpt-4o-mini",
): string {
  const specific = process.env[envVar]?.trim();
  if (specific) return specific;
  const general = process.env["OPENAI_MODEL"]?.trim();
  return general || fallback;
}

export function isOpenAIReasoningModel(model: string): boolean {
  return /^(?:o1|o3|o4|gpt-5)(?:$|[-.])/i.test(model.trim());
}
