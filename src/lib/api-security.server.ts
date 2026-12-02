import { createClient } from "@supabase/supabase-js";
import { API_LIMITS, originAllowed, rateLimitResponse } from "./request-security";

/** Only the edge-controlled header is accepted; forwarded/client identifiers are ignored. */
export function trustedGuestAddress(request: Request, development: boolean): string | null {
  if (development) return "local-development";
  // A header alone is not sufficient on an arbitrary reverse proxy.
  const edgeMetadata = (request as Request & { cf?: unknown }).cf;
  if (!edgeMetadata || typeof edgeMetadata !== "object") return null;
  const ip = request.headers.get("cf-connecting-ip");
  if (!ip || ip.length > 45 || !/^[0-9a-fA-F:.]+$/.test(ip)) return null;
  return ip.toLowerCase();
}

async function hashAddress(address: string): Promise<string> {
  const secret = process.env["RATE_LIMIT_HMAC_SECRET"];
  if (!secret) throw new Error("Limit identity unavailable");
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(address));
  return [...new Uint8Array(signature)].map(v => v.toString(16).padStart(2,"0")).join("");
}

export async function checkGenerationAccess(request: Request, path: keyof typeof API_LIMITS): Promise<Response | null> {
  if (!originAllowed(request)) return Response.json({ error: "Origin not permitted." }, { status: 403 });
  if (request.method !== "POST") return Response.json({ error: "Method not permitted." }, { status: 405, headers: { Allow: "POST" } });
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type") ?? "")) return Response.json({ error: "Send a JSON request." }, { status: 415 });
  const policy = API_LIMITS[path];
  if (Number(request.headers.get("content-length") ?? 0) > policy.bytes) return Response.json({ error: "Request is too large." }, { status: 413 });
  try {
    let subject: string;
    let authenticated = false;
    const authorization = request.headers.get("authorization");
    if (authorization) {
      if (!/^Bearer [A-Za-z0-9._-]+$/.test(authorization) || authorization.length > 8192) return Response.json({ error: "Invalid session." }, { status: 401 });
      const url = process.env["SUPABASE_URL"], key = process.env["SUPABASE_PUBLISHABLE_KEY"] ?? process.env["SUPABASE_ANON_KEY"];
      if (!url || !key) throw new Error("Auth unavailable");
      const client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(8000) }) } });
      const { data, error } = await client.auth.getUser(authorization.slice(7));
      if (error || !data.user) return Response.json({ error: "Session expired. Sign in again." }, { status: 401 });
      subject = `user:${data.user.id}`;
      authenticated = true;
    } else {
      const address = trustedGuestAddress(request, import.meta.env.DEV);
      if (!address) return Response.json({ error: "Guest access is temporarily unavailable. Please sign in or retry later." }, { status: 503 });
      subject = `ip:${await hashAddress(address)}`;
    }
    // Privileged access is confined to counters. It never reads user data.
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    for (const [windowSeconds, limit, suffix] of [
      [60, authenticated ? policy.user : policy.guest, "minute"],
      [86400, authenticated ? policy.dailyUser : policy.dailyGuest, "day"],
    ] as const) {
      const { data, error } = await supabaseAdmin.rpc("consume_shared_rate_limit", {
        p_subject: subject, p_bucket: `${path}:${suffix}`, p_window_seconds: windowSeconds, p_limit: limit,
      }).abortSignal(AbortSignal.timeout(8000));
      const row = data?.[0];
      if (error || !row) throw new Error("Limit check unavailable");
      if (!row.allowed) return rateLimitResponse(row.retry_after);
    }
    return null;
  } catch {
    return Response.json({ error: "Request protection is temporarily unavailable. Please retry.", retryable: true }, { status: 503, headers: { "Retry-After": "10" } });
  }
}