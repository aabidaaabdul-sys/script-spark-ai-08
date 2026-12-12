import { API_LIMITS, originAllowed, rateLimitResponse, trustedGuestAddress } from "./request-security";
import { getServerEnv } from "./server-env";

type CounterResult = { allowed: boolean; retryAfter: number };
type GuardDependencies = {
  development: boolean;
  subject: (address: string) => Promise<string>;
  consume: (subject: string, bucket: string, windowSeconds: number, limit: number) => Promise<CounterResult>;
};

// Only development may use a process-local counter; published requests fail closed.
const memoryBuckets = new Map<string, { count: number; resetAt: number }>();
function consumeMemoryRateLimit(subject: string, bucket: string, seconds: number, limit: number): CounterResult {
  const now = Date.now();
  const key = `${subject}:${bucket}`;
  for (const [id, row] of memoryBuckets) if (row.resetAt <= now) memoryBuckets.delete(id);
  const row = memoryBuckets.get(key) ?? { count: 0, resetAt: now + seconds * 1000 };
  memoryBuckets.set(key, row);
  if (row.count >= limit) return { allowed: false, retryAfter: Math.max(1, Math.ceil((row.resetAt - now) / 1000)) };
  row.count += 1;
  return { allowed: true, retryAfter: 0 };
}

/** Factory injection is server-only and permits deterministic concurrency/failure tests. */
export function createGenerationAccessGuard(deps: GuardDependencies) {
  return async (request: Request, path: keyof typeof API_LIMITS): Promise<Response | null> => {
    if (!originAllowed(request)) return Response.json({ error: "Origin not permitted." }, { status: 403 });
    if (request.method !== "POST")
      return Response.json({ error: "Method not permitted." }, { status: 405, headers: { Allow: "POST" } });
    if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type") ?? ""))
      return Response.json({ error: "Send a JSON request." }, { status: 415 });
    const policy = API_LIMITS[path];
    const length = request.headers.get("content-length");
    if (length && (!/^\d+$/.test(length) || Number(length) > policy.bytes))
      return Response.json({ error: "Request is too large." }, { status: 413 });
    try {
      // Authorization, forwarded addresses and client user IDs are irrelevant to guest access.
      const address = trustedGuestAddress(request, deps.development);
      if (!address) throw new Error("Trusted edge address unavailable");
      const subject = await deps.subject(address);
      for (const [seconds, limit, suffix] of [
        [60, policy.guest, "minute"],
        [86400, policy.dailyGuest, "day"],
      ] as const) {
        const result = await deps.consume(subject, `${path}:${suffix}`, seconds, limit);
        if (!result.allowed) return rateLimitResponse(result.retryAfter);
      }
      return null;
    } catch {
      return Response.json(
        { error: "Request protection is temporarily unavailable. Please retry.", retryable: true },
        { status: 503, headers: { "Retry-After": "10" } },
      );
    }
  };
}

export const checkGenerationAccess = createGenerationAccessGuard({
  development: import.meta.env?.DEV === true,
  subject: async (address) => {
    if (import.meta.env?.DEV) return "guest:local-development";
    // Domain-separated HMAC protects guest addresses; nothing identifying is logged or stored.
    const secret = getServerEnv("RATE_LIMIT_HMAC_KEY");
    if (!secret) throw new Error("Guest protection unavailable");
    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const digest = await crypto.subtle.sign(
      "HMAC",
      key,
      new TextEncoder().encode(`scriptcraft:guest-rate-limit:v1:${address}`),
    );
    return `guest:${Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
  },
  consume: async (subject, bucket, seconds, limit) => {
    const { isSupabaseAdminConfigured, supabaseAdmin } = await import("@/integrations/supabase/client.server");
    if (!isSupabaseAdminConfigured()) {
      if (import.meta.env?.DEV) return consumeMemoryRateLimit(subject, bucket, seconds, limit);
      throw new Error("Shared protection unavailable");
    }
    // Existing atomic counter only. Never read projects or bypass their RLS for guests.
    const { data, error } = await supabaseAdmin
      .rpc("consume_shared_rate_limit", {
        p_subject: subject,
        p_bucket: bucket,
        p_window_seconds: seconds,
        p_limit: limit,
      })
      .abortSignal(AbortSignal.timeout(8000));
    const row = data?.[0];
    if (error || !row) throw new Error("Shared protection unavailable");
    return { allowed: row.allowed, retryAfter: row.retry_after };
  },
});
