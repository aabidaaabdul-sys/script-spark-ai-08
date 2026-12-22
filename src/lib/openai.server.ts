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

/** Only fixed, public-safe messages leave the provider boundary. */
export function openAIErrorMessage(status: number): string {
  if (status === 402) return "OpenAI credits are exhausted. The site owner needs to restore OpenAI API billing before generation can resume. Your previous work is safe.";
  if (status === 429) return "OpenAI is temporarily limiting requests. Please wait a moment and retry.";
  if (status === 401 || status === 403 || status === 500) return "The generation service is unavailable for this configuration. The site owner needs to check its settings.";
  return "The generation service could not finish. Your previous work is safe. Retry only when ready.";
}

export function classifyOpenAIRejection(status: number, payload: unknown) {
  const error = payload && typeof payload === "object" && "error" in payload ? payload.error : null;
  const type = error && typeof error === "object" && "type" in error ? error.type : null;
  const code = error && typeof error === "object" && "code" in error ? error.code : null;
  const billing = status === 402 || type === "insufficient_quota" ||
    (typeof code === "string" && ["insufficient_quota", "credit_balance_exhausted", "billing_hard_limit_reached"].includes(code));
  const category = billing ? "billing_quota" : status === 429 ? "provider_throttled" : "request_rejected";
  const httpStatus = billing ? 402 : status === 429 ? 429 : 502;
  return { status: httpStatus, code: category, message: openAIErrorMessage(billing ? 402 : status) };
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
