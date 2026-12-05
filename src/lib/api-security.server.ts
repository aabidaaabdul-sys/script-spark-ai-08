import { createClient } from "@supabase/supabase-js";
import {
  API_LIMITS,
  originAllowed,
  rateLimitResponse,
  trustedGuestAddress,
} from "./request-security";

// In-memory rate-limit fallback when Supabase shared limiter is not configured.
const memoryBuckets = new Map<string, { count: number; resetAt: number }>();

function consumeMemoryRateLimit(
  subject: string,
  bucket: string,
  windowSeconds: number,
  limit: number,
): { allowed: boolean; retryAfter: number } {
  const now = Date.now();
  const key = `${subject}:${bucket}`;
  const existing = memoryBuckets.get(key);
  if (!existing || existing.resetAt <= now) {
    memoryBuckets.set(key, { count: 1, resetAt: now + windowSeconds * 1000 });
    return { allowed: true, retryAfter: 0 };
  }
  if (existing.count >= limit) {
    return {
      allowed: false,
      retryAfter: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
    };
  }
  existing.count += 1;
  return { allowed: true, retryAfter: 0 };
}

async function hashAddress(address: string): Promise<string> {
  const secret = process.env["RATE_LIMIT_HMAC_SECRET"];
  if (!secret) throw new Error("Limit identity unavailable");
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(address));
  return [...new Uint8Array(signature)].map((v) => v.toString(16).padStart(2, "0")).join("");
}

export async function checkGenerationAccess(
  request: Request,
  path: keyof typeof API_LIMITS,
): Promise<Response | null> {
  if (!originAllowed(request))
    return Response.json({ error: "Origin not permitted." }, { status: 403 });
  if (request.method !== "POST")
    return Response.json(
      { error: "Method not permitted." },
      { status: 405, headers: { Allow: "POST" } },
    );
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type") ?? ""))
    return Response.json({ error: "Send a JSON request." }, { status: 415 });
  const policy = API_LIMITS[path];
  if (Number(request.headers.get("content-length") ?? 0) > policy.bytes)
    return Response.json({ error: "Request is too large." }, { status: 413 });
  try {
    let subject: string;
    let authenticated = false;
    const authorization = request.headers.get("authorization");
    if (authorization) {
      if (!/^Bearer [A-Za-z0-9._-]+$/.test(authorization) || authorization.length > 8192)
        return Response.json({ error: "Invalid session." }, { status: 401 });
      const url = process.env["SUPABASE_URL"],
        key = process.env["SUPABASE_PUBLISHABLE_KEY"] ?? process.env["SUPABASE_ANON_KEY"];
      if (!url || !key) throw new Error("Auth unavailable");
      const client = createClient(url, key, {
        auth: { persistSession: false, autoRefreshToken: false },
        global: {
          fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(8000) }),
        },
      });
      const { data, error } = await client.auth.getUser(authorization.slice(7));
      if (error || !data.user)
        return Response.json({ error: "Session expired. Sign in again." }, { status: 401 });
      subject = `user:${data.user.id}`;
      authenticated = true;
    } else {
      const { isSupabaseAdminConfigured } = await import("@/integrations/supabase/client.server");
      const canUseSharedLimiter =
        isSupabaseAdminConfigured() && Boolean(process.env["RATE_LIMIT_HMAC_SECRET"]);
      const address = trustedGuestAddress(request, import.meta.env.DEV);
      if (!canUseSharedLimiter) {
        const fallbackAddr =
          address ??
          request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
          "local-guest";
        const fallbackSubject = `guest:${fallbackAddr}`;
        for (const [windowSeconds, limit, suffix] of [
          [60, policy.guest, "minute"],
          [86400, policy.dailyGuest, "day"],
        ] as const) {
          const check = consumeMemoryRateLimit(
            fallbackSubject,
            `${path}:${suffix}`,
            windowSeconds,
            limit,
          );
          if (!check.allowed) return rateLimitResponse(check.retryAfter);
        }
        return null;
      }
      if (!address)
        return Response.json(
          { error: "Guest access is temporarily unavailable. Please sign in or retry later." },
          { status: 503 },
        );
      subject = `ip:${await hashAddress(address)}`;
    }
    const { isSupabaseAdminConfigured, supabaseAdmin } = await import(
      "@/integrations/supabase/client.server"
    );
    if (!isSupabaseAdminConfigured()) {
      for (const [windowSeconds, limit, suffix] of [
        [60, authenticated ? policy.user : policy.guest, "minute"],
        [86400, authenticated ? policy.dailyUser : policy.dailyGuest, "day"],
      ] as const) {
        const check = consumeMemoryRateLimit(subject, `${path}:${suffix}`, windowSeconds, limit);
        if (!check.allowed) return rateLimitResponse(check.retryAfter);
      }
      return null;
    }
    // Privileged access is confined to counters. It never reads user data.
    for (const [windowSeconds, limit, suffix] of [
      [60, authenticated ? policy.user : policy.guest, "minute"],
      [86400, authenticated ? policy.dailyUser : policy.dailyGuest, "day"],
    ] as const) {
      const { data, error } = await supabaseAdmin
        .rpc("consume_shared_rate_limit", {
          p_subject: subject,
          p_bucket: `${path}:${suffix}`,
          p_window_seconds: windowSeconds,
          p_limit: limit,
        })
        .abortSignal(AbortSignal.timeout(8000));
      const row = data?.[0];
      if (error || !row) throw new Error("Limit check unavailable");
      if (!row.allowed) return rateLimitResponse(row.retry_after);
    }
    return null;
  } catch {
    return Response.json(
      { error: "Request protection is temporarily unavailable. Please retry.", retryable: true },
      { status: 503, headers: { "Retry-After": "10" } },
    );
  }
}
