import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { publicBackendConfig } from "./public-backend-config";
import { getServerEnv, getValidatedServerSupabaseUrl } from "./server-env";

export type ProtectionDependency = "trusted_client_address" | "hmac_secret" | "hmac_operation" | "admin_secret" | "backend_configuration" | "counter_auth" | "counter_permission" | "counter_missing" | "counter_timeout" | "counter_service" | "counter_response";
export class ProtectionFailure extends Error {
  constructor(public readonly dependency: ProtectionDependency) {
    super(dependency);
  }
}

/** The owner-specific key is bound exclusively to the replacement backend. */
export function resolveProtectionAdminConfig(read = getServerEnv, validatedUrl = getValidatedServerSupabaseUrl) {
  const ownerKey = read("SCRIPTCRAFT_SUPABASE_ADMIN_KEY");
  if (ownerKey) return { url: publicBackendConfig.url, key: ownerKey };
  const key = read("SUPABASE_SERVICE_ROLE_KEY");
  if (!key) throw new ProtectionFailure("admin_secret");
  try {
    const url = validatedUrl();
    if (!url || url !== publicBackendConfig.url) throw new Error();
    return { url, key };
  } catch {
    throw new ProtectionFailure("backend_configuration");
  }
}

export async function guestProtectionSubject(address: string, read = getServerEnv): Promise<string> {
  const secret = read("RATE_LIMIT_HMAC_KEY");
  if (!secret) throw new ProtectionFailure("hmac_secret");
  try {
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const digest = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`scriptcraft:guest-rate-limit:v1:${address}`));
    return `guest:${Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("")}`;
  } catch {
    throw new ProtectionFailure("hmac_operation");
  }
}

export function counterFailure(status: number, code?: string): ProtectionDependency {
  if (status === 401) return "counter_auth";
  if (status === 403 || code === "42501") return "counter_permission";
  if (status === 404 || code === "PGRST202" || code === "42883") return "counter_missing";
  return "counter_service";
}

export function validateCounterResult(data: unknown): { allowed: boolean; retryAfter: number } {
  const row = Array.isArray(data) && data.length === 1 ? data[0] as Record<string, unknown> | null : null;
  if (!row || typeof row["allowed"] !== "boolean" || typeof row["retry_after"] !== "number" ||
      !Number.isInteger(row["retry_after"]) || row["retry_after"] < 0 || row["retry_after"] > 86400) {
    throw new ProtectionFailure("counter_response");
  }
  return { allowed: row["allowed"], retryAfter: row["retry_after"] };
}

export async function consumeSharedProtection(subject: string, bucket: string, seconds: number, limit: number) {
  const { url, key } = resolveProtectionAdminConfig();
  // Request-local client: no session persistence, credential caching, or project reads.
  const client = createClient<Database>(url, key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  const signal = AbortSignal.timeout(8000);
  try {
    const { data, error, status } = await client.rpc("consume_shared_rate_limit", {
      p_subject: subject, p_bucket: bucket, p_window_seconds: seconds, p_limit: limit,
    }).abortSignal(signal);
    if (signal.aborted) throw new ProtectionFailure("counter_timeout");
    if (error) throw new ProtectionFailure(counterFailure(status, error.code));
    return validateCounterResult(data);
  } catch (error) {
    if (error instanceof ProtectionFailure) throw error;
    throw new ProtectionFailure(signal.aborted ? "counter_timeout" : "counter_service");
  }
}