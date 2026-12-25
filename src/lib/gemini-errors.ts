/** Runtime-neutral, public-safe provider diagnostics. Never return provider payloads. */
export type GeminiErrorCode = "config_error" | "authentication" | "billing_quota" | "provider_throttled" | "provider_capacity" | "network" | "timeout" | "cancelled" | "validation" | "access_denied" | "model_unavailable" | "invalid_response" | "upstream";
export const GEMINI_MESSAGES: Record<GeminiErrorCode, string> = {
  config_error: "Gemini configuration is missing or invalid. The site owner needs to check server settings. Your previous work is safe.",
  authentication: "Gemini authentication failed. The site owner needs to check the configured API key and its permissions.",
  billing_quota: "Gemini API quota or billing allowance is exhausted. The site owner needs to check Google AI Studio quota and billing. Your previous work is safe.",
  provider_throttled: "Gemini is temporarily limiting requests. Please wait a moment and retry. This is not your ScriptCraft visitor limit.",
  provider_capacity: "Gemini request capacity or quota is currently unavailable. Check Google AI Studio usage before retrying. This is not your ScriptCraft visitor limit.",
  network: "Could not connect to Gemini. Please retry when the connection is available. Your previous work is safe.",
  timeout: "Gemini did not finish within the request time limit. Please retry with a shorter request. Your previous work is safe.",
  cancelled: "Generation was stopped. Your previous work is safe.",
  validation: "Gemini rejected this request. Check the input and selected model settings.",
  access_denied: "Gemini declined this content. Try a different request or reference image.",
  model_unavailable: "The configured Gemini model is unavailable. The site owner needs to check model access.",
  invalid_response: "Gemini did not return a complete, valid result. Your previous work is safe. Please retry.",
  upstream: "Gemini is temporarily unavailable. Please retry later. Your previous work is safe.",
};
export class GeminiServiceError extends Error {
  constructor(public code: GeminiErrorCode, public httpStatus: number, public retryable = false) {
    super(GEMINI_MESSAGES[code]); this.name = "GeminiServiceError";
  }
}
export function classifyGeminiRejection(status: number, payload: unknown): GeminiServiceError {
  // Google SDK ApiError.message contains JSON. Inspect it only here; never log it.
  let data = payload;
  if (typeof data === "string") { try { data = JSON.parse(data); } catch { data = {}; } }
  const root = data && typeof data === "object" ? data as Record<string, unknown> : {};
  const err = root["error"] && typeof root["error"] === "object" ? root["error"] as Record<string, unknown> : root;
  const message = typeof err["message"] === "string" ? err["message"] : "";
  const details = Array.isArray(err["details"]) ? err["details"] : [];
  const violations = details.flatMap((d) => d && typeof d === "object" && Array.isArray(d["violations"]) ? d["violations"] : []);
  const exhausted = violations.some((v) => v && typeof v === "object" && (/per.?day|daily/i.test(String(v["quotaId"] ?? v["quotaMetric"] ?? "")) || String(v["quotaValue"]) === "0")) || /billing|payment|credit.*exhaust|quota.*(?:exhaust|limit:\s*0)|exceeded.*(?:per.?day|daily)/i.test(message);
  if (status === 402 || (status === 429 && exhausted)) return new GeminiServiceError("billing_quota", 402);
  if (status === 429) {
    const minute = violations.some((v) => /per.?minute|per.?second/i.test(String(v?.["quotaId"] ?? v?.["quotaMetric"] ?? ""))) || /rate.?limit|per.?minute|per.?second/i.test(message);
    return new GeminiServiceError(minute ? "provider_throttled" : "provider_capacity", 429, minute);
  }
  if (status === 401 || status === 403 || /API_KEY_INVALID/.test(JSON.stringify(details))) return new GeminiServiceError("authentication", 502);
  if (status === 404) return new GeminiServiceError("model_unavailable", 502);
  if (status === 400) return new GeminiServiceError("validation", 400);
  return new GeminiServiceError("upstream", 502, status === 500 || status === 503 || status === 504);
}
export function geminiFailure(error: unknown, signal?: AbortSignal): GeminiServiceError {
  if (error instanceof GeminiServiceError) return error;
  if (signal?.aborted) return new GeminiServiceError(signal.reason?.name === "TimeoutError" ? "timeout" : "cancelled", signal.reason?.name === "TimeoutError" ? 504 : 499);
  if (error && typeof error === "object" && "status" in error && typeof error.status === "number") {
    return classifyGeminiRejection(error.status, "message" in error ? error.message : error);
  }
  return new GeminiServiceError("network", 502);
}
export function requireGeminiCompletion(reason: string | undefined, blocked = false): void {
  if (blocked || (reason && ["SAFETY", "RECITATION", "PROHIBITED_CONTENT", "IMAGE_SAFETY", "BLOCKLIST"].includes(reason))) throw new GeminiServiceError("access_denied", 403);
  if (reason !== "STOP") throw new GeminiServiceError("invalid_response", 502);
}

/** One retry after explicit temporary rejection; never replay an ambiguous network call. */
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
