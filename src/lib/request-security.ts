/** Browser-safe limits and bounded input helpers; no credentials or network I/O. */
export const API_LIMITS = {
  "/api/convert": { bytes: 12_100_000, guest: 6, user: 20, dailyGuest: 40, dailyUser: 200, timeout: 300_000 },
  "/api/cowriter": { bytes: 1_500_000, guest: 10, user: 30, dailyGuest: 80, dailyUser: 300, timeout: 90_000 },
  "/api/sb-analyze": { bytes: 500_000, guest: 10, user: 30, dailyGuest: 80, dailyUser: 300, timeout: 90_000 },
  "/api/sb-image": { bytes: 18_100_000, guest: 3, user: 10, dailyGuest: 20, dailyUser: 100, timeout: 180_000 },
  "/api/sb-inspect": { bytes: 13_100_000, guest: 8, user: 25, dailyGuest: 60, dailyUser: 200, timeout: 90_000 },
  "/api/voice": { bytes: 400_000, guest: 4, user: 12, dailyGuest: 25, dailyUser: 100, timeout: 180_000 },
} as const;

export class RequestValidationError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export async function readBoundedJson(request: Request, maxBytes: number): Promise<unknown> {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type") ?? "")) {
    throw new RequestValidationError(415, "Send a JSON request.");
  }
  const length = request.headers.get("content-length");
  if (length && (!/^\d+$/.test(length) || Number(length) > maxBytes)) {
    throw new RequestValidationError(413, "Request is too large.");
  }
  if (!request.body) throw new RequestValidationError(400, "A JSON body is required.");
  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0, text = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        throw new RequestValidationError(413, "Request is too large.");
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
    return JSON.parse(text) as unknown;
  } catch (err) {
    if (err instanceof RequestValidationError) throw err;
    throw new RequestValidationError(400, "Invalid JSON request.");
  } finally { reader.releaseLock(); }
}

export function originAllowed(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (request.headers.get("sec-fetch-site") === "cross-site") return false;
  return origin === null || origin === new URL(request.url).origin;
}

/** Validate magic bytes, not just the caller's file extension or MIME. */
export function imageBytesMatch(bytes: Uint8Array, mime: string): boolean {
  if (mime === "image/png") return [137,80,78,71,13,10,26,10].every((v,i) => bytes[i] === v);
  if (mime === "image/jpeg") return bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  if (mime === "image/webp") return new TextDecoder().decode(bytes.slice(0,4)) === "RIFF" && new TextDecoder().decode(bytes.slice(8,12)) === "WEBP";
  return false;
}

export function rateLimitResponse(retryAfter: number): Response {
  return Response.json({ error: "Too many requests. Please wait and retry.", code: "rate_limited", retryable: true, retryAfter },
    { status: 429, headers: { "Retry-After": String(retryAfter), "Cache-Control": "no-store" } });
}