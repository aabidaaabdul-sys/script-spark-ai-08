/** Browser-safe limits and bounded input helpers; no credentials or network I/O. */
export const API_LIMITS = {
  "/api/convert": {
    bytes: 12_100_000,
    guest: 6,
    user: 20,
    dailyGuest: 40,
    dailyUser: 200,
    timeout: 300_000,
  },
  "/api/cowriter": {
    bytes: 1_500_000,
    guest: 10,
    user: 30,
    dailyGuest: 80,
    dailyUser: 300,
    timeout: 90_000,
  },
  "/api/sb-analyze": {
    bytes: 500_000,
    guest: 10,
    user: 30,
    dailyGuest: 80,
    dailyUser: 300,
    timeout: 90_000,
  },
  "/api/sb-image": {
    bytes: 18_100_000,
    guest: 3,
    user: 10,
    dailyGuest: 20,
    dailyUser: 100,
    timeout: 180_000,
  },
  "/api/sb-inspect": {
    bytes: 13_100_000,
    guest: 8,
    user: 25,
    dailyGuest: 60,
    dailyUser: 200,
    timeout: 90_000,
  },
  "/api/voice": {
    bytes: 400_000,
    guest: 4,
    user: 12,
    dailyGuest: 25,
    dailyUser: 100,
    timeout: 180_000,
  },
} as const;

export class RequestValidationError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function readBoundedJson(request: Request, maxBytes: number, bodyTimeoutMs = 15_000): Promise<unknown> {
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
  const deadline = AbortSignal.any([request.signal, AbortSignal.timeout(bodyTimeoutMs)]);
  let rejectDeadline: (reason: Error) => void = () => {};
  const timedOut = new Promise<never>((_, reject) => {
    rejectDeadline = reject;
  });
  const abort = () => {
    void reader.cancel().catch(() => {});
    rejectDeadline(new RequestValidationError(408, "Request body timed out. Please retry."));
  };
  deadline.addEventListener("abort", abort, { once: true });
  let size = 0,
    text = "";
  try {
    if (deadline.aborted) throw new RequestValidationError(408, "Request body timed out. Please retry.");
    while (true) {
      const { done, value } = await Promise.race([reader.read(), timedOut]);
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
  } finally {
    deadline.removeEventListener("abort", abort);
    reader.releaseLock();
  }
}

/** Lovable's edge adapter forwards cf-connecting-ip, but need not retain Request.cf.
 * Never fall back to caller-controlled forwarded lists or user identifiers.
 * This header requires deployment behind the trusted hosting ingress, not direct origin access.
 */
export function trustedGuestAddress(request: Request, development: boolean): string | null {
  if (development) return "local-development";

  const ip = request.headers.get("cf-connecting-ip")?.trim();
  if (!ip || ip.length > 45) return null;

  const ipv4Parts = ip.split(".");
  const isIPv4 =
    ipv4Parts.length === 4 &&
    ipv4Parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) >= 0 && Number(part) <= 255);

  if (isIPv4) return ipv4Parts.map(part => String(Number(part))).join(".");
  if (!ip.includes(":") || !/^[0-9a-fA-F:.]+$/.test(ip)) return null;
  try {
    // The URL parser validates compression, group counts, and embedded IPv4,
    // and canonicalizes equivalent IPv6 spellings to one rate-limit subject.
    return new URL(`http://[${ip}]/`).hostname.slice(1, -1).toLowerCase();
  } catch {
    return null;
  }
}

export function originAllowed(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (request.headers.get("sec-fetch-site") === "cross-site") return false;
  if (origin === null) return true;
  const reqOrigin = new URL(request.url).origin;
  if (origin === reqOrigin) return true;
  const hostHeader = request.headers.get("host")?.trim();
  if (!hostHeader) return false;
  try {
    const parsedOrigin = new URL(origin);
    return parsedOrigin.host === hostHeader;
  } catch {
    return false;
  }
}

/** Validate magic bytes, not just the caller's file extension or MIME. */
export function imageBytesMatch(bytes: Uint8Array, mime: string): boolean {
  if (mime === "image/png") return [137, 80, 78, 71, 13, 10, 26, 10].every((v, i) => bytes[i] === v);
  if (mime === "image/jpeg") return bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  if (mime === "image/webp")
    return (
      new TextDecoder().decode(bytes.slice(0, 4)) === "RIFF" && new TextDecoder().decode(bytes.slice(8, 12)) === "WEBP"
    );
  return false;
}

export function rateLimitResponse(retryAfter: number): Response {
  return Response.json(
    {
      error: "Too many requests. Please wait and retry.",
      code: "rate_limited",
      retryable: true,
      retryAfter,
    },
    { status: 429, headers: { "Retry-After": String(retryAfter), "Cache-Control": "no-store" } },
  );
}
