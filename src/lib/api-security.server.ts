import { createClient } from "@supabase/supabase-js";
import {
  API_LIMITS,
  originAllowed,
  rateLimitResponse,
} from "./request-security";
import { getServerEnv } from "./server-env";

// Development-only in-memory rate-limit fallback when service role key is not configured locally.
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

  const authorization = request.headers.get("authorization");
  if (!authorization) {
    return Response.json(
      { error: "Authentication required. Sign in to use studio tools." },
      { status: 401, headers: { "WWW-Authenticate": 'Bearer realm="ScriptForge"' } },
    );
  }
  if (!/^Bearer [A-Za-z0-9._-]+$/.test(authorization) || authorization.length > 8192) {
    return Response.json({ error: "Invalid session." }, { status: 401 });
  }

  try {
    const url = getServerEnv("SUPABASE_URL") ?? getServerEnv("VITE_SUPABASE_URL");
    const key =
      getServerEnv("SUPABASE_PUBLISHABLE_KEY") ??
      getServerEnv("SUPABASE_ANON_KEY") ??
      getServerEnv("VITE_SUPABASE_PUBLISHABLE_KEY") ??
      getServerEnv("VITE_SUPABASE_ANON_KEY");
    if (!url || !key) throw new Error("Auth unavailable");

    const client = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(8000) }),
      },
    });
    const { data, error } = await client.auth.getUser(authorization.slice(7));
    if (error || !data.user) {
      return Response.json({ error: "Session expired. Sign in again." }, { status: 401 });
    }

    const subject = `user:${data.user.id}`;
    const { isSupabaseAdminConfigured, supabaseAdmin } = await import(
      "@/integrations/supabase/client.server"
    );
    if (!isSupabaseAdminConfigured()) {
      if (!import.meta.env.DEV) {
        return Response.json(
          { error: "Request protection is not configured on this server." },
          { status: 503 },
        );
      }
      for (const [windowSeconds, limit, suffix] of [
        [60, policy.user, "minute"],
        [86400, policy.dailyUser, "day"],
      ] as const) {
        const check = consumeMemoryRateLimit(subject, `${path}:${suffix}`, windowSeconds, limit);
        if (!check.allowed) return rateLimitResponse(check.retryAfter);
      }
      return null;
    }

    // Privileged access is confined to counters. It never reads user data.
    for (const [windowSeconds, limit, suffix] of [
      [60, policy.user, "minute"],
      [86400, policy.dailyUser, "day"],
    ] as const) {
      const { data: limitRows, error: limitError } = await supabaseAdmin
        .rpc("consume_shared_rate_limit", {
          p_subject: subject,
          p_bucket: `${path}:${suffix}`,
          p_window_seconds: windowSeconds,
          p_limit: limit,
        })
        .abortSignal(AbortSignal.timeout(8000));
      const row = limitRows?.[0];
      if (limitError || !row) throw new Error("Limit check unavailable");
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
