import { API_LIMITS, originAllowed, rateLimitResponse, trustedGuestAddress } from "./request-security";
import { consumeSharedProtection, guestProtectionSubject, ProtectionFailure, type ProtectionDependency } from "./generation-protection.server";

type CounterResult = { allowed: boolean; retryAfter: number };
type GuardDependencies = {
  development: boolean;
  subject: (address: string) => Promise<string>;
  consume: (subject: string, bucket: string, windowSeconds: number, limit: number) => Promise<CounterResult>;
  report?: (dependency: ProtectionDependency, path: keyof typeof API_LIMITS) => void;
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
    let dependency: ProtectionDependency = "trusted_client_address";
    try {
      // Authorization, forwarded addresses and client user IDs are irrelevant to guest access.
      const address = trustedGuestAddress(request, deps.development);
      if (!address) throw new ProtectionFailure("trusted_client_address");
      dependency = "hmac_operation";
      const subject = await deps.subject(address);
      dependency = "counter_service";
      for (const [seconds, limit, suffix] of [
        [60, policy.guest, "minute"],
        [86400, policy.dailyGuest, "day"],
      ] as const) {
        const result = await deps.consume(subject, `${path}:${suffix}`, seconds, limit);
        if (!result.allowed) return rateLimitResponse(result.retryAfter);
      }
      return null;
    } catch (error) {
      const failedDependency = error instanceof ProtectionFailure ? error.dependency : dependency;
      try {
        if (deps.report) deps.report(failedDependency, path);
        else console.error(JSON.stringify({ event: "generation_protection_unavailable", dependency: failedDependency, endpoint: path, requestId: crypto.randomUUID() }));
      } catch { /* Logging must never change fail-closed behavior. */ }
      return Response.json(
        { error: "Request protection is temporarily unavailable. Please retry.", retryable: true },
        { status: 503, headers: { "Retry-After": "10", "Cache-Control": "no-store" } },
      );
    }
  };
}

export const checkGenerationAccess = createGenerationAccessGuard({
  development: import.meta.env?.DEV === true,
  subject: async (address) => {
    if (import.meta.env?.DEV) return "guest:local-development";
    return guestProtectionSubject(address);
  },
  consume: async (subject, bucket, seconds, limit) => {
    try {
      return await consumeSharedProtection(subject, bucket, seconds, limit);
    } catch (error) {
      if (import.meta.env?.DEV && error instanceof ProtectionFailure && error.dependency === "admin_secret")
        return consumeMemoryRateLimit(subject, bucket, seconds, limit);
      throw error;
    }
  },
});
